export type PaymentActionOrder = {
  status: string;
  paymentStatus: string;
};

export type PaymentActionEligibility = {
  canRetry: boolean;
  canCancel: boolean;
};

const ACTIVE_ORDER_STATUSES = ['pending', 'failed'];
const UNPAID_PAYMENT_STATUSES = ['pending', 'failed'];

/**
 * Determine whether a customer can retry payment or cancel an order.
 */
export function resolvePaymentActionEligibility(
  order: PaymentActionOrder,
): PaymentActionEligibility {
  const isActiveOrder = ACTIVE_ORDER_STATUSES.includes(order.status);
  const isUnpaid = UNPAID_PAYMENT_STATUSES.includes(order.paymentStatus);

  const canRetry = isActiveOrder && isUnpaid;
  const canCancel = isActiveOrder && isUnpaid;

  return { canRetry, canCancel };
}

export type CancelRpcOutcome = {
  status: string;
  reason?: string;
};

export type CancelOutcome =
  | { kind: 'cancelled' }
  | { kind: 'not_found' }
  | { kind: 'not_cancellable'; reason?: string }
  | { kind: 'no_change' }
  | { kind: 'reconciliation_required' }
  | { kind: 'error' };

/**
 * Map the atomic `cancel_order` RPC result to a client outcome. Pure and
 * unit-testable; the route just passes the JSON through.
 */
export function mapCancelOutcome(
  outcome: CancelRpcOutcome | null | undefined,
): CancelOutcome {
  if (!outcome || typeof outcome.status !== 'string') return { kind: 'error' };
  switch (outcome.status) {
    case 'cancelled':
      return { kind: 'cancelled' };
    case 'order_missing':
      return { kind: 'not_found' };
    case 'not_cancellable':
      return { kind: 'not_cancellable', reason: outcome.reason };
     case 'no_change':
       return { kind: 'no_change' };
     case 'reconciliation_required':
       return { kind: 'reconciliation_required' };
     default:
      return { kind: 'error' };
  }
}
