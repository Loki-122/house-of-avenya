/**
 * Pure gate for Razorpay order creation.
 *
 * NO I/O. An order may only receive a new Razorpay order while it is still
 * payable: payment_status 'pending' and no stock restoration recorded.
 * A restored order can never be confirmed (confirm_order_payment refuses
 * once stock was restored), so creating a gateway order for one risks a
 * captured payment that cannot be confirmed.
 */

export type PayableDecision =
  | { allowed: true }
  | { allowed: false; status: number; error: string };

export function evaluatePayableOrder(input: {
  paymentStatus: string | null | undefined;
  restored: boolean;
}): PayableDecision {
  const { paymentStatus, restored } = input;

  if (paymentStatus === 'paid') {
    return { allowed: false, status: 400, error: 'Order already paid' };
  }

  if (paymentStatus !== 'pending') {
    return {
      allowed: false,
      status: 409,
      error: 'This order cannot be paid in its current state.',
    };
  }

  if (restored) {
    return {
      allowed: false,
      status: 409,
      error: 'This order can no longer be paid because its stock was restored.',
    };
  }

  return { allowed: true };
}
