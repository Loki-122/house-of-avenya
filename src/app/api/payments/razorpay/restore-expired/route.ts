import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase-service';
import { createRazorpayGateway } from '@/lib/payments/razorpay-gateway';
import {
  planExpireAction,
  reconcileOrderAttempts,
  type ExpireAction,
  type GatewayClient,
} from '@/lib/payments/razorpay-reconcile';
import { authorizeCron, computeRazorpaySignature } from '@/lib/payments/payment-security';
import { rpcWithRetries } from '@/lib/payments/db-retry';
import { expireRpcName } from '@/lib/payments/payment-responses';
import { resolveRazorpayConfiguration } from '@/lib/payments/razorpay-config';
import {
  parseExpiredRecoveryBatch,
  type ExpiredRecoveryCandidate,
} from '@/lib/payments/expired-recovery-batch';

const GRACE_PERIOD_MS = 30 * 60 * 1000;
const EXPECTED_CURRENCY = 'INR';
const BATCH_LIMIT = 100;

interface OrderOutcome {
  orderId: string;
  action: ExpireAction['type'] | 'error';
  status?: string;
  reason?: string;
  error?: string;
}

type OrderStatusRow = { id: string; status: string; payment_status: string } | null;

function logWorker(event: string, detail: Record<string, unknown>): void {
  console.error(JSON.stringify({ scope: 'razorpay.restore_expired', event, ...detail }));
}

/** RPC errors that mean "not eligible" rather than "failed". */
function isNotEligibleError(message: string | undefined): boolean {
  if (!message) return false;
  const m = message.toLowerCase();
  return (
    m.includes('grace period') ||
    m.includes('not pending') ||
    m.includes('not in failed')
  );
}

async function restoreExpired(
  supabaseService: ReturnType<typeof createSupabaseServiceClient>,
  orderId: string,
): Promise<{ ok: boolean; status?: string; skip?: string; error?: string; transitioned?: boolean }> {
  const { data, error } = await rpcWithRetries(async () =>
    await supabaseService.rpc('expire_order', {
      p_order_id: orderId,
    }),
  );
  if (error) {
    const message = typeof error.message === 'string' ? error.message : undefined;
    if (isNotEligibleError(message) || (message ?? '').includes('no longer pending')) {
      // Either the order was never eligible, or a payment won the race.
      // Re-read to classify.
      const order = await readOrderStatus(supabaseService, orderId);
      if (order?.payment_status === 'paid') {
        return { ok: true, skip: 'paid', status: order.status };
      }
      if (order?.status === 'cancelled') {
        return { ok: true, skip: 'already_cancelled', status: order.status };
      }
      return { ok: false, skip: 'not_eligible' };
    }
    return { ok: false, error: message ?? 'restore_failed' };
  }
  const result = data as { status?: string } | null;
  return { ok: true, status: 'cancelled', transitioned: true, ...result };
}

/** Re-read an order's status/payment_status for post-transition classification. */
async function readOrderStatus(
  supabaseService: ReturnType<typeof createSupabaseServiceClient>,
  orderId: string,
): Promise<OrderStatusRow> {
  const { data, error } = await supabaseService
    .from('orders')
    .select('id, status, payment_status')
    .eq('id', orderId)
    .single();
  if (error || !data) return null;
  return data as { id: string; status: string; payment_status: string };
}

async function processOrder(params: {
  supabaseService: ReturnType<typeof createSupabaseServiceClient>;
  gateway: GatewayClient | null;
  keySecret: string | undefined;
  order: ExpiredRecoveryCandidate;
}): Promise<OrderOutcome> {
  const { supabaseService, gateway, keySecret, order } = params;

  // No gateway order was ever created => the order expired unpaid. The DB
  // restore function is the authoritative grace-period + pending check.
  if (!order.razorpay_order_id) {
    const r = await restoreExpired(supabaseService, order.id);
    if (r.error) return { orderId: order.id, action: 'error', error: r.error };
    if (r.skip) return { orderId: order.id, action: 'skip', reason: r.skip };
    return { orderId: order.id, action: 'restore', status: r.status };
  }

  // A gateway order exists but we cannot reconcile it (not configured). Never
  // restore or fail without gateway evidence.
  if (!gateway || !keySecret) {
    return { orderId: order.id, action: 'skip', reason: 'gateway_unavailable' };
  }

  // Reconcile order (authoritative attempts) + payments; fail closed on error.
  const reconciled = await reconcileOrderAttempts({
    gateway,
    razorpayOrderId: order.razorpay_order_id,
    expectedAmount: order.total * 100,
    expectedCurrency: EXPECTED_CURRENCY,
  });

  const action = planExpireAction({
    order,
    gatewayOrder: reconciled.gatewayOrder,
    decision: reconciled.decision,
  });

  // The tested RPC mapping is the single source of truth for dispatch.
  switch (expireRpcName(action)) {
    case 'restore_order_stock': {
      const r = await restoreExpired(supabaseService, order.id);
      if (r.error) return { orderId: order.id, action: 'error', error: r.error };
      if (r.skip) return { orderId: order.id, action: 'skip', reason: r.skip };
      return { orderId: order.id, action: 'restore', status: r.status };
    }

    case 'confirm_order_payment': {
      if (action.type !== 'confirm') {
        return { orderId: order.id, action: 'skip', reason: 'unreachable' };
      }
      const signature = computeRazorpaySignature(
        keySecret,
        order.razorpay_order_id,
        action.paymentId,
      );
      const { data, error } = await rpcWithRetries(async () =>
        await supabaseService.rpc('confirm_order_payment', {
          p_order_id: order.id,
          p_payment_id: action.paymentId,
          p_signature: signature,
        }),
      );
      if (error) {
        return {
          orderId: order.id,
          action: 'error',
          error: typeof error.message === 'string' ? error.message : 'rpc_failed',
        };
      }
      const status = (data as { status?: string } | null)?.status;
      if (status === 'reconciliation_required') {
        return { orderId: order.id, action: 'skip', reason: 'reconciliation_required' };
      }
      return { orderId: order.id, action: 'confirm', status };
    }

    case 'fail_order_payment': {
      if (action.type !== 'fail') {
        return { orderId: order.id, action: 'skip', reason: 'unreachable' };
      }
      const { data, error } = await rpcWithRetries(async () =>
        await supabaseService.rpc('fail_order_payment', {
          p_order_id: order.id,
          p_gateway_status: 'failed',
          p_payment_id: action.paymentId,
          p_signature_valid: true,
        }),
      );
      if (error) {
        return {
          orderId: order.id,
          action: 'error',
          error: typeof error.message === 'string' ? error.message : 'rpc_failed',
        };
      }
      const status = (data as { status?: string } | null)?.status;
      if (status === 'reconciliation_required') {
        return { orderId: order.id, action: 'skip', reason: 'reconciliation_required' };
      }
      return { orderId: order.id, action: 'fail', status };
    }

    default:
      return {
        orderId: order.id,
        action: 'skip',
        reason: action.type === 'skip' ? action.reason : 'no_rpc',
      };
  }
}

async function handle(request: Request, _supabaseService?: ReturnType<typeof createSupabaseServiceClient>): Promise<NextResponse> {
  // Fail-closed cron auth. A missing secret always rejects.
  const secret = process.env.CRON_SECRET;
  const authHeader = request.headers.get('authorization');
  if (!authorizeCron(secret, authHeader)) {
    logWorker('cron_auth_rejected', {
      reason: !secret ? 'missing_secret' : 'mismatch',
    });
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabaseService = _supabaseService ?? createSupabaseServiceClient();

  const configuration = resolveRazorpayConfiguration(process.env);
  const gateway = configuration.ok
    ? createRazorpayGateway(configuration.keyId, configuration.keySecret)
    : null;
  const keySecret = configuration.ok ? configuration.keySecret : undefined;
  if (!configuration.ok) {
    logWorker('gateway_configuration_rejected', { reason: configuration.reason });
  }

  // Candidate selection uses the app clock as a coarse pre-filter only; the DB
  // restore function is the authoritative grace-period + pending check.
  const cutoff = new Date(Date.now() - GRACE_PERIOD_MS).toISOString();

  const { data: orders, error } = await supabaseService.rpc(
    'claim_payment_recovery_batch',
    { p_cutoff: cutoff, p_batch_limit: BATCH_LIMIT },
  );

  if (error) {
    logWorker('query_failed', { code: error.code });
    return NextResponse.json({ error: 'Failed to query orders' }, { status: 500 });
  }

  const candidates = parseExpiredRecoveryBatch(orders);
  if (!candidates) {
    logWorker('invalid_batch_response', {});
    return NextResponse.json({ error: 'Invalid recovery batch' }, { status: 500 });
  }
  const outcomes: OrderOutcome[] = [];

  for (const order of candidates) {
    try {
      outcomes.push(
        await processOrder({ supabaseService, gateway, keySecret, order }),
      );
    } catch {
      logWorker('process_failed', {
        orderId: order.id,
      });
      outcomes.push({ orderId: order.id, action: 'error', error: 'processing_failed' });
    }
  }

  return NextResponse.json({
    processed: outcomes.length,
    results: outcomes,
  });
}

export async function POST(request: Request): Promise<NextResponse> {
  return handle(request);
}

// Vercel Cron invokes the endpoint with GET; the same fail-closed auth applies.
export async function GET(request: Request): Promise<NextResponse> {
  return handle(request);
}

export { restoreExpired, processOrder };