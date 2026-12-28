import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  decideDirectPaymentOutcome,
  decidePaymentOutcome,
  reconcileOrderAttempts,
  planVerifyOutcome,
  planExpireAction,
  type GatewayClient,
  type OrderSnapshot,
  type PaymentAttempt,
} from '../../src/lib/payments/razorpay-reconcile.ts';

const ORDER = 'order_ABC';
const AMOUNT = 100000; // paise
const CURRENCY = 'INR';

function attempt(partial: Partial<PaymentAttempt> & { id: string; status: string }): PaymentAttempt {
  return {
    order_id: ORDER,
    amount: AMOUNT,
    currency: CURRENCY,
    ...partial,
  } as PaymentAttempt;
}

function decide(
  attempts: PaymentAttempt[],
  reportedCount = attempts.length,
  expectedAttempts: number | null = reportedCount,
) {
  return decidePaymentOutcome({
    attempts,
    reportedCount,
    expectedAttempts,
    expectedAmount: AMOUNT,
    expectedCurrency: CURRENCY,
    expectedOrderId: ORDER,
  });
}

function gateway(overrides: Partial<GatewayClient>): GatewayClient {
  return {
    fetchOrder: async () => ({ id: ORDER, status: 'attempted', attempts: 1 }),
    fetchOrderPayments: async () => ({ count: 1, items: [] }),
    fetchPayment: async () => {
      throw new Error('not used');
    },
    ...overrides,
  };
}

function order(partial: Partial<OrderSnapshot>): OrderSnapshot {
  return {
    id: 'o1',
    payment_status: 'pending',
    status: 'pending',
    razorpay_order_id: ORDER,
    total: 1000,
    ...partial,
  };
}

// 1. Valid captured payment
test('valid captured payment confirms', () => {
  const d = decide([attempt({ id: 'pay_1', status: 'captured' })]);
  assert.equal(d.kind, 'confirm');
  if (d.kind === 'confirm') assert.equal(d.paymentId, 'pay_1');
});

// 2. Duplicate captured callback (deterministic, idempotent at DB layer)
test('duplicate captured callback is stable', () => {
  const attempts = [attempt({ id: 'pay_1', status: 'captured' })];
  const a = decide(attempts);
  const b = decide(attempts);
  assert.deepEqual(a, b);
  assert.equal(a.kind, 'confirm');
});

// 4. Failed attempt with another captured attempt
test('failed + captured attempts confirm (captured wins)', () => {
  const d = decide([
    attempt({ id: 'pay_failed', status: 'failed' }),
    attempt({ id: 'pay_ok', status: 'captured' }),
  ]);
  assert.equal(d.kind, 'confirm');
  if (d.kind === 'confirm') assert.equal(d.paymentId, 'pay_ok');
});

// 5. Authorized payment -> hold
test('authorized attempt holds', () => {
  const d = decide([attempt({ id: 'pay_a', status: 'authorized' })]);
  assert.equal(d.kind, 'hold');
});

// 6. Unknown gateway status -> reconcile required (never fail)
test('unknown status is reconcile-required', () => {
  const d = decide([attempt({ id: 'pay_x', status: 'cancelled' })]);
  assert.equal(d.kind, 'reconcile_required');
  if (d.kind === 'reconcile_required') assert.equal(d.reason, 'unknown_status');
});

// 7. Gateway API unavailable
test('gateway unavailable is reconcile-required', async () => {
  const res = await reconcileOrderAttempts({
    gateway: gateway({
      fetchOrderPayments: async () => {
        throw new Error('network');
      },
    }),
    razorpayOrderId: ORDER,
    expectedAmount: AMOUNT,
    expectedCurrency: CURRENCY,
  });
  assert.equal(res.decision.kind, 'reconcile_required');
  if (res.decision.kind === 'reconcile_required') {
    assert.equal(res.decision.reason, 'gateway_unavailable');
  }
});

// 8. Incomplete pagination
test('incomplete pagination is reconcile-required', () => {
  const d = decide([attempt({ id: 'pay_1', status: 'captured' })], 5);
  assert.equal(d.kind, 'reconcile_required');
  if (d.kind === 'reconcile_required') assert.equal(d.reason, 'incomplete_attempts');
});

// 9. Late captured payment after expiry (worker plan confirms)
test('late captured payment after expiry confirms', () => {
  const d = decide([attempt({ id: 'pay_1', status: 'captured' })]);
  const action = planExpireAction({
    order: order({}),
    gatewayOrder: { id: ORDER, status: 'paid', attempts: 1 },
    decision: d,
  });
  assert.equal(action.type, 'confirm');
});

// 10. Already-paid order receiving a failure callback
test('already-paid order ignores failure callback', () => {
  const d = decide([attempt({ id: 'pay_f', status: 'failed' })]);
  const action = planVerifyOutcome({
    order: order({ payment_status: 'paid' }),
    decision: d,
    signatureValid: true,
  });
  assert.equal(action.type, 'already_paid');
});

// 11. Refunded order receiving a captured callback
test('refunded order ignores captured callback', () => {
  const d = decide([attempt({ id: 'pay_c', status: 'captured' })]);
  const action = planVerifyOutcome({
    order: order({ payment_status: 'refunded' }),
    decision: d,
    signatureValid: true,
  });
  assert.equal(action.type, 'refunded');
});

// 12. Duplicate expired-order worker execution (deterministic plan)
test('expire plan is deterministic across repeated runs', () => {
  const d = decide([]);
  const input = {
    order: order({}),
    gatewayOrder: { id: ORDER, status: 'created', attempts: 0 },
    decision: d,
  };
  const a = planExpireAction(input);
  const b = planExpireAction(input);
  assert.deepEqual(a, b);
  assert.equal(a.type, 'restore');
});

// Additional: all failed -> fail
test('all attempts failed is definitive failure', () => {
  const d = decide([
    attempt({ id: 'pay_1', status: 'failed' }),
    attempt({ id: 'pay_2', status: 'failed' }),
  ]);
  assert.equal(d.kind, 'fail');
});

// Additional: created + failed -> not terminal
test('created + failed is not a definitive failure', () => {
  const d = decide([
    attempt({ id: 'pay_1', status: 'created' }),
    attempt({ id: 'pay_2', status: 'failed' }),
  ]);
  assert.equal(d.kind, 'no_change');
});

// Additional: amount mismatch -> reconcile required
test('captured amount mismatch is reconcile-required', () => {
  const d = decide([attempt({ id: 'pay_1', status: 'captured', amount: 1 })]);
  assert.equal(d.kind, 'reconcile_required');
  if (d.kind === 'reconcile_required') {
    assert.equal(d.reason, 'amount_or_currency_mismatch');
  }
});

// Additional: attempt belongs to a different order -> reconcile required
test('attempt from another order is reconcile-required', () => {
  const d = decide([attempt({ id: 'pay_1', status: 'captured', order_id: 'order_OTHER' })]);
  assert.equal(d.kind, 'reconcile_required');
  if (d.kind === 'reconcile_required') assert.equal(d.reason, 'order_mismatch');
});

// Additional: no attempts -> reconcile required
test('no attempts is reconcile-required', () => {
  const d = decide([]);
  assert.equal(d.kind, 'reconcile_required');
});

// Additional: invalid signature + definitive failure -> not failed
test('invalid signature never fails an order', () => {
  const d = decide([attempt({ id: 'pay_f', status: 'failed' })]);
  const action = planVerifyOutcome({
    order: order({}),
    decision: d,
    signatureValid: false,
  });
  assert.equal(action.type, 'reconcile_required');
});

// Additional: invalid signature + captured -> still confirms (money captured)
test('invalid signature still confirms a captured payment', () => {
  const d = decide([attempt({ id: 'pay_c', status: 'captured' })]);
  const action = planVerifyOutcome({
    order: order({}),
    decision: d,
    signatureValid: false,
  });
  assert.equal(action.type, 'confirm');
});

// Additional: authoritative attempt count is missing -> fail closed
test('missing authoritative attempt count is reconcile-required', () => {
  const d = decide([attempt({ id: 'pay_1', status: 'captured' })], 1, null);
  assert.equal(d.kind, 'reconcile_required');
  if (d.kind === 'reconcile_required') assert.equal(d.reason, 'attempt_count_unavailable');
});

// Additional: fewer payment records than the order reports -> incomplete
test('returned attempts below authoritative count is reconcile-required', () => {
  const d = decide([attempt({ id: 'pay_1', status: 'captured' })], 1, 2);
  assert.equal(d.kind, 'reconcile_required');
  if (d.kind === 'reconcile_required') assert.equal(d.reason, 'incomplete_attempts');
});

// Additional: more records than the order reports -> reads disagree
test('more payment records than the order reports is reconcile-required', () => {
  const d = decide(
    [
      attempt({ id: 'pay_1', status: 'captured' }),
      attempt({ id: 'pay_2', status: 'captured' }),
    ],
    2,
    1,
  );
  assert.equal(d.kind, 'reconcile_required');
  if (d.kind === 'reconcile_required') assert.equal(d.reason, 'attempt_count_mismatch');
});

// Additional: order read failure => null gateway order + fail closed
test('order read failure yields null gateway order and gateway_unavailable', async () => {
  const res = await reconcileOrderAttempts({
    gateway: gateway({
      fetchOrder: async () => {
        throw new Error('down');
      },
    }),
    razorpayOrderId: ORDER,
    expectedAmount: AMOUNT,
    expectedCurrency: CURRENCY,
  });
  assert.equal(res.gatewayOrder, null);
  assert.equal(res.decision.kind, 'reconcile_required');
  if (res.decision.kind === 'reconcile_required') {
    assert.equal(res.decision.reason, 'gateway_unavailable');
  }
});

// Additional: expire plan - not pending is skipped
test('expire skips a non-pending order', () => {
  const action = planExpireAction({
    order: order({ payment_status: 'paid' }),
    gatewayOrder: { id: ORDER, status: 'created', attempts: 0 },
    decision: decide([]),
  });
  assert.equal(action.type, 'skip');
  if (action.type === 'skip') assert.equal(action.reason, 'not_pending');
});

// Additional: expire plan - gateway unavailable is skipped
test('expire skips when the gateway order is unavailable', () => {
  const action = planExpireAction({
    order: order({}),
    gatewayOrder: null,
    decision: decide([]),
  });
  assert.equal(action.type, 'skip');
  if (action.type === 'skip') assert.equal(action.reason, 'gateway_unavailable');
});

// Additional: expire plan - authorized is held
test('expire holds authorized payments', () => {
  const action = planExpireAction({
    order: order({}),
    gatewayOrder: { id: ORDER, status: 'attempted', attempts: 1 },
    decision: decide([attempt({ id: 'pay_a', status: 'authorized' })]),
  });
  assert.equal(action.type, 'skip');
  if (action.type === 'skip') assert.equal(action.reason, 'authorized_hold');
});

// Additional: expire plan - definitive failure fails
test('expire fails an order when every attempt failed', () => {
  const action = planExpireAction({
    order: order({}),
    gatewayOrder: { id: ORDER, status: 'attempted', attempts: 1 },
    decision: decide([attempt({ id: 'pay_f', status: 'failed' })]),
  });
  assert.equal(action.type, 'fail');
});

// Additional: expire plan - pending attempt is skipped
test('expire skips a pending attempt', () => {
  const action = planExpireAction({
    order: order({}),
    gatewayOrder: { id: ORDER, status: 'attempted', attempts: 1 },
    decision: decide([attempt({ id: 'pay_c', status: 'created' })]),
  });
  assert.equal(action.type, 'skip');
  if (action.type === 'skip') assert.equal(action.reason, 'attempt_pending');
});

// Additional: expire plan - zero-attempt restore requires gateway status 'created'
test('expire skips restore when the gateway order already attempted', () => {
  const action = planExpireAction({
    order: order({}),
    gatewayOrder: { id: ORDER, status: 'attempted', attempts: 0 },
    decision: decide([]),
  });
  assert.equal(action.type, 'skip');
});

// Additional: expire plan - attempts disagree between order and payments list
test('expire skips restore when attempt reads disagree', () => {
  const action = planExpireAction({
    order: order({}),
    gatewayOrder: { id: ORDER, status: 'created', attempts: 1 },
    decision: decide([], 0, 1),
  });
  assert.equal(action.type, 'skip');
});

// Direct payment lookup fallback: only a matching captured payment can confirm.
test('directly fetched captured payment confirms when the attempts list is incomplete', () => {
  const d = decideDirectPaymentOutcome({
    payment: { id: 'pay_direct', order_id: ORDER, amount: AMOUNT, currency: CURRENCY, status: 'captured' },
    expectedPaymentId: 'pay_direct',
    expectedOrderId: ORDER,
    expectedAmount: AMOUNT,
    expectedCurrency: CURRENCY,
  });
  assert.deepEqual(d, { kind: 'confirm', paymentId: 'pay_direct' });
});

test('direct payment lookup rejects a payment belonging to another order', () => {
  const d = decideDirectPaymentOutcome({
    payment: { id: 'pay_direct', order_id: 'order_OTHER', amount: AMOUNT, currency: CURRENCY, status: 'captured' },
    expectedPaymentId: 'pay_direct',
    expectedOrderId: ORDER,
    expectedAmount: AMOUNT,
    expectedCurrency: CURRENCY,
  });
  assert.deepEqual(d, { kind: 'reconcile_required', reason: 'direct_payment_mismatch' });
});

test('direct payment lookup rejects an amount or currency mismatch', () => {
  const d = decideDirectPaymentOutcome({
    payment: { id: 'pay_direct', order_id: ORDER, amount: AMOUNT - 1, currency: CURRENCY, status: 'captured' },
    expectedPaymentId: 'pay_direct',
    expectedOrderId: ORDER,
    expectedAmount: AMOUNT,
    expectedCurrency: CURRENCY,
  });
  assert.deepEqual(d, { kind: 'reconcile_required', reason: 'amount_or_currency_mismatch' });
});

test('directly fetched authorized payment is held, not confirmed or failed', () => {
  const d = decideDirectPaymentOutcome({
    payment: { id: 'pay_direct', order_id: ORDER, amount: AMOUNT, currency: CURRENCY, status: 'authorized' },
    expectedPaymentId: 'pay_direct',
    expectedOrderId: ORDER,
    expectedAmount: AMOUNT,
    expectedCurrency: CURRENCY,
  });
  assert.deepEqual(d, { kind: 'hold', reason: 'authorized' });
});

test('a directly fetched failed payment is not enough to fail an order', () => {
  const d = decideDirectPaymentOutcome({
    payment: { id: 'pay_direct', order_id: ORDER, amount: AMOUNT, currency: CURRENCY, status: 'failed' },
    expectedPaymentId: 'pay_direct',
    expectedOrderId: ORDER,
    expectedAmount: AMOUNT,
    expectedCurrency: CURRENCY,
  });
  assert.deepEqual(d, { kind: 'reconcile_required', reason: 'direct_payment_not_captured' });
});
