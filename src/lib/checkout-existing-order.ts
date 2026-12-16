/**
 * Pure decision for an idempotent checkout retry.
 *
 * When the checkout endpoint returns an already-existing order, the client must not
 * assume the existing order was paid. The server supplies the order's
 * current payment_status (fetched owned by the authenticated user); this
 * maps it to a safe UI action. Unknown/missing statuses fail closed to
 * 'require-new-order' — never show success, never auto-start payment.
 */

export type ExistingOrderAction =
  | 'show-success'
  | 'proceed-to-payment'
  | 'require-new-order';

export function resolveExistingOrderAction(
  paymentStatus: string | null | undefined,
): ExistingOrderAction {
  if (paymentStatus === 'paid') return 'show-success';
  if (paymentStatus === 'pending') return 'proceed-to-payment';
  return 'require-new-order';
}
