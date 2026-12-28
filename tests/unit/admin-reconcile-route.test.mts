import { test } from 'node:test';
import assert from 'node:assert/strict';

import { handleReconcileCore } from '../../src/lib/payments/admin-reconcile-core.ts';
import { RECOVERY_ORDER_ID, RECOVERY_RAZORPAY_ORDER_ID, RECOVERY_RAZORPAY_PAYMENT_ID, RECOVERY_EXPECTED_AMOUNT_PAISE } from '../../src/lib/payments/admin-reconcile.ts';
import type { GatewayPayment } from '../../src/lib/payments/razorpay-reconcile.ts';

const validOrder = {
  id: RECOVERY_ORDER_ID,
  status: 'pending',
  payment_status: 'pending',
  total: 849,
  razorpay_order_id: RECOVERY_RAZORPAY_ORDER_ID,
  razorpay_payment_id: null,
};

const validPayment: GatewayPayment = {
  id: RECOVERY_RAZORPAY_PAYMENT_ID,
  order_id: RECOVERY_RAZORPAY_ORDER_ID,
  status: 'captured',
  amount: RECOVERY_EXPECTED_AMOUNT_PAISE,
  currency: 'INR',
};

function makeDeps(overrides: Record<string, unknown> = {}) {
  const session = { accessToken: 'test-access-token', userId: 'admin-user', expiresAt: Math.floor(Date.now() / 1000) + 3600, issuedAt: Math.floor(Date.now() / 1000) };
  return {
    isSameOrigin: true,
    adminSessionCookieValue: 'valid-cookie',
    verifyAdminSession: () => session,
    verifyAccessToken: async () => ({ profile: { role: 'admin' } }),
    resolveConfig: () => ({ ok: true as const, keyId: 'rzp_live_test', keySecret: 'secret' }),
    fetchOrder: async () => ({ data: validOrder, error: null }),
    fetchPayment: async () => validPayment,
    rpc: async (name: string) => {
      if (name === 'confirm_order_payment') return { data: { status: 'confirmed' }, error: null };
      return { data: null, error: null };
    },
    env: {},
    ...overrides,
  };
}

console.log('=== admin reconcile route-level tests ===');

// CSRF
test('CSRF: cross-origin request returns 403', async () => {
  const res = await handleReconcileCore(makeDeps({ isSameOrigin: false }));
  assert.equal(res.status, 403);
  assert.equal(res.body.error, 'Forbidden');
});

test('CSRF: same-origin request passes CSRF check', async () => {
  const res = await handleReconcileCore(makeDeps({ isSameOrigin: true }));
  assert.notEqual(res.status, 403);
});

// Admin session
test('missing admin session cookie returns 401', async () => {
  const res = await handleReconcileCore(makeDeps({ adminSessionCookieValue: undefined }));
  assert.equal(res.status, 401);
  assert.equal(res.body.error, 'Admin session required');
});

test('invalid admin session cookie returns 401', async () => {
  const res = await handleReconcileCore(makeDeps({ verifyAdminSession: () => null }));
  assert.equal(res.status, 401);
  assert.equal(res.body.error, 'Invalid admin session');
});

test('non-admin role returns 403', async () => {
  const res = await handleReconcileCore(makeDeps({ verifyAccessToken: async () => ({ profile: { role: 'customer' } }) }));
  assert.equal(res.status, 403);
  assert.equal(res.body.error, 'Admin access required');
});

test('null access token verification returns 403', async () => {
  const res = await handleReconcileCore(makeDeps({ verifyAccessToken: async () => null }));
  assert.equal(res.status, 403);
  assert.equal(res.body.error, 'Admin access required');
});

// Razorpay config
test('Razorpay config failure returns 503', async () => {
  const res = await handleReconcileCore(makeDeps({ resolveConfig: () => ({ ok: false, reason: 'missing' }) }));
  assert.equal(res.status, 503);
});

// Order not found
test('order not found returns 404', async () => {
  const res = await handleReconcileCore(makeDeps({ fetchOrder: async () => ({ data: null, error: { message: 'not found' } }) }));
  assert.equal(res.status, 404);
  assert.equal(res.body.error, 'Order not found');
});

// Already paid (idempotent)
test('already-paid order returns 200 alreadyPaid', async () => {
  const res = await handleReconcileCore(makeDeps({ fetchOrder: async () => ({ data: { ...validOrder, payment_status: 'paid' }, error: null }) }));
  assert.equal(res.status, 200);
  assert.equal(res.body.alreadyPaid, true);
});

// Refunded
test('refunded order returns 409', async () => {
  const res = await handleReconcileCore(makeDeps({ fetchOrder: async () => ({ data: { ...validOrder, payment_status: 'refunded' }, error: null }) }));
  assert.equal(res.status, 409);
  assert.equal(res.body.error, 'Order has been refunded');
});

// Razorpay lookup failure
test('Razorpay payment fetch failure returns 502', async () => {
  const res = await handleReconcileCore(makeDeps({ fetchPayment: async () => { throw new Error('network'); } }));
  assert.equal(res.status, 502);
  assert.equal(res.body.error, 'Failed to fetch payment from Razorpay');
});

// Payment mismatch
test('payment ID mismatch returns 409', async () => {
  const res = await handleReconcileCore(makeDeps({ fetchPayment: async () => ({ ...validPayment, id: 'pay_wrong' }) }));
  assert.equal(res.status, 409);
  assert.equal(res.body.error, 'payment_id_mismatch');
});

test('non-captured payment returns 409', async () => {
  const res = await handleReconcileCore(makeDeps({ fetchPayment: async () => ({ ...validPayment, status: 'authorized' }) }));
  assert.equal(res.status, 409);
  assert.equal(res.body.error, 'payment_not_captured');
});

test('payment amount mismatch returns 409', async () => {
  const res = await handleReconcileCore(makeDeps({ fetchPayment: async () => ({ ...validPayment, amount: 99900 }) }));
  assert.equal(res.status, 409);
  assert.equal(res.body.error, 'payment_amount_mismatch');
});

// RPC error
test('RPC error returns 500', async () => {
  const res = await handleReconcileCore(makeDeps({ rpc: async () => ({ data: null, error: { code: '42P01', message: 'rpc failed' } }) }));
  assert.equal(res.status, 500);
  assert.equal(res.body.error, 'Failed to confirm order');
});

// Unexpected RPC status
test('unexpected RPC status returns 500', async () => {
  const res = await handleReconcileCore(makeDeps({ rpc: async () => ({ data: { status: 'unknown_status' }, error: null }) }));
  assert.equal(res.status, 500);
  assert.equal(res.body.error, 'Unexpected reconciliation result');
});

// Reconciliation required RPC status
test('reconciliation_required RPC returns 409', async () => {
  const res = await handleReconcileCore(makeDeps({ rpc: async () => ({ data: { status: 'reconciliation_required' }, error: null }) }));
  assert.equal(res.status, 409);
  assert.equal(res.body.error, 'Reconciliation required');
});

// Refunded no change RPC status
test('refunded_no_change RPC returns 409', async () => {
  const res = await handleReconcileCore(makeDeps({ rpc: async () => ({ data: { status: 'refunded_no_change' }, error: null }) }));
  assert.equal(res.status, 409);
  assert.equal(res.body.error, 'Reconciliation required');
});

// Successful reconciliation
test('successful reconciliation returns 200 with rpcStatus confirmed', async () => {
  const res = await handleReconcileCore(makeDeps());
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.rpcStatus, 'confirmed');
});

// Already paid via RPC
test('already_paid RPC returns 200 alreadyPaid', async () => {
  const res = await handleReconcileCore(makeDeps({ rpc: async (name: string) => {
    if (name === 'confirm_order_payment') return { data: { status: 'already_paid' }, error: null };
    return { data: null, error: null };
  } }));
  assert.equal(res.status, 200);
  assert.equal(res.body.alreadyPaid, true);
});

// confirmed_cart_not_cleared triggers cleanup
test('confirmed_cart_not_cleared triggers cart cleanup and returns 200', async () => {
  let cleanupCalled = false;
  const res = await handleReconcileCore(makeDeps({
    rpc: async (name: string) => {
      if (name === 'confirm_order_payment') return { data: { status: 'confirmed_cart_not_cleared' }, error: null };
      if (name === 'cleanup_cart_for_paid_order') { cleanupCalled = true; return { data: null, error: null }; }
      return { data: null, error: null };
    },
  }));
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(cleanupCalled, true);
});

console.log('=== admin reconcile route-level tests complete ===');
