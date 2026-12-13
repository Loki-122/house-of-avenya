/**
 * Razorpay SDK adapter.
 *
 * Wraps the installed SDK (razorpay@2.9.8) behind the narrow GatewayClient
 * interface so the reconciliation logic stays SDK-agnostic and testable.
 *
 * Verified SDK surface (node_modules/razorpay/dist/types):
 *   - orders.fetchPayments(orderId)  -> { entity, count, items: Payment[] }  (orders.d.ts:471-480)
 *   - orders.fetch(orderId)          -> RazorpayOrder { status, attempts, … } (orders.d.ts:454, 161-166)
 *   - payments.fetch(paymentId)      -> RazorpayPayment { status, … }          (payments.d.ts:609, 82)
 *
 * NOTE: orders.fetchPayments has no pagination parameter in the installed types,
 * so the adapter reports `count` and lets the reconciliation layer detect
 * incomplete pagination (count > items.length) and return reconcile-required.
 */
import Razorpay from 'razorpay';
import type {
  GatewayClient,
  GatewayOrder,
  GatewayPayment,
} from './razorpay-reconcile';

export function createRazorpayGateway(keyId: string, keySecret: string): GatewayClient {
  const razorpay = new Razorpay({ key_id: keyId, key_secret: keySecret });

  return {
    async fetchOrder(orderId: string): Promise<GatewayOrder> {
      const order = await razorpay.orders.fetch(orderId);
      return {
        id: order.id,
        status: order.status,
        attempts: typeof order.attempts === 'number' ? order.attempts : 0,
      };
    },

    async fetchOrderPayments(
      orderId: string,
    ): Promise<{ count: number; items: GatewayPayment[] }> {
      const pageSize = 100;
      const seen = new Set<string>();
      const allItems: GatewayPayment[] = [];
      let skip = 0;
      let totalCount = 0;
      while (true) {
        const res = await (razorpay.payments.all as (params: Record<string, unknown>) => Promise<{
          entity: string;
          count: number;
          items: Array<{ id: string; order_id: string; amount: number; currency: string; status: string }>;
        }>)({ order_id: orderId, count: pageSize, skip });
        const items: GatewayPayment[] = (res.items ?? [])
          .filter((p) => p.order_id === orderId)
          .map((p) => ({
            id: p.id,
            order_id: p.order_id,
            amount: Number(p.amount),
            currency: p.currency,
            status: p.status,
          }))
          .filter((p) => {
            if (seen.has(p.id)) return false;
            seen.add(p.id);
            return true;
          });
        allItems.push(...items);
        totalCount = typeof res.count === 'number' ? res.count : allItems.length;
        if ((res.items ?? []).length < pageSize || allItems.length >= totalCount) break;
        skip += pageSize;
        if (skip > 10000) break;
      }
      return { count: totalCount || allItems.length, items: allItems };
    },

    async fetchPayment(paymentId: string): Promise<GatewayPayment> {
      const p = await razorpay.payments.fetch(paymentId);
      return {
        id: p.id,
        order_id: p.order_id,
        amount: Number(p.amount),
        currency: p.currency,
        status: p.status,
      };
    },
  };
}