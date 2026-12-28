import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  validateReconciliation,
  RECOVERY_ORDER_ID,
  RECOVERY_RAZORPAY_ORDER_ID,
  RECOVERY_RAZORPAY_PAYMENT_ID,
  RECOVERY_EXPECTED_AMOUNT_PAISE,
  RECOVERY_EXPECTED_CURRENCY,
} from '../../src/lib/payments/admin-reconcile.ts';

const validOrder = {
  id: RECOVERY_ORDER_ID,
  status: 'pending',
  payment_status: 'pending',
  total: 849,
  razorpay_order_id: RECOVERY_RAZORPAY_ORDER_ID,
};

const validPayment = {
  id: RECOVERY_RAZORPAY_PAYMENT_ID,
  order_id: RECOVERY_RAZORPAY_ORDER_ID,
  status: 'captured',
  amount: RECOVERY_EXPECTED_AMOUNT_PAISE,
  currency: RECOVERY_EXPECTED_CURRENCY,
};

console.log('=== admin reconciliation validation tests ===');

test('valid order + captured payment passes validation', () => {
  const result = validateReconciliation(validOrder, validPayment);
  assert.equal(result.ok, true);
});

test('already-paid order is rejected', () => {
  const result = validateReconciliation({ ...validOrder, payment_status: 'paid' }, validPayment);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.reason, 'already_paid');
});

test('refunded order is rejected', () => {
  const result = validateReconciliation({ ...validOrder, payment_status: 'refunded' }, validPayment);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.reason, 'refunded');
});

test('wrong razorpay_order_id on order is rejected', () => {
  const result = validateReconciliation({ ...validOrder, razorpay_order_id: 'order_wrong' }, validPayment);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.reason, 'razorpay_order_id_mismatch');
});

test('wrong order total is rejected', () => {
  const result = validateReconciliation({ ...validOrder, total: 999 }, validPayment);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.reason, 'amount_mismatch');
});

test('mismatched payment ID is rejected', () => {
  const result = validateReconciliation(validOrder, { ...validPayment, id: 'pay_wrong' });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.reason, 'payment_id_mismatch');
});

test('mismatched payment order_id is rejected', () => {
  const result = validateReconciliation(validOrder, { ...validPayment, order_id: 'order_wrong' });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.reason, 'payment_order_id_mismatch');
});

test('non-captured payment (authorized) is rejected', () => {
  const result = validateReconciliation(validOrder, { ...validPayment, status: 'authorized' });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.reason, 'payment_not_captured');
});

test('non-captured payment (failed) is rejected', () => {
  const result = validateReconciliation(validOrder, { ...validPayment, status: 'failed' });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.reason, 'payment_not_captured');
});

test('wrong payment amount is rejected', () => {
  const result = validateReconciliation(validOrder, { ...validPayment, amount: 99900 });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.reason, 'payment_amount_mismatch');
});

test('wrong payment currency is rejected', () => {
  const result = validateReconciliation(validOrder, { ...validPayment, currency: 'USD' });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.reason, 'payment_currency_mismatch');
});

test('null razorpay_order_id on order is rejected', () => {
  const result = validateReconciliation({ ...validOrder, razorpay_order_id: null }, validPayment);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.reason, 'razorpay_order_id_mismatch');
});

console.log('=== admin reconciliation validation tests complete ===');
