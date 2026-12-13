/**
 * Pure helpers for Razorpay modal failure handling.
 *
 * A client-side 'payment.failed' event is a UI signal only: it must never
 * mark an order failed in the database. Authoritative failure transitions
 * come from server-side gateway reconciliation (verify route / expiry
 * worker). These helpers only decide message wording and callback
 * deduplication for the checkout UI.
 */

export type PaymentModalOutcome = 'none' | 'failed' | 'paid';

export function shouldHandlePaymentFailed(outcome: PaymentModalOutcome): boolean {
  return outcome !== 'paid';
}

export function paymentFailureMessage(): string {
  return 'Your payment could not be completed. Please try a different payment method, or close checkout and try again — your order is saved.';
}

export function paymentDismissMessage(outcome: PaymentModalOutcome): string {
  if (outcome === 'failed') {
    return 'Payment failed. Your order is saved — you can try paying again from checkout.';
  }
  return 'Payment cancelled. Your order is saved — complete payment from checkout when you are ready.';
}
