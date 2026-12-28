// Pure, testable validation logic for the one-time admin payment reconciliation.
// NO I/O, NO framework imports. Safe to unit test in isolation.

export const RECOVERY_ORDER_ID = '6a68bf05-e755-4bc3-8e30-0d88c1fb08ae';
export const RECOVERY_RAZORPAY_ORDER_ID = 'order_UHYNXjNIbj361F';
export const RECOVERY_RAZORPAY_PAYMENT_ID = 'pay_UHYOFV1YjEzK24';
export const RECOVERY_EXPECTED_AMOUNT_PAISE = 84900;
export const RECOVERY_EXPECTED_CURRENCY = 'INR';

export interface ReconciliationOrder {
  id: string;
  status: string;
  payment_status: string;
  total: number;
  razorpay_order_id: string | null;
}

export interface ReconciliationPayment {
  id: string;
  order_id: string;
  status: string;
  amount: number;
  currency: string;
}

export type ReconciliationValidation =
  | { ok: true }
  | { ok: false; reason: string };

/**
 * Validate that the Supabase order and Razorpay payment match the hardcoded
 * recovery identifiers and that the payment is captured with the correct amount
 * and currency. Returns { ok: true } only when everything matches.
 */
export function validateReconciliation(
  order: ReconciliationOrder,
  payment: ReconciliationPayment,
): ReconciliationValidation {
  // Order state checks
  if (order.payment_status === 'paid') {
    return { ok: false, reason: 'already_paid' };
  }
  if (order.payment_status === 'refunded') {
    return { ok: false, reason: 'refunded' };
  }
  if (order.razorpay_order_id !== RECOVERY_RAZORPAY_ORDER_ID) {
    return { ok: false, reason: 'razorpay_order_id_mismatch' };
  }
  if (order.total * 100 !== RECOVERY_EXPECTED_AMOUNT_PAISE) {
    return { ok: false, reason: 'amount_mismatch' };
  }

  // Payment checks
  if (payment.id !== RECOVERY_RAZORPAY_PAYMENT_ID) {
    return { ok: false, reason: 'payment_id_mismatch' };
  }
  if (payment.order_id !== RECOVERY_RAZORPAY_ORDER_ID) {
    return { ok: false, reason: 'payment_order_id_mismatch' };
  }
  if (payment.status !== 'captured') {
    return { ok: false, reason: 'payment_not_captured' };
  }
  if (payment.amount !== RECOVERY_EXPECTED_AMOUNT_PAISE) {
    return { ok: false, reason: 'payment_amount_mismatch' };
  }
  if (payment.currency !== RECOVERY_EXPECTED_CURRENCY) {
    return { ok: false, reason: 'payment_currency_mismatch' };
  }

  return { ok: true };
}
