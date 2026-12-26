/**
 * Pure mapping from payment decisions to HTTP responses and worker RPC names.
 *
 * Extracted so the routes stay thin and the mappings are unit-testable without
 * importing Next.js or Supabase. No I/O.
 */
import type { ExpireAction, VerifyAction } from './razorpay-reconcile';

export interface HttpResponse {
  status: number;
  body: Record<string, unknown>;
}

/**
 * Map a verification action (plus the confirm/fail RPC result status) to the
 * HTTP response the verify route returns.
 */
export function verifyHttpResponse(input: {
  action: VerifyAction;
  orderId: string;
  orderNumber?: string | null;
  rpcStatus?: string | null;
}): HttpResponse {
  const { action, orderId, orderNumber, rpcStatus } = input;

  switch (action.type) {
    case 'already_paid':
      return { status: 200, body: { success: true, alreadyPaid: true, orderId } };

    case 'refunded':
      return { status: 409, body: { error: 'This order has been refunded.' } };

    case 'hold':
      return {
        status: 409,
        body: {
          error: 'Payment authorized but not yet captured. Your order is on hold.',
        },
      };

    case 'reconcile_required':
      if (action.reason === 'invalid_signature') {
        return { status: 400, body: { error: 'Payment verification failed' } };
      }
      return {
        status: 409,
        body: { error: 'Payment could not be verified. Please contact support.' },
      };

    case 'fail':
      switch (rpcStatus) {
        case 'failed':
          return { status: 402, body: { error: 'Payment was not successful.' } };
        case 'already_paid':
          return { status: 200, body: { success: true, alreadyPaid: true, orderId } };
        case 'refunded_no_change':
          return { status: 409, body: { error: 'This order has been refunded.' } };
        default:
          return { status: 409, body: { error: 'Payment reconciliation required' } };
      }

    case 'confirm':
      switch (rpcStatus) {
        case 'confirmed':
        case 'already_paid':
          return {
            status: 200,
            body: { success: true, orderId, orderNumber: orderNumber ?? null },
          };
        case 'confirmed_cart_not_cleared':
          return {
            status: 200,
            body: {
              success: true,
              orderId,
              orderNumber: orderNumber ?? null,
              cartCleanupRequired: true,
            },
          };
        case 'refunded_no_change':
          return { status: 409, body: { error: 'This order has been refunded.' } };
        case 'reconciliation_required':
          return { status: 409, body: { error: 'Payment reconciliation required' } };
        default:
          return { status: 500, body: { error: 'Failed to confirm order' } };
      }
  }
}

export type ExpireRpc =
  | 'restore_order_stock'
  | 'confirm_order_payment'
  | 'fail_order_payment'
  | null;

/**
 * The RPC the expired-order worker dispatches for a given action. `null` means
 * no database call is made (skip).
 */
export function expireRpcName(action: ExpireAction): ExpireRpc {
  switch (action.type) {
    case 'restore':
      return 'restore_order_stock';
    case 'confirm':
      return 'confirm_order_payment';
    case 'fail':
      return 'fail_order_payment';
    case 'skip':
      return null;
  }
}