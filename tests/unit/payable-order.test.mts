import { test } from 'node:test';
import assert from 'node:assert/strict';

import { evaluatePayableOrder } from '../../src/lib/payments/payable-order.ts';

test('pending order without restoration is allowed', () => {
  assert.deepEqual(evaluatePayableOrder({ paymentStatus: 'pending', restored: false }), {
    allowed: true,
  });
});

test('paid order is rejected (existing behaviour preserved)', () => {
  assert.deepEqual(evaluatePayableOrder({ paymentStatus: 'paid', restored: false }), {
    allowed: false,
    status: 400,
    error: 'Order already paid',
  });
});

test('failed order is rejected', () => {
  const decision = evaluatePayableOrder({ paymentStatus: 'failed', restored: true });
  assert.equal(decision.allowed, false);
  if (!decision.allowed) assert.equal(decision.status, 409);
});

test('refunded order is rejected', () => {
  const decision = evaluatePayableOrder({ paymentStatus: 'refunded', restored: false });
  assert.equal(decision.allowed, false);
  if (!decision.allowed) assert.equal(decision.status, 409);
});

test('pending order with restoration ledger record is rejected', () => {
  const decision = evaluatePayableOrder({ paymentStatus: 'pending', restored: true });
  assert.equal(decision.allowed, false);
  if (!decision.allowed) {
    assert.equal(decision.status, 409);
    assert.match(decision.error, /stock was restored/);
  }
});

test('missing payment_status is rejected (fail closed)', () => {
  for (const paymentStatus of [null, undefined, '']) {
    const decision = evaluatePayableOrder({ paymentStatus, restored: false });
    assert.equal(decision.allowed, false);
    if (!decision.allowed) assert.equal(decision.status, 409);
  }
});
