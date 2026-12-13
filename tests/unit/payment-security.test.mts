import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  computeRazorpaySignature,
  verifyRazorpaySignature,
  authorizeCron,
} from '../../src/lib/payments/payment-security.ts';

const SECRET = 'test_secret';
const ORDER = 'order_ABC';
const PAYMENT = 'pay_123';

// 3. Invalid signature
test('invalid signature is rejected', () => {
  const good = computeRazorpaySignature(SECRET, ORDER, PAYMENT);
  assert.equal(verifyRazorpaySignature(SECRET, ORDER, PAYMENT, good), true);
  assert.equal(verifyRazorpaySignature(SECRET, ORDER, PAYMENT, 'deadbeef'), false);
  assert.equal(verifyRazorpaySignature(SECRET, ORDER, PAYMENT, ''), false);
});

test('signature is order+payment scoped', () => {
  const sig = computeRazorpaySignature(SECRET, ORDER, PAYMENT);
  assert.equal(verifyRazorpaySignature(SECRET, ORDER, 'pay_other', sig), false);
  assert.equal(verifyRazorpaySignature(SECRET, 'order_other', PAYMENT, sig), false);
});

// 14. Missing CRON_SECRET
test('missing CRON_SECRET rejects', () => {
  assert.equal(authorizeCron(undefined, `Bearer ${SECRET}`), false);
  assert.equal(authorizeCron('', `Bearer ${SECRET}`), false);
  assert.equal(authorizeCron(null, `Bearer ${SECRET}`), false);
});

// 15. Unauthorized cron request
test('unauthorized cron request rejects', () => {
  assert.equal(authorizeCron(SECRET, `Bearer wrong`), false);
  assert.equal(authorizeCron(SECRET, SECRET), false);
  assert.equal(authorizeCron(SECRET, null), false);
});

test('authorized cron request accepts', () => {
  assert.equal(authorizeCron(SECRET, `Bearer ${SECRET}`), true);
});