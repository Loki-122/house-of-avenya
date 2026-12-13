import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  paymentDismissMessage,
  paymentFailureMessage,
  shouldHandlePaymentFailed,
} from '../../src/lib/payment-failure.ts';

test('payment failure is handled before any outcome', () => {
  assert.equal(shouldHandlePaymentFailed('none'), true);
});

test('repeated payment failures remain handled (idempotent UI update)', () => {
  assert.equal(shouldHandlePaymentFailed('failed'), true);
});

test('payment failure after a successful payment is ignored', () => {
  assert.equal(shouldHandlePaymentFailed('paid'), false);
});

test('failure message is customer-friendly and notes the order is saved', () => {
  const message = paymentFailureMessage();
  assert.match(message, /could not be completed/i);
  assert.match(message, /order is saved/);
  assert.match(message, /try/i);
});

test('dismissal after confirmed failure reads as failure, distinct from cancel', () => {
  assert.match(paymentDismissMessage('failed'), /^Payment failed\./);
});

test('dismissal without failure reads as cancellation', () => {
  assert.match(paymentDismissMessage('none'), /^Payment cancelled\./);
});

test('dismissal messages do not promise payment retry from the account page', () => {
  for (const outcome of ['none', 'failed'] as const) {
    assert.doesNotMatch(paymentDismissMessage(outcome), /from your account/);
  }
});
