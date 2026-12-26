import { NextResponse } from 'next/server';
import { getCustomerSessionWithToken } from '@/lib/auth';
import { createSupabaseServerClient } from '@/lib/supabase-server';
import { createSupabaseServiceClient } from '@/lib/supabase-service';
import { evaluatePayableOrder } from '@/lib/payments/payable-order';
import { resolveRazorpayConfiguration } from '@/lib/payments/razorpay-config';
import {
  getOrCreateRazorpayOrder,
  parseRazorpayOrderCreationClaim,
  type ProviderOrderSnapshot,
  type RazorpayOrderCreationResult,
} from '@/lib/payments/razorpay-order-creation';
import Razorpay from 'razorpay';

export async function POST(request: Request) {
  try {
    const configuration = resolveRazorpayConfiguration(process.env);
    if (!configuration.ok) {
      console.error('[razorpay] Configuration rejected', { reason: configuration.reason });
      return NextResponse.json({ error: 'Payment gateway configuration error' }, { status: 503 });
    }

    const razorpay = new Razorpay({
      key_id: configuration.keyId,
      key_secret: configuration.keySecret,
    });

    const session = await getCustomerSessionWithToken();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let body: { orderId?: string };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const { orderId } = body;
    if (!orderId || typeof orderId !== 'string') {
      return NextResponse.json({ error: 'Order ID is required' }, { status: 400 });
    }

    const supabase = createSupabaseServerClient(session.accessToken);
    const supabaseService = createSupabaseServiceClient();

    const { data: order, error: orderError } = await supabase
      .from('orders')
      .select('id, user_id, total, order_number, razorpay_order_id, payment_status')
      .eq('id', orderId)
      .eq('user_id', session.user.id)
      .single();

    if (orderError || !order) {
      console.error('[razorpay][create_order] Order not found', orderError);
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }

    // Only a pending order whose stock was never restored may be paid.
    // (A restored order can never be confirmed after capture.)
    let restored = false;
    if (order.payment_status === 'pending') {
      const { data: restoration, error: restorationError } = await supabaseService
        .from('order_stock_restorations')
        .select('id')
        .eq('order_id', order.id)
        .maybeSingle();

      if (restorationError) {
        console.error('[razorpay][create_order] Failed to check restoration ledger', restorationError);
        return NextResponse.json({ error: 'Failed to initialize payment' }, { status: 500 });
      }
      restored = restoration !== null;
    }

    const gate = evaluatePayableOrder({ paymentStatus: order.payment_status, restored });
    if (!gate.allowed) {
      return NextResponse.json({ error: gate.error }, { status: gate.status });
    }

    const store = {
      async claim(orderId: string, userId: string) {
        const { data, error } = await supabaseService.rpc(
          'claim_razorpay_order_creation',
          { p_order_id: orderId, p_user_id: userId },
        );
        if (error) throw new Error('Unable to claim Razorpay order creation');
        const claim = parseRazorpayOrderCreationClaim(data);
        if (!claim) throw new Error('Invalid Razorpay order claim response');
        return claim;
      },
      async finalize(
        orderId: string,
        claimToken: string,
        razorpayOrderId: string,
        providerReceipt: string,
      ) {
        const { data, error } = await supabaseService.rpc(
          'finalize_razorpay_order_creation',
          {
            p_order_id: orderId,
            p_claim_token: claimToken,
            p_razorpay_order_id: razorpayOrderId,
            p_provider_receipt: providerReceipt,
          },
        );
        if (error) throw new Error('Unable to save Razorpay order');
        if (
          typeof data !== 'object' ||
          data === null ||
          !('status' in data) ||
          (data.status !== 'created' && data.status !== 'already_created')
        ) {
          throw new Error('Razorpay order claim could not be finalized');
        }
      },
      async requireReconciliation(orderId: string, claimToken: string) {
        const { data, error } = await supabaseService.rpc(
          'mark_razorpay_order_creation_reconciliation_required',
          { p_order_id: orderId, p_claim_token: claimToken },
        );
        if (error) throw new Error('Unable to mark Razorpay order for reconciliation');
        if (
          typeof data !== 'object' ||
          data === null ||
          !('status' in data) ||
          data.status !== 'marked'
        ) {
          throw new Error('Razorpay order claim could not be marked for reconciliation');
        }
      },
    };

    const toSnapshot = (providerOrder: {
      id: string;
      amount: number | string;
      currency: string;
      receipt?: string | null;
      status: string;
      notes?: Record<string, string | number | null>;
    }): ProviderOrderSnapshot => ({
      id: providerOrder.id,
      amount: Number(providerOrder.amount),
      currency: providerOrder.currency,
      receipt: providerOrder.receipt,
      status: providerOrder.status,
      notes: providerOrder.notes,
    });

    const gateway = {
      async fetchById(razorpayOrderId: string) {
        return toSnapshot(await razorpay.orders.fetch(razorpayOrderId));
      },
      async findByReceipt(receipt: string) {
        const result = await razorpay.orders.all({ receipt, count: 100 });
        return result.items
          .filter((providerOrder) => providerOrder.receipt === receipt)
          .map(toSnapshot);
      },
      async create(input: {
        amount: number;
        currency: 'INR';
        receipt: string;
        orderId: string;
        orderNumber: string;
      }) {
        return toSnapshot(
          await razorpay.orders.create({
            amount: input.amount,
            currency: input.currency,
            receipt: input.receipt,
            notes: {
              avenya_order_id: input.orderId,
              avenya_order_number: input.orderNumber,
            },
          }),
        );
      },
    };

    let resolution: RazorpayOrderCreationResult;
    try {
      resolution = await getOrCreateRazorpayOrder({
        orderId: order.id,
        userId: session.user.id,
        store,
        gateway,
      });
    } catch {
      console.error('[razorpay][create_order] Idempotent creation failed');
      return NextResponse.json(
        { error: 'Failed to initialize payment. Please retry shortly.' },
        { status: 503 },
      );
    }

    if (resolution.status !== 'ready') {
      if (resolution.status === 'in_progress') {
        return NextResponse.json(
          { error: 'Payment order is being prepared. Please retry shortly.' },
          {
            status: 409,
            headers: { 'Retry-After': String(resolution.retryAfterSeconds) },
          },
        );
      }
      if (resolution.status === 'not_found' || resolution.status === 'not_owned') {
        return NextResponse.json({ error: 'Order not found' }, { status: 404 });
      }
      if (resolution.status === 'not_payable' || resolution.status === 'stock_restored') {
        return NextResponse.json(
          { error: 'This order can no longer be paid.' },
          { status: 409 },
        );
      }
      if (resolution.status === 'reconciliation_required') {
        return NextResponse.json(
          { error: 'Payment order requires reconciliation. Please contact support.' },
          { status: 409 },
        );
      }
      if (resolution.status === 'invalid_amount') {
        return NextResponse.json(
          { error: 'Invalid order amount. Please contact support.' },
          { status: 409 },
        );
      }
      if (resolution.status === 'retryable_error') {
        console.warn('[razorpay][create_order] retryable_error (no recovered provider order)');
      }
      return NextResponse.json(
        { error: 'Payment service is temporarily unavailable. Please retry shortly.' },
        { status: 503, headers: { 'Retry-After': '120' } },
      );
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('full_name, email, phone')
      .eq('id', session.user.id)
      .single();

    return NextResponse.json({
      razorpayOrderId: resolution.razorpayOrderId,
      amount: resolution.amountPaise,
      currency: 'INR',
      keyId: configuration.keyId,
      orderNumber: resolution.orderNumber,
      customer: {
        name: profile?.full_name || '',
        email: profile?.email || session.user.email || '',
        contact: profile?.phone || '',
      },
    });
  } catch {
    console.error('[razorpay][create_order] unexpected error');
    return NextResponse.json({ error: 'Something went wrong' }, { status: 500 });
  }
}