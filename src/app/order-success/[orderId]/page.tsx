import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  requireCustomer,
  getCustomerOrderById,
  type CustomerOrderDetail,
} from '@/lib/customer-orders';
import { formatPrice } from '@/lib/format';
import { getOrderSuccessState } from '@/lib/order-success-state';

export const metadata: Metadata = {
  title: 'Order Confirmed — House of Avenya',
  robots: { index: false, follow: false },
};

const PAYMENT_STATUS_LABELS: Record<string, string> = {
  pending: 'Pending',
  paid: 'Paid',
  failed: 'Failed',
  refunded: 'Refunded',
};

const ORDER_STATUS_LABELS: Record<string, string> = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  processing: 'Processing',
  shipped: 'Shipped',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
};

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export default async function OrderSuccessPage({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  const { orderId } = await params;
  const session = await requireCustomer();

  let order: CustomerOrderDetail | null = null;
  let fetchError: string | null = null;

  try {
    order = await getCustomerOrderById(session, orderId);
  } catch (err) {
    fetchError = err instanceof Error ? err.message : 'Failed to load order';
  }

  if (!fetchError && !order) {
    notFound();
  }

  if (fetchError) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-24 text-center">
        <span aria-hidden="true" className="mx-auto block h-px w-12 bg-brand-terracotta" />
        <p className="mt-10 font-display text-editorial-lg italic leading-snug text-brand-espresso/85">
          Something went wrong.
        </p>
        <p className="mx-auto mt-6 max-w-lg font-sans text-editorial-sm leading-relaxed text-brand-espresso/70">
          {fetchError}
        </p>
        <div className="mt-12">
          <Link
            href="/account/orders"
            className="group/cta inline-flex items-center gap-3 font-sans text-[0.6875rem] uppercase tracking-[0.25em] text-brand-espresso"
          >
            <span className="relative">
              View Your Orders
              <span
                aria-hidden="true"
                className="absolute -bottom-1.5 left-0 h-px w-full origin-left scale-x-0 bg-brand-terracotta transition-transform duration-500 group-hover/cta:scale-x-100"
              />
            </span>
          </Link>
        </div>
      </div>
    );
  }

  const displayState = getOrderSuccessState(order!.paymentStatus);
  const isPaid = displayState === 'success';
  const isFailed = displayState === 'failed';
  const isPending = displayState === 'pending';

  return (
    <div className="animate-fade-in mx-auto max-w-3xl px-6 py-16 md:py-24">
      {/* Header */}
      <div className="text-center">
        <span aria-hidden="true" className="mx-auto block h-px w-12 bg-brand-terracotta" />

        {isPaid && (
          <>
            <p className="mt-10 font-sans text-[0.625rem] uppercase tracking-[0.45em] text-brand-antiqueGoldDark">
              Payment Confirmed
            </p>
            <h1 className="mt-4 font-display text-[clamp(2.25rem,5vw,3.5rem)] font-light uppercase leading-[1.05] tracking-[-0.01em] text-brand-espresso">
              Thank You
            </h1>
            <p className="mx-auto mt-6 max-w-lg font-sans text-editorial-sm leading-relaxed text-brand-espresso/70">
              Your order has been confirmed. A confirmation has been sent to your
              email.
            </p>
          </>
        )}

        {isPending && (
          <>
            <p className="mt-10 font-sans text-[0.625rem] uppercase tracking-[0.45em] text-brand-antiqueGoldDark">
              Payment Pending
            </p>
            <h1 className="mt-4 font-display text-[clamp(2.25rem,5vw,3.5rem)] font-light uppercase leading-[1.05] tracking-[-0.01em] text-brand-espresso">
              Confirmation Pending
            </h1>
            <p className="mx-auto mt-6 max-w-lg font-sans text-editorial-sm leading-relaxed text-brand-espresso/70">
              Your payment is being verified. We will confirm your order shortly.
              You can check the status in your orders.
            </p>
          </>
        )}

        {isFailed && (
          <>
            <p className="mt-10 font-sans text-[0.625rem] uppercase tracking-[0.45em] text-brand-burgundy">
              Payment Not Completed
            </p>
            <h1 className="mt-4 font-display text-[clamp(2.25rem,5vw,3.5rem)] font-light uppercase leading-[1.05] tracking-[-0.01em] text-brand-espresso">
              Payment Unsuccessful
            </h1>
            <p className="mx-auto mt-6 max-w-lg font-sans text-editorial-sm leading-relaxed text-brand-espresso/70">
              Your payment could not be completed. Please try again or contact
              support for assistance.
            </p>
          </>
        )}
      </div>

      {/* Order details card */}
      <div className="mt-12 rounded-xl border border-brand-antiqueGold/30 bg-brand-cream/40 p-6 sm:p-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="font-sans text-[0.625rem] uppercase tracking-[0.3em] text-brand-espresso/50">
              Order Number
            </p>
            <p className="mt-1 font-display text-xl uppercase tracking-[0.08em] text-brand-espresso">
              {order!.orderNumber}
            </p>
            <p className="mt-1 text-xs text-brand-espresso/45">
              Placed on {formatDate(order!.createdAt)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex rounded-full border px-2.5 py-1 text-[0.625rem] font-medium uppercase tracking-[0.15em] ${
                isPaid
                  ? 'border-emerald-700/20 bg-emerald-700/[0.07] text-emerald-800'
                  : isFailed
                    ? 'border-brand-burgundy/25 bg-brand-burgundy/[0.07] text-brand-burgundy'
                    : 'border-amber-600/25 bg-amber-500/10 text-amber-700'
              }`}
            >
              {PAYMENT_STATUS_LABELS[order!.paymentStatus] ?? order!.paymentStatus}
            </span>
            <span className="inline-flex rounded-full border border-brand-antiqueGold/30 bg-brand-antiqueGold/10 px-2.5 py-1 text-[0.625rem] font-medium uppercase tracking-[0.15em] text-brand-antiqueGoldDark">
              {ORDER_STATUS_LABELS[order!.status] ?? order!.status}
            </span>
          </div>
        </div>

        {/* Items */}
        <div className="mt-8 overflow-x-auto">
          <table className="w-full min-w-[480px] text-sm">
            <thead>
              <tr className="border-b border-brand-espresso/10 text-left text-[0.625rem] font-medium uppercase tracking-[0.15em] text-brand-espresso/50">
                <th className="pb-3 pr-4">Product</th>
                <th className="pb-3 pr-4">Size</th>
                <th className="pb-3 pr-4">Colour</th>
                <th className="pb-3 pr-4 text-right">Qty</th>
                <th className="pb-3 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {order!.items.map((item) => (
                <tr key={item.id} className="border-b border-brand-espresso/10 last:border-0">
                  <td className="py-4 pr-4">
                    <p className="font-medium text-brand-espresso">{item.productName}</p>
                    {item.category && (
                      <p className="mt-0.5 text-xs text-brand-espresso/45">{item.category}</p>
                    )}
                  </td>
                  <td className="py-4 pr-4 text-brand-espresso/70">{item.size ?? '—'}</td>
                  <td className="py-4 pr-4 text-brand-espresso/70">{item.color ?? '—'}</td>
                  <td className="py-4 pr-4 text-right text-brand-espresso/70">{item.quantity}</td>
                  <td className="py-4 text-right font-medium text-brand-espresso">
                    {formatPrice(item.total)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Totals */}
        <dl className="mt-6 space-y-2.5 border-t border-brand-espresso/10 pt-6 text-sm">
          <div className="flex items-baseline justify-between">
            <dt className="text-brand-espresso/55">Subtotal</dt>
            <dd className="text-brand-espresso">{formatPrice(order!.subtotal)}</dd>
          </div>
          <div className="flex items-baseline justify-between">
            <dt className="text-brand-espresso/55">Shipping</dt>
            <dd className="text-brand-espresso">
              {order!.shippingCost === 0 ? 'Free' : formatPrice(order!.shippingCost)}
            </dd>
          </div>
          {order!.discountAmount > 0 && (
            <div className="flex items-baseline justify-between">
              <dt className="text-brand-espresso/55">Discount</dt>
              <dd className="text-brand-espresso">−{formatPrice(order!.discountAmount)}</dd>
            </div>
          )}
          <div className="flex items-baseline justify-between border-t border-brand-espresso/10 pt-3">
            <dt className="font-display text-base uppercase tracking-[0.08em] text-brand-espresso">
              Total
            </dt>
            <dd className="font-display text-lg text-brand-espresso">
              {formatPrice(order!.total)}
            </dd>
          </div>
        </dl>
      </div>

      {/* Actions */}
      <div className="mt-12 flex flex-col items-center justify-center gap-6 sm:flex-row sm:gap-10">
        <Link
          href="/account/orders"
          className="group/cta inline-flex items-center gap-3 font-sans text-[0.6875rem] uppercase tracking-[0.25em] text-brand-espresso"
        >
          <span className="relative">
            View My Orders
            <span
              aria-hidden="true"
              className="absolute -bottom-1.5 left-0 h-px w-full origin-left scale-x-0 bg-brand-terracotta transition-transform duration-500 group-hover/cta:scale-x-100"
            />
          </span>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="transition-transform duration-500 group-hover/cta:translate-x-1.5"
          >
            <line x1="4" y1="12" x2="20" y2="12" />
            <polyline points="13 5 20 12 13 19" />
          </svg>
        </Link>

        <span aria-hidden="true" className="hidden h-px w-8 bg-brand-antiqueGold/40 sm:block" />

        <Link
          href="/women"
          className="group/cta inline-flex items-center gap-3 font-sans text-[0.6875rem] uppercase tracking-[0.25em] text-brand-espresso"
        >
          <span className="relative">
            Continue Shopping
            <span
              aria-hidden="true"
              className="absolute -bottom-1.5 left-0 h-px w-full origin-left scale-x-0 bg-brand-terracotta transition-transform duration-500 group-hover/cta:scale-x-100"
            />
          </span>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="transition-transform duration-500 group-hover/cta:translate-x-1.5"
          >
            <line x1="4" y1="12" x2="20" y2="12" />
            <polyline points="13 5 20 12 13 19" />
          </svg>
        </Link>
      </div>

      <p className="mt-10 text-center text-xs text-brand-espresso/40">
        Order reference: {order!.id}
      </p>
    </div>
  );
}
