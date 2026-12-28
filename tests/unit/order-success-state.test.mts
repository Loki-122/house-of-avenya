import { test } from 'node:test';
import assert from 'node:assert/strict';

import { getOrderSuccessState } from '../../src/lib/order-success-state.ts';

console.log('=== order-success state tests ===');

test('paid payment status returns success', () => {
  assert.equal(getOrderSuccessState('paid'), 'success');
});

test('pending payment status returns pending', () => {
  assert.equal(getOrderSuccessState('pending'), 'pending');
});

test('failed payment status returns failed', () => {
  assert.equal(getOrderSuccessState('failed'), 'failed');
});

test('refunded payment status returns pending (not success)', () => {
  assert.equal(getOrderSuccessState('refunded'), 'pending');
});

test('unknown payment status returns pending (safe default)', () => {
  assert.equal(getOrderSuccessState('unknown'), 'pending');
});

test('empty payment status returns pending (safe default)', () => {
  assert.equal(getOrderSuccessState(''), 'pending');
});

console.log('=== order-success state tests complete ===');
