import { test } from 'node:test';
import assert from 'node:assert/strict';

import { resolveExistingOrderAction } from '../../src/lib/checkout-existing-order.ts';

test('existing paid order shows success confirmation', () => {
  assert.equal(resolveExistingOrderAction('paid'), 'show-success');
});

test('existing pending order proceeds to payment, not success', () => {
  assert.equal(resolveExistingOrderAction('pending'), 'proceed-to-payment');
});

test('existing failed order requires a new order (no automatic payment)', () => {
  assert.equal(resolveExistingOrderAction('failed'), 'require-new-order');
});

test('existing refunded order requires a new order (no automatic payment)', () => {
  assert.equal(resolveExistingOrderAction('refunded'), 'require-new-order');
});

test('missing or unknown payment status fails closed to require-new-order', () => {
  for (const status of [null, undefined, '', 'cancelled', 'PAID', ' Pending']) {
    assert.equal(resolveExistingOrderAction(status), 'require-new-order');
  }
});
