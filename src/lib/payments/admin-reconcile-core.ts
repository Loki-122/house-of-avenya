import type { AdminSessionCookiePayload } from '@/lib/admin-session-cookie';
import { RECOVERY_ORDER_ID, RECOVERY_RAZORPAY_ORDER_ID, RECOVERY_RAZORPAY_PAYMENT_ID, validateReconciliation } from '@/lib/payments/admin-reconcile';
import { computeRazorpaySignature } from '@/lib/payments/payment-security';
import type { GatewayPayment } from '@/lib/payments/razorpay-reconcile';

export interface ReconcileDeps {
  isSameOrigin: boolean;
  adminSessionCookieValue: string | undefined;
  verifyAdminSession: (value: string) => AdminSessionCookiePayload | null;
  verifyAccessToken: (token: string) => Promise<{ profile?: { role?: string } } | null>;
  resolveConfig: (env: Record<string, string | undefined>) => { ok: true; keyId: string; keySecret: string } | { ok: false; reason: string };
  fetchOrder: () => Promise<{ data: unknown; error: unknown }>;
  fetchPayment: (paymentId: string) => Promise<GatewayPayment>;
  rpc: (name: string, params: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  env: Record<string, string | undefined>;
}

export interface ReconcileResult {
  status: number;
  body: Record<string, unknown>;
}

function logReconcile(event: string, detail: Record<string, unknown>): void {
  console.error(JSON.stringify({ scope: 'admin.reconcile', event, ...detail }));
}

export async function handleReconcileCore(deps: ReconcileDeps): Promise<ReconcileResult> {
  // 1. CSRF check
  if (!deps.isSameOrigin) {
    return { status: 403, body: { error: 'Forbidden' } };
  }

  // 2. Admin session cookie verification
  if (!deps.adminSessionCookieValue) {
    return { status: 401, body: { error: 'Admin session required' } };
  }
  const session = deps.verifyAdminSession(deps.adminSessionCookieValue);
  if (!session) {
    return { status: 401, body: { error: 'Invalid admin session' } };
  }

  // 3. Verify admin role via Supabase
  const verified = await deps.verifyAccessToken(session.accessToken);
  if (!verified || verified.profile?.role !== 'admin') {
    return { status: 403, body: { error: 'Admin access required' } };
  }

  // 4. Resolve Razorpay config
  const configuration = deps.resolveConfig(deps.env);
  if (!configuration.ok) {
    logReconcile('configuration_rejected', { reason: configuration.reason });
    return { status: 503, body: { error: 'Payment gateway configuration error' } };
  }
  const { keySecret: razorpayKeySecret } = configuration;

  // 5. Read order from Supabase
  const { data: orderData, error: orderError } = await deps.fetchOrder();
  if (orderError || !orderData) {
    logReconcile('order_not_found', { orderId: RECOVERY_ORDER_ID });
    return { status: 404, body: { error: 'Order not found' } };
  }
  const order = orderData as { id: string; status: string; payment_status: string; total: number; razorpay_order_id: string | null; razorpay_payment_id: string | null };

  // 6. Idempotent: already confirmed
  if (order.payment_status === 'paid') {
    return { status: 200, body: { success: true, alreadyPaid: true, orderId: order.id, paymentStatus: order.payment_status } };
  }
  if (order.payment_status === 'refunded') {
    return { status: 409, body: { error: 'Order has been refunded' } };
  }

  // 7. Fetch payment from Razorpay
  let payment: GatewayPayment;
  try {
    payment = await deps.fetchPayment(RECOVERY_RAZORPAY_PAYMENT_ID);
  } catch {
    logReconcile('razorpay_fetch_failed', { orderId: order.id });
    return { status: 502, body: { error: 'Failed to fetch payment from Razorpay' } };
  }

  // 8. Validate
  const validation = validateReconciliation(
    { id: order.id, status: order.status, payment_status: order.payment_status, total: order.total, razorpay_order_id: order.razorpay_order_id },
    { id: payment.id, order_id: payment.order_id, status: payment.status, amount: payment.amount, currency: payment.currency },
  );
  if (!validation.ok) {
    logReconcile(validation.reason, { orderId: order.id });
    return { status: 409, body: { error: validation.reason } };
  }

  // 9. Call RPC
  const paymentSignature = computeRazorpaySignature(razorpayKeySecret, RECOVERY_RAZORPAY_ORDER_ID, RECOVERY_RAZORPAY_PAYMENT_ID);
  const { data, error } = await deps.rpc('confirm_order_payment', {
    p_order_id: RECOVERY_ORDER_ID,
    p_payment_id: RECOVERY_RAZORPAY_PAYMENT_ID,
    p_signature: paymentSignature,
  });

  if (error) {
    logReconcile('confirm_rpc_error', { orderId: RECOVERY_ORDER_ID, code: (error as { code?: string }).code });
    return { status: 500, body: { error: 'Failed to confirm order' } };
  }

  const rpcStatus = (data as { status?: string } | null)?.status ?? null;
  logReconcile('reconciliation_complete', { orderId: RECOVERY_ORDER_ID, rpcStatus });

  if (rpcStatus === 'confirmed' || rpcStatus === 'confirmed_cart_not_cleared') {
    if (rpcStatus === 'confirmed_cart_not_cleared') {
      try {
        await deps.rpc('cleanup_cart_for_paid_order', { p_order_id: RECOVERY_ORDER_ID });
      } catch {
        logReconcile('cart_cleanup_failed', { orderId: RECOVERY_ORDER_ID });
      }
    }
    return { status: 200, body: { success: true, orderId: RECOVERY_ORDER_ID, rpcStatus } };
  }

  if (rpcStatus === 'already_paid') {
    return { status: 200, body: { success: true, alreadyPaid: true, orderId: RECOVERY_ORDER_ID, rpcStatus } };
  }

  if (rpcStatus === 'reconciliation_required' || rpcStatus === 'refunded_no_change' || rpcStatus === 'terminal_order_no_change') {
    return { status: 409, body: { error: 'Reconciliation required', rpcStatus } };
  }

  logReconcile('unexpected_rpc_status', { orderId: RECOVERY_ORDER_ID, rpcStatus });
  return { status: 500, body: { error: 'Unexpected reconciliation result' } };
}
