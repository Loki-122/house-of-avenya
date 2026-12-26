import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mapCancelOutcome,
  resolvePaymentActionEligibility,
} from '@/lib/account/order-payment-actions';

test('retry and cancel are allowed for pending unpaid orders', () => {
  assert.deepEqual(
    resolvePaymentActionEligibility({ status: 'pending', paymentStatus: 'pending' }),
    { canRetry: true, canCancel: true },
  );
});

test('retry and cancel are allowed for failed unpaid orders', () => {
  assert.deepEqual(
    resolvePaymentActionEligibility({ status: 'failed', paymentStatus: 'failed' }),
    { canRetry: true, canCancel: true },
  );
});

test('retry and cancel are allowed for a failed order with a pending payment', () => {
  assert.deepEqual(
    resolvePaymentActionEligibility({ status: 'failed', paymentStatus: 'pending' }),
    { canRetry: true, canCancel: true },
  );
});

test('retry and cancel are not allowed for paid orders', () => {
  assert.deepEqual(
    resolvePaymentActionEligibility({ status: 'pending', paymentStatus: 'paid' }),
    { canRetry: false, canCancel: false },
  );
  assert.deepEqual(
    resolvePaymentActionEligibility({ status: 'confirmed', paymentStatus: 'paid' }),
    { canRetry: false, canCancel: false },
  );
});

test('retry and cancel are not allowed for refunded orders', () => {
  assert.deepEqual(
    resolvePaymentActionEligibility({ status: 'pending', paymentStatus: 'refunded' }),
    { canRetry: false, canCancel: false },
  );
});

test('retry and cancel are not allowed for cancelled orders', () => {
  assert.deepEqual(
    resolvePaymentActionEligibility({ status: 'cancelled', paymentStatus: 'pending' }),
    { canRetry: false, canCancel: false },
  );
});

test('retry and cancel are not allowed for non-terminal active orders', () => {
  assert.deepEqual(
    resolvePaymentActionEligibility({ status: 'processing', paymentStatus: 'pending' }),
    { canRetry: false, canCancel: false },
  );
  assert.deepEqual(
    resolvePaymentActionEligibility({ status: 'shipped', paymentStatus: 'pending' }),
    { canRetry: false, canCancel: false },
  );
});

test('mapCancelOutcome maps cancelled', () => {
  assert.deepEqual(mapCancelOutcome({ status: 'cancelled' }), { kind: 'cancelled' });
});

test('mapCancelOutcome maps order_missing to not_found', () => {
  assert.deepEqual(mapCancelOutcome({ status: 'order_missing' }), {
    kind: 'not_found',
  });
});

test('mapCancelOutcome maps not_cancellable with reason', () => {
  assert.deepEqual(mapCancelOutcome({ status: 'not_cancellable', reason: 'authorised_or_captured' }), {
    kind: 'not_cancellable',
    reason: 'authorised_or_captured',
  });
});

test('mapCancelOutcome maps no_change', () => {
  assert.deepEqual(mapCancelOutcome({ status: 'no_change' }), { kind: 'no_change' });
});

test('mapCancelOutcome maps unknown/null to error', () => {
  assert.deepEqual(mapCancelOutcome(null), { kind: 'error' });
  assert.deepEqual(mapCancelOutcome({ status: 'weird' }), { kind: 'error' });
});
