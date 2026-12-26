import { test } from 'node:test';
import assert from 'node:assert/strict';

import { expireRpcName, verifyHttpResponse } from '../../src/lib/payments/payment-responses.ts';

// expireRpcName mapping

test('expireRpcName maps restore to restore_order_stock', () => {
  assert.equal(expireRpcName({ type: 'restore' }), 'restore_order_stock');
});

test('expireRpcName maps confirm to confirm_order_payment', () => {
  assert.equal(expireRpcName({ type: 'confirm', paymentId: 'pay_1' }), 'confirm_order_payment');
});

test('expireRpcName maps fail to fail_order_payment', () => {
  assert.equal(expireRpcName({ type: 'fail', paymentId: 'pay_1' }), 'fail_order_payment');
});

test('expireRpcName maps skip to null', () => {
  assert.equal(expireRpcName({ type: 'skip', reason: 'authorized_hold' }), null);
});

// verifyHttpResponse

test('verify already_paid returns 200', () => {
  const res = verifyHttpResponse({
    action: { type: 'already_paid' },
    orderId: 'o1',
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.alreadyPaid, true);
});

test('verify refunded returns 409', () => {
  const res = verifyHttpResponse({ action: { type: 'refunded' }, orderId: 'o1' });
  assert.equal(res.status, 409);
});

test('verify hold returns 409', () => {
  const res = verifyHttpResponse({ action: { type: 'hold' }, orderId: 'o1' });
  assert.equal(res.status, 409);
});

test('verify reconcile_required with invalid signature returns 400', () => {
  const res = verifyHttpResponse({
    action: { type: 'reconcile_required', reason: 'invalid_signature' },
    orderId: 'o1',
  });
  assert.equal(res.status, 400);
});

test('verify reconcile_required (other) returns 409', () => {
  const res = verifyHttpResponse({
    action: { type: 'reconcile_required', reason: 'gateway_unavailable' },
    orderId: 'o1',
  });
  assert.equal(res.status, 409);
});

test('verify fail with rpc failed returns 402', () => {
  const res = verifyHttpResponse({
    action: { type: 'fail', paymentId: 'pay_1', signatureValid: true },
    orderId: 'o1',
    rpcStatus: 'failed',
  });
  assert.equal(res.status, 402);
});

test('verify fail with rpc already_paid returns 200', () => {
  const res = verifyHttpResponse({
    action: { type: 'fail', paymentId: 'pay_1', signatureValid: true },
    orderId: 'o1',
    rpcStatus: 'already_paid',
  });
  assert.equal(res.status, 200);
});

test('verify fail with rpc refunded_no_change returns 409', () => {
  const res = verifyHttpResponse({
    action: { type: 'fail', paymentId: 'pay_1', signatureValid: true },
    orderId: 'o1',
    rpcStatus: 'refunded_no_change',
  });
  assert.equal(res.status, 409);
});

test('verify fail with unknown rpc status returns 409', () => {
  const res = verifyHttpResponse({
    action: { type: 'fail', paymentId: 'pay_1', signatureValid: true },
    orderId: 'o1',
    rpcStatus: 'reconciliation_required',
  });
  assert.equal(res.status, 409);
});

test('verify confirm with rpc confirmed returns 200 and orderNumber', () => {
  const res = verifyHttpResponse({
    action: { type: 'confirm', paymentId: 'pay_1' },
    orderId: 'o1',
    orderNumber: 'ORD-1',
    rpcStatus: 'confirmed',
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.orderId, 'o1');
  assert.equal(res.body.orderNumber, 'ORD-1');
});

test('verify confirm with rpc already_paid returns 200', () => {
  const res = verifyHttpResponse({
    action: { type: 'confirm', paymentId: 'pay_1' },
    orderId: 'o1',
    rpcStatus: 'already_paid',
  });
  assert.equal(res.status, 200);
});

test('verify confirm with rpc refunded_no_change returns 409', () => {
  const res = verifyHttpResponse({
    action: { type: 'confirm', paymentId: 'pay_1' },
    orderId: 'o1',
    rpcStatus: 'refunded_no_change',
  });
  assert.equal(res.status, 409);
});

test('verify confirm with rpc reconciliation_required returns 409', () => {
  const res = verifyHttpResponse({
    action: { type: 'confirm', paymentId: 'pay_1' },
    orderId: 'o1',
    rpcStatus: 'reconciliation_required',
  });
  assert.equal(res.status, 409);
});

test('verify confirm with unknown rpc status returns 500', () => {
  const res = verifyHttpResponse({
    action: { type: 'confirm', paymentId: 'pay_1' },
    orderId: 'o1',
    rpcStatus: 'unexpected',
  });
  assert.equal(res.status, 500);
});

test('verify confirm with rpc confirmed_cart_not_cleared returns 200 with cartCleanupRequired', () => {
  const res = verifyHttpResponse({
    action: { type: 'confirm', paymentId: 'pay_1' },
    orderId: 'o1',
    orderNumber: 'ORD-1',
    rpcStatus: 'confirmed_cart_not_cleared',
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.orderId, 'o1');
  assert.equal(res.body.orderNumber, 'ORD-1');
  assert.equal(res.body.cartCleanupRequired, true);
});