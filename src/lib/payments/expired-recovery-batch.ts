import type { OrderSnapshot } from './razorpay-reconcile';

export type ExpiredRecoveryCandidate = OrderSnapshot & {
  razorpay_order_id: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseExpiredRecoveryBatch(
  value: unknown,
): ExpiredRecoveryCandidate[] | null {
  if (!Array.isArray(value)) return null;

  const candidates: ExpiredRecoveryCandidate[] = [];
  for (const item of value) {
    if (
      !isRecord(item) ||
      typeof item.id !== 'string' ||
      !item.id ||
      item.payment_status !== 'pending' ||
      typeof item.status !== 'string' ||
      typeof item.total !== 'number' ||
      !Number.isSafeInteger(item.total) ||
      item.total <= 0 ||
      (item.razorpay_order_id !== null &&
        typeof item.razorpay_order_id !== 'string')
    ) {
      return null;
    }

    candidates.push({
      id: item.id,
      payment_status: item.payment_status,
      status: item.status,
      total: item.total,
      razorpay_order_id: item.razorpay_order_id,
    });
  }

  return candidates;
}
