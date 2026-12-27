'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

type Customer = { name: string; email: string; contact: string };

type Props = {
  orderId: string;
  customer: Customer;
  canRetry: boolean;
  canCancel: boolean;
};

type VerifyResponse = {
  success?: boolean;
  alreadyPaid?: boolean;
};

function loadRazorpayScript(): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') return resolve(false);
    if (window.Razorpay) return resolve(true);
    const existing = document.querySelector<HTMLScriptElement>(
      'script[data-razorpay="1"]',
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(true));
      existing.addEventListener('error', () => resolve(false));
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.dataset.razorpay = '1';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function OrderPaymentActions({
  orderId,
  customer,
  canRetry,
  canCancel,
}: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState<'retry' | 'cancel' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function clear(): void {
    setMessage(null);
    setError(null);
  }

  async function retry(): Promise<void> {
    clear();
    setBusy('retry');
    try {
      const response = await fetch('/api/payments/razorpay/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId }),
        cache: 'no-store',
      });
      const payload = await response.json();
      if (!response.ok) {
        setError(
          payload?.error ??
            'Unable to start payment. Please try again.',
        );
        setBusy(null);
        return;
      }

      const loaded = await loadRazorpayScript();
      if (!loaded) {
        setError(
          'Unable to load Razorpay Checkout. Please check your connection and try again.',
        );
        setBusy(null);
        return;
      }

      const options = {
        key: payload.keyId,
        amount: payload.amount,
        currency: payload.currency,
        name: 'House of Avenya',
        description: `Order ${payload.orderNumber}`,
        order_id: payload.razorpayOrderId,
        prefill: {
          name: payload.customer?.name ?? customer.name,
          email: payload.customer?.email ?? customer.email,
          contact: payload.customer?.contact ?? customer.contact,
        },
        theme: { color: '#7a4b2a' },
        handler: async (response: {
          razorpay_payment_id: string;
          razorpay_order_id: string;
          razorpay_signature: string;
        }) => {
          try {
            const verifyResponse = await fetch('/api/payments/razorpay/verify', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_order_id: response.razorpay_order_id,
                razorpay_signature: response.razorpay_signature,
              }),
              cache: 'no-store',
            });
            const verifyPayload = (await verifyResponse.json()) as VerifyResponse;
            if (verifyResponse.ok) {
              setMessage(
                verifyPayload?.alreadyPaid
                  ? 'Payment confirmed. Thank you!'
                  : 'Payment confirmed.',
              );
              router.refresh();
            } else {
              setError(
                'Payment was captured but confirmation could not be completed. Please contact support with your order reference.',
              );
            }
          } catch {
            setError(
              'Payment was captured but confirmation could not be completed. Please contact support with your order reference.',
            );
          } finally {
            setBusy(null);
          }
        },
        modal: {
          ondismiss: () => {
            setBusy(null);
            setMessage('Checkout cancelled. Your order remains unpaid.');
          },
        },
      };

      const rzp = new window.Razorpay(options);
      rzp.on('payment.failed', () => {
        setMessage('Payment failed. You can try again.');
        setBusy(null);
      });
      rzp.open();
    } catch {
      setError('Unable to start payment. Please try again.');
      setBusy(null);
    }
  }

  async function cancel(): Promise<void> {
    clear();
    setBusy('cancel');
    try {
      const response = await fetch(
        `/api/account/orders/${encodeURIComponent(orderId)}/cancel`,
        { method: 'POST', cache: 'no-store' },
      );
      const payload = await response.json();
      if (!response.ok) {
        setError(
          payload?.error ?? 'Unable to cancel this order.',
        );
        setBusy(null);
        return;
      }
      setMessage('Order cancelled.');
      router.refresh();
      setBusy(null);
    } catch {
      setError('Unable to cancel this order.');
      setBusy(null);
    }
  }

  return (
    <div className="mt-6 rounded-xl border border-brand-espresso/10 bg-brand-cream/40 p-5">
      <p className="text-[0.625rem] font-medium uppercase tracking-[0.2em] text-brand-espresso/50">
        Order actions
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={retry}
          disabled={!canRetry || busy !== null}
          className="inline-flex items-center rounded-full border border-brand-antiqueGold/40 bg-brand-antiqueGold/10 px-4 py-2 text-xs font-medium uppercase tracking-[0.15em] text-brand-espresso transition-colors hover:bg-brand-antiqueGold/20 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy === 'retry' ? 'Opening payment…' : 'Retry payment'}
        </button>
        <button
          type="button"
          onClick={cancel}
          disabled={!canCancel || busy !== null}
          className="inline-flex items-center rounded-full border border-brand-burgundy/30 bg-transparent px-4 py-2 text-xs font-medium uppercase tracking-[0.15em] text-brand-burgundy transition-colors hover:bg-brand-burgundy/[0.07] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy === 'cancel' ? 'Cancelling…' : 'Cancel order'}
        </button>
      </div>

      {error && (
        <p
          role="alert"
          className="mt-3 text-sm text-brand-burgundy"
        >
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="mt-3 text-sm text-brand-espresso/70">
          {message}
        </p>
      )}
    </div>
  );
}
