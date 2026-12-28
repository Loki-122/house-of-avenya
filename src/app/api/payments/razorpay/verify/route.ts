import { NextResponse } from 'next/server';
import { getCustomerSessionWithToken } from '@/lib/auth';
import { createSupabaseServerClient } from '@/lib/supabase-server';
import { createSupabaseServiceClient } from '@/lib/supabase-service';
import { createRazorpayGateway } from '@/lib/payments/razorpay-gateway';
import {
  decideDirectPaymentOutcome,
  planVerifyOutcome,
  reconcileOrderAttempts,
} from '@/lib/payments/razorpay-reconcile';
import { verifyHttpResponse, classifyCleanupResult, type CartCleanupStatus } from '@/lib/payments/payment-responses';
import { computeRazorpaySignature, verifyRazorpaySignature } from '@/lib/payments/payment-security';
import { rpcWithRetries } from '@/lib/payments/db-retry';
import { resolveRazorpayConfiguration } from '@/lib/payments/razorpay-config';

const EXPECTED_CURRENCY = 'INR';

function logVerify(event: string, detail: Record<string, unknown>): void {
  // Structured, secret-free logging. Never log signatures, payment ids beyond a
  // short reference, or customer data.
  console.error(JSON.stringify({ scope: 'razorpay.verify', event, ...detail }));
}

export async function POST(request: Request) {
  try {
    const session = await getCustomerSessionWithToken();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let body: {
      razorpay_payment_id?: string;
      razorpay_order_id?: string;
      razorpay_signature?: string;
    };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const { razorpay_payment_id, razorpay_order_id, razorpay_signature } = body;

    if (
      typeof razorpay_payment_id !== 'string' || !razorpay_payment_id ||
      typeof razorpay_order_id !== 'string' || !razorpay_order_id ||
      typeof razorpay_signature !== 'string' || !razorpay_signature
    ) {
      return NextResponse.json(
        { error: 'Missing payment verification parameters' },
        { status: 400 },
      );
    }

    const configuration = resolveRazorpayConfiguration(process.env);
    if (!configuration.ok) {
      logVerify('configuration_rejected', { reason: configuration.reason });
      return NextResponse.json({ error: 'Payment gateway configuration error' }, { status: 503 });
    }
    const { keyId: razorpayKeyId, keySecret: razorpayKeySecret } = configuration;

    const supabase = createSupabaseServerClient(session.accessToken);
    const supabaseService = createSupabaseServiceClient();

    // Ownership check: the order must belong to the caller.
    const { data: order, error: orderError } = await supabase
      .from('orders')
      .select(
        'id, user_id, razorpay_order_id, payment_status, status, total, order_number',
      )
      .eq('razorpay_order_id', razorpay_order_id)
      .eq('user_id', session.user.id)
      .single();

    if (orderError || !order) {
      logVerify('order_not_found', { orderId: null });
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }

    // Terminal local states: never overwrite.
    if (order.payment_status === 'paid') {
      // Payment already confirmed; attempt idempotent cart cleanup and
      // surface the result so the caller knows whether the cart was cleared.
      const { data: cleanupData, error: cleanupError } = await rpcWithRetries(async () =>
        await supabaseService.rpc('cleanup_cart_for_paid_order', {
          p_order_id: order.id,
        }),
      );
      const cleanupStatus = classifyCleanupResult(cleanupData, cleanupError);
      return NextResponse.json({
        success: true,
        alreadyPaid: true,
        orderId: order.id,
        cartCleanupStatus: cleanupStatus,
      });
    }
    if (order.payment_status === 'refunded') {
      return NextResponse.json({ error: 'This order has been refunded.' }, { status: 409 });
    }

    if (!order.razorpay_order_id) {
      // No gateway order to reconcile against.
      logVerify('missing_gateway_order', { orderId: order.id });
      return NextResponse.json(
        { error: 'Payment reconciliation required' },
        { status: 409 },
      );
    }

    // Verify the callback signature. A mismatch is recorded but is NOT, on its
    // own, grounds to fail the order: the decision is driven by server-side
    // gateway reconciliation below.
    const signatureValid = verifyRazorpaySignature(
      razorpayKeySecret,
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    );

    const gateway = createRazorpayGateway(razorpayKeyId, razorpayKeySecret);
    const expectedAmount = order.total * 100;

    // Reconciliation fetches the order (authoritative attempt count) and the
    // payment list, and fails closed if completeness cannot be established.
    const reconciliation = await reconcileOrderAttempts({
      gateway,
      razorpayOrderId: razorpay_order_id,
      expectedAmount,
      expectedCurrency: EXPECTED_CURRENCY,
    });
    let decision = reconciliation.decision;

    // Razorpay's order attempt count and payment-list count can briefly
    // disagree after capture. In that specific case, independently fetch the
    // callback's payment ID and accept it only when every payment attribute
    // matches this order. A single failed/unknown attempt is never enough to
    // mark an order failed.
    if (
      decision.kind === 'reconcile_required' &&
      decision.reason === 'incomplete_attempts'
    ) {
      try {
        const payment = await gateway.fetchPayment(razorpay_payment_id);
        decision = decideDirectPaymentOutcome({
          payment,
          expectedPaymentId: razorpay_payment_id,
          expectedOrderId: razorpay_order_id,
          expectedAmount,
          expectedCurrency: EXPECTED_CURRENCY,
        });
        if (decision.kind === 'confirm') {
          logVerify('captured_payment_verified_directly', { orderId: order.id });
        }
      } catch {
        // Preserve the fail-closed list reconciliation result if direct lookup
        // is unavailable; the order remains unchanged for manual reconciliation.
      }
    }

    const action = planVerifyOutcome({ order, decision, signatureValid });

    if (action.type === 'hold') {
      logVerify('authorized_hold', { orderId: order.id });
    } else if (action.type === 'reconcile_required') {
      logVerify(
        action.reason === 'invalid_signature' ? 'invalid_signature' : 'reconcile_required',
        { orderId: order.id, reason: action.reason },
      );
    }

    // Execute the terminal RPC (if any) and capture its status for the response.
    let rpcStatus: string | null = null;
    let cartCleanupStatus: CartCleanupStatus | null = null;

    if (action.type === 'confirm') {
      // Signature for the captured payment (server-computed; never trusted
      // from the browser for state changes).
      const paymentSignature = computeRazorpaySignature(
        razorpayKeySecret,
        razorpay_order_id,
        action.paymentId,
      );

      const { data, error } = await rpcWithRetries(async () =>
        await supabaseService.rpc('confirm_order_payment', {
          p_order_id: order.id,
          p_payment_id: action.paymentId,
          p_signature: paymentSignature,
        }),
      );

      if (error) {
        logVerify('confirm_rpc_error', { orderId: order.id, code: error.code });
        return NextResponse.json({ error: 'Failed to confirm order' }, { status: 500 });
      }

      rpcStatus = (data as { status?: string } | null)?.status ?? null;
      if (rpcStatus === 'reconciliation_required') {
        logVerify('confirm_reconciled', { orderId: order.id });
      }
      if (rpcStatus === 'confirmed_cart_not_cleared') {
        logVerify('confirm_cart_not_cleared', {
          orderId: order.id,
          reason: (data as { reason?: string } | null)?.reason ?? null,
        });
        // Attempt idempotent cart cleanup for the already-paid order.
        const { data: cleanupData, error: cleanupError } = await rpcWithRetries(async () =>
          await supabaseService.rpc('cleanup_cart_for_paid_order', {
            p_order_id: order.id,
          }),
        );
        cartCleanupStatus = classifyCleanupResult(cleanupData, cleanupError);
        if (cleanupError) {
          logVerify('cart_cleanup_failed', {
            orderId: order.id,
            code: cleanupError.code,
          });
        }
      }
      if (rpcStatus === 'already_paid') {
        // Payment was already confirmed; attempt cleanup separately so we
        // can surface the result to the caller.
        const { data: cleanupData, error: cleanupError } = await rpcWithRetries(async () =>
          await supabaseService.rpc('cleanup_cart_for_paid_order', {
            p_order_id: order.id,
          }),
        );
        cartCleanupStatus = classifyCleanupResult(cleanupData, cleanupError);
        if (cleanupError) {
          logVerify('cart_cleanup_failed', {
            orderId: order.id,
            code: cleanupError.code,
          });
        }
      }
    } else if (action.type === 'fail') {
      const { data, error } = await rpcWithRetries(async () =>
        await supabaseService.rpc('fail_order_payment', {
          p_order_id: order.id,
          p_gateway_status: 'failed',
          p_payment_id: action.paymentId,
          p_signature_valid: action.signatureValid,
        }),
      );

      if (error) {
        logVerify('fail_rpc_error', { orderId: order.id, code: error.code });
        return NextResponse.json({ error: 'Failed to update order' }, { status: 500 });
      }

      rpcStatus = (data as { status?: string } | null)?.status ?? null;
      if (
        rpcStatus === 'reconciliation_required' ||
        rpcStatus === 'authorized_hold' ||
        rpcStatus === 'captured_use_confirm'
      ) {
        logVerify('fail_reconciled', { orderId: order.id, status: rpcStatus });
      }
    }

    const response = verifyHttpResponse({
      action,
      orderId: order.id,
      orderNumber: order.order_number,
      rpcStatus,
    });
    // Surface cart cleanup status when available.
    if (cartCleanupStatus) {
      (response.body as Record<string, unknown>).cartCleanupStatus = cartCleanupStatus;
    }
    return NextResponse.json(response.body, { status: response.status });
  } catch {
    logVerify('unexpected', {});
    return NextResponse.json({ error: 'Something went wrong' }, { status: 500 });
  }
}