/**
 * Pure Razorpay payment reconciliation logic.
 *
 * NO I/O. NO framework imports. NO Node built-ins. This module is safe to unit
 * test in isolation and to import from any runtime.
 *
 * Design rules enforced here (Phase 2 / Phase 3):
 *   - Only statuses confirmed in the installed SDK are recognised:
 *       'created' | 'authorized' | 'captured' | 'refunded' | 'failed'
 *     (node_modules/razorpay/dist/types/payments.d.ts:82). There is NO
 *     'cancelled' payment status; any other string is "unknown" and must never
 *     be mapped to failed.
 *   - A captured attempt (with matching amount/currency) => confirm.
 *   - Any authorized attempt => hold (never fail, never restore stock).
 *   - A definitive failure requires EVERY attempt to be 'failed' and all
 *     attempts to be fully enumerated (no missing pagination).
 *   - Anything incomplete, ambiguous, unknown, or unavailable => reconcile
 *     required; never guess.
 */

export type RazorpayAttemptStatus =
  | 'created'
  | 'authorized'
  | 'captured'
  | 'refunded'
  | 'failed';

export const KNOWN_ATTEMPT_STATUSES: readonly RazorpayAttemptStatus[] = [
  'created',
  'authorized',
  'captured',
  'refunded',
  'failed',
];

/** Minimal gateway payment shape used for reconciliation. */
export interface GatewayPayment {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: string;
}

/** Minimal gateway order shape (orders.fetch). */
export interface GatewayOrder {
  id: string;
  status: string;
  attempts: number;
}

/**
 * Narrow gateway interface. Implemented by the real Razorpay SDK wrapper and by
 * test doubles. Keeping it abstract makes reconciliation unit-testable without
 * network access.
 */
export interface GatewayClient {
  fetchOrder(orderId: string): Promise<GatewayOrder>;
  fetchOrderPayments(orderId: string): Promise<{ count: number; items: GatewayPayment[] }>;
  fetchPayment(paymentId: string): Promise<GatewayPayment>;
}

export interface PaymentAttempt {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: string;
}

export type ReconcileDecision =
  | { kind: 'confirm'; paymentId: string }
  | { kind: 'hold'; reason: 'authorized' }
  | { kind: 'fail'; paymentId: string | null }
  | { kind: 'reconcile_required'; reason: string }
  | { kind: 'no_change'; reason: string };

export interface OrderSnapshot {
  id: string;
  payment_status: string;
  status: string;
  razorpay_order_id: string | null;
  total: number;
}

function toAttempt(payment: GatewayPayment): PaymentAttempt {
  return {
    id: payment.id,
    order_id: payment.order_id,
    amount: payment.amount,
    currency: payment.currency,
    status: payment.status,
  };
}

/**
 * Decide the terminal payment outcome from a fully-enumerated set of attempts.
 */
export function decidePaymentOutcome(input: {
  attempts: PaymentAttempt[];
  reportedCount: number;
  expectedAttempts: number | null;
  expectedAmount: number;
  expectedCurrency: string;
  expectedOrderId: string;
}): ReconcileDecision {
  const { attempts, reportedCount, expectedAttempts, expectedAmount, expectedCurrency, expectedOrderId } = input;

  // Completeness must be established from the authoritative order attempt count
  // (orders.fetch().attempts). If it is missing or invalid, fail closed.
  if (expectedAttempts === null || !Number.isFinite(expectedAttempts) || expectedAttempts < 0) {
    return { kind: 'reconcile_required', reason: 'attempt_count_unavailable' };
  }

  // The returned records must cover BOTH the order's attempt count and any count
  // the payments collection reports; otherwise pagination is incomplete.
  const required = Math.max(expectedAttempts, reportedCount);
  if (attempts.length < required) {
    return { kind: 'reconcile_required', reason: 'incomplete_attempts' };
  }

  // More payment records than the order reports => gateway reads disagree.
  if (attempts.length > expectedAttempts) {
    return { kind: 'reconcile_required', reason: 'attempt_count_mismatch' };
  }

  // No attempt at all: no gateway evidence either way.
  if (attempts.length === 0) {
    return { kind: 'reconcile_required', reason: 'no_attempts' };
  }

  // Every attempt must belong to the order we are reconciling.
  if (attempts.some((a) => a.order_id !== expectedOrderId)) {
    return { kind: 'reconcile_required', reason: 'order_mismatch' };
  }

  // Unknown status (including a hypothetical 'cancelled') => ambiguous.
  if (attempts.some((a) => !KNOWN_ATTEMPT_STATUSES.includes(a.status as RazorpayAttemptStatus))) {
    return { kind: 'reconcile_required', reason: 'unknown_status' };
  }

  // Any captured attempt => the money is captured; confirm it.
  const captured = attempts.find((a) => a.status === 'captured');
  if (captured) {
    if (captured.amount !== expectedAmount || captured.currency !== expectedCurrency) {
      return { kind: 'reconcile_required', reason: 'amount_or_currency_mismatch' };
    }
    return { kind: 'confirm', paymentId: captured.id };
  }

  // Authorized (manual capture) => hold; never fail; never restore stock.
  if (attempts.some((a) => a.status === 'authorized')) {
    return { kind: 'hold', reason: 'authorized' };
  }

  // Refunded => was captured then refunded; needs manual reconciliation.
  if (attempts.some((a) => a.status === 'refunded')) {
    return { kind: 'reconcile_required', reason: 'refunded_attempt' };
  }

  // A still-'created' (not yet attempted) payment is not terminal.
  if (attempts.some((a) => a.status === 'created')) {
    return { kind: 'no_change', reason: 'attempt_pending' };
  }

  // Every attempt failed => definitive failure.
  if (attempts.every((a) => a.status === 'failed')) {
    return { kind: 'fail', paymentId: attempts[0].id };
  }

  return { kind: 'reconcile_required', reason: 'unclassified' };
}

/**
 * Validate the payment ID returned by the authenticated Razorpay checkout
 * callback independently when the order-payment collection is incomplete.
 *
 * This fallback can confirm only an individually fetched, captured payment
 * whose ID, order, amount and currency all match. It never declares a payment
 * failed from a single record because other attempts may be missing.
 */
export function decideDirectPaymentOutcome(input: {
  payment: GatewayPayment;
  expectedPaymentId: string;
  expectedOrderId: string;
  expectedAmount: number;
  expectedCurrency: string;
}): ReconcileDecision {
  const { payment, expectedPaymentId, expectedOrderId, expectedAmount, expectedCurrency } = input;

  if (payment.id !== expectedPaymentId || payment.order_id !== expectedOrderId) {
    return { kind: 'reconcile_required', reason: 'direct_payment_mismatch' };
  }
  if (!KNOWN_ATTEMPT_STATUSES.includes(payment.status as RazorpayAttemptStatus)) {
    return { kind: 'reconcile_required', reason: 'unknown_status' };
  }
  if (payment.status === 'captured') {
    if (payment.amount !== expectedAmount || payment.currency !== expectedCurrency) {
      return { kind: 'reconcile_required', reason: 'amount_or_currency_mismatch' };
    }
    return { kind: 'confirm', paymentId: payment.id };
  }
  if (payment.status === 'authorized') {
    return { kind: 'hold', reason: 'authorized' };
  }
  return { kind: 'reconcile_required', reason: 'direct_payment_not_captured' };
}

export interface ReconcileResult {
  gatewayOrder: GatewayOrder | null;
  attempts: PaymentAttempt[];
  reportedCount: number;
  decision: ReconcileDecision;
}

/**
 * Fetch and reconcile every payment attempt for a Razorpay order.
 *
 * The authoritative attempt count comes from orders.fetch(); the payments list
 * is validated against it. A gateway error on either read is reported as
 * reconcile_required('gateway_unavailable') so the caller leaves the order
 * unchanged instead of guessing.
 */
export async function reconcileOrderAttempts(params: {
  gateway: GatewayClient;
  razorpayOrderId: string;
  expectedAmount: number;
  expectedCurrency: string;
}): Promise<ReconcileResult> {
  const { gateway, razorpayOrderId, expectedAmount, expectedCurrency } = params;

  // Authoritative attempt count comes from orders.fetch(), not the payments list.
  let gatewayOrder: GatewayOrder;
  try {
    gatewayOrder = await gateway.fetchOrder(razorpayOrderId);
  } catch {
    return {
      gatewayOrder: null,
      attempts: [],
      reportedCount: 0,
      decision: { kind: 'reconcile_required', reason: 'gateway_unavailable' },
    };
  }

  let list: { count: number; items: GatewayPayment[] };
  try {
    list = await gateway.fetchOrderPayments(razorpayOrderId);
  } catch {
    return {
      gatewayOrder,
      attempts: [],
      reportedCount: 0,
      decision: { kind: 'reconcile_required', reason: 'gateway_unavailable' },
    };
  }

  const attempts = (list.items ?? []).map(toAttempt);
  const reportedCount = typeof list.count === 'number' ? list.count : attempts.length;

  const decision = decidePaymentOutcome({
    attempts,
    reportedCount,
    expectedAttempts:
      typeof gatewayOrder.attempts === 'number' ? gatewayOrder.attempts : null,
    expectedAmount,
    expectedCurrency,
    expectedOrderId: razorpayOrderId,
  });

  return { gatewayOrder, attempts, reportedCount, decision };
}

export type VerifyAction =
  | { type: 'already_paid' }
  | { type: 'refunded' }
  | { type: 'reconcile_required'; reason: string }
  | { type: 'confirm'; paymentId: string }
  | { type: 'fail'; paymentId: string | null; signatureValid: boolean }
  | { type: 'hold' };

/**
 * Combine the stored order state with the reconciled decision into the action
 * the verification route must take.
 *
 *   - paid / refunded are terminal and never overwritten.
 *   - confirm proceeds even if the callback signature was invalid, because the
 *     captured payment is established from server-side gateway data.
 *   - fail is NEVER taken on an invalid signature (requirement: never fail
 *     solely because the signature is invalid); it requires both a definitive
 *     gateway failure AND a valid callback signature.
 */
export function planVerifyOutcome(input: {
  order: OrderSnapshot;
  decision: ReconcileDecision;
  signatureValid: boolean;
}): VerifyAction {
  const { order, decision, signatureValid } = input;

  if (order.payment_status === 'paid') {
    return { type: 'already_paid' };
  }
  if (order.payment_status === 'refunded') {
    return { type: 'refunded' };
  }

  switch (decision.kind) {
    case 'confirm':
      return { type: 'confirm', paymentId: decision.paymentId };
    case 'hold':
      return { type: 'hold' };
    case 'fail':
      return signatureValid
        ? { type: 'fail', paymentId: decision.paymentId, signatureValid }
        : { type: 'reconcile_required', reason: 'invalid_signature' };
    case 'reconcile_required':
      return { type: 'reconcile_required', reason: decision.reason };
    case 'no_change':
      return { type: 'reconcile_required', reason: decision.reason };
  }
}

export type ExpireAction =
  | { type: 'restore' }
  | { type: 'confirm'; paymentId: string }
  | { type: 'fail'; paymentId: string | null }
  | { type: 'skip'; reason: string };

/**
 * Decide what the expired-order worker must do for one candidate order.
 *
 * Terminal decisions (confirm / hold / fail / pending) take precedence over the
 * zero-attempt fallback. Restoration happens ONLY when both gateway reads agree
 * and are complete: the order reports 0 attempts and status 'created', and the
 * payments list returned nothing (no_attempts). Any disagreement or incomplete
 * result skips restoration and requires reconciliation.
 */
export function planExpireAction(input: {
  order: OrderSnapshot;
  gatewayOrder: GatewayOrder | null;
  decision: ReconcileDecision;
}): ExpireAction {
  const { order, gatewayOrder, decision } = input;

  if (order.payment_status !== 'pending') {
    return { type: 'skip', reason: 'not_pending' };
  }

  // A gateway read failure means the order must not be restored or failed.
  if (!gatewayOrder) {
    return { type: 'skip', reason: 'gateway_unavailable' };
  }

  // Terminal decisions take precedence over the zero-attempt fallback.
  switch (decision.kind) {
    case 'confirm':
      return { type: 'confirm', paymentId: decision.paymentId };
    case 'hold':
      return { type: 'skip', reason: 'authorized_hold' };
    case 'fail':
      return { type: 'fail', paymentId: decision.paymentId };
    case 'no_change':
      return { type: 'skip', reason: 'attempt_pending' };
    case 'reconcile_required':
      break;
  }

  // Zero-attempt restore requires consistent, complete gateway reads: the order
  // reports 0 attempts AND status 'created' (never 'attempted'/'paid'), and the
  // payments list returned nothing (no_attempts). Otherwise skip.
  if (
    decision.reason === 'no_attempts' &&
    gatewayOrder.attempts === 0 &&
    gatewayOrder.status === 'created'
  ) {
    return { type: 'restore' };
  }

  return { type: 'skip', reason: decision.reason };
}