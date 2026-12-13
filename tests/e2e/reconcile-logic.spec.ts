import { test, expect } from '@playwright/test';
import { decidePaymentOutcome } from '../../src/lib/payments/razorpay-reconcile';

test.describe('reconcile logic (mocked)', () => {
  const base = {
    reportedCount: 1,
    expectedAttempts: 1,
    expectedAmount: 1640000,
    expectedCurrency: 'INR',
    expectedOrderId: 'order_1',
  };

  test('mismatch + one captured matching -> confirmable', async () => {
    const d = decidePaymentOutcome({
      ...base,
      attempts: [{ id: 'pay_1', order_id: 'order_1', amount: 1640000, currency: 'INR', status: 'captured' }],
    });
    expect(d.kind).toBe('confirm');
  });

  test('mismatch + no captured -> not confirmed', async () => {
    const d = decidePaymentOutcome({
      ...base,
      attempts: [{ id: 'pay_1', order_id: 'order_1', amount: 1640000, currency: 'INR', status: 'created' }],
    });
    expect(d.kind).not.toBe('confirm');
  });

  test('mismatch + multiple captured -> reconcile_required', async () => {
    const d = decidePaymentOutcome({
      ...base,
      attempts: [
        { id: 'pay_1', order_id: 'order_1', amount: 1640000, currency: 'INR', status: 'captured' },
        { id: 'pay_2', order_id: 'order_1', amount: 1640000, currency: 'INR', status: 'captured' },
      ],
    });
    expect(d.kind).toBe('reconcile_required');
  });

  test('wrong amount -> not confirm', async () => {
    const d = decidePaymentOutcome({
      ...base,
      attempts: [{ id: 'pay_1', order_id: 'order_1', amount: 100, currency: 'INR', status: 'captured' }],
    });
    expect(d.kind).not.toBe('confirm');
  });

  test('wrong currency -> not confirm', async () => {
    const d = decidePaymentOutcome({
      ...base,
      attempts: [{ id: 'pay_1', order_id: 'order_1', amount: 1640000, currency: 'USD', status: 'captured' }],
    });
    expect(d.kind).not.toBe('confirm');
  });

  test('other order -> not confirm', async () => {
    const d = decidePaymentOutcome({
      ...base,
      attempts: [{ id: 'pay_1', order_id: 'order_other', amount: 1640000, currency: 'INR', status: 'captured' }],
    });
    expect(d.kind).not.toBe('confirm');
  });

  test('under-count + one captured matching -> reconcile_required', async () => {
    const d = decidePaymentOutcome({
      attempts: [{ id: 'pay_1', order_id: 'order_1', amount: 1640000, currency: 'INR', status: 'captured' }],
      reportedCount: 2,
      expectedAttempts: 2,
      expectedAmount: 1640000,
      expectedCurrency: 'INR',
      expectedOrderId: 'order_1',
    });
    expect(d.kind).toBe('reconcile_required');
  });

  test('under-count + no captured -> rejected', async () => {
    const d = decidePaymentOutcome({
      attempts: [{ id: 'pay_1', order_id: 'order_1', amount: 1640000, currency: 'INR', status: 'created' }],
      reportedCount: 2,
      expectedAttempts: 2,
      expectedAmount: 1640000,
      expectedCurrency: 'INR',
      expectedOrderId: 'order_1',
    });
    expect(d.kind).not.toBe('confirm');
  });

  test('under-count + multiple captured -> rejected', async () => {
    const d = decidePaymentOutcome({
      attempts: [
        { id: 'pay_1', order_id: 'order_1', amount: 1640000, currency: 'INR', status: 'captured' },
        { id: 'pay_2', order_id: 'order_1', amount: 1640000, currency: 'INR', status: 'captured' },
      ],
      reportedCount: 3,
      expectedAttempts: 3,
      expectedAmount: 1640000,
      expectedCurrency: 'INR',
      expectedOrderId: 'order_1',
    });
    expect(d.kind).not.toBe('confirm');
  });

  test('authorized not captured -> not paid', async () => {
    const d = decidePaymentOutcome({
      ...base,
      attempts: [{ id: 'pay_1', order_id: 'order_1', amount: 1640000, currency: 'INR', status: 'authorized' }],
    });
    expect(d.kind).not.toBe('confirm');
  });
});
