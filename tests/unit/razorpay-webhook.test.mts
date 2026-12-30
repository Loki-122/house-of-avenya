import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeRazorpayWebhookSignature,
  verifyRazorpayWebhookSignature,
} from '../../src/lib/payments/payment-security.ts';
import { handleWebhookCore } from '../../src/lib/payments/razorpay-webhook-core.ts';

const WEBHOOK_SECRET = 'whsec_test';
const KEY_SECRET = 'key_secret_test';
const RAZORPAY_ORDER_ID = 'order_test_123';
const PAYMENT_ID = 'pay_test_456';
const ORDER_ID = 'website-order-uuid';
const EVENT_ID = 'evt_test_789';
const REFUND_ID = 'rfund_test_123';

function makeRequest(rawBody: string, signature?: string, eventId?: string | null): Request {
  const headers: Record<string, string> = {};
  if (signature !== undefined) {
    headers['x-razorpay-signature'] = signature;
  }
  if (eventId === undefined) {
    headers['x-razorpay-event-id'] = EVENT_ID;
  } else if (eventId !== null) {
    headers['x-razorpay-event-id'] = eventId;
  }
  return new Request('https://example.com/api/payments/razorpay/webhook', {
    method: 'POST',
    body: rawBody,
    headers,
  });
}

type MockClient = {
  from: (table: string) => unknown;
  rpc: (name: string, params: unknown) => { data: unknown; error: unknown };
};

type CapturedCall = {
  op: string;
  table?: string;
  column?: string;
  value?: unknown;
  name?: string;
  params?: unknown;
  row?: unknown;
};

function buildMockSupabase(scenario: {
  insertResult?: { data: unknown[] | null; error: unknown };
  selectResult?: { data: unknown; error: unknown };
  orderResult?: { data: unknown; error: unknown };
  itemsResult?: { data: unknown[] | null; error: unknown };
  confirmResult?: { data: unknown; error: unknown };
  failResult?: { data: unknown; error: unknown };
  cleanupResult?: { data: unknown; error: unknown };
  updateResult?: { error: unknown };
  rpcThrows?: boolean;
  insertThrows?: boolean;
}): { client: MockClient; calls: CapturedCall[] } {
  const calls: CapturedCall[] = [];

  const client: MockClient = {
    from: (table: string) => {
      return {
        insert: (row: unknown) => {
          calls.push({ op: 'insert', table, row });
          if (scenario.insertThrows) {
            throw new Error('insert boom');
          }
          return {
            onConflict: (column: string) => {
              calls.push({ op: 'onConflict', table, column });
              return {
                select: (columns: string) => {
                  calls.push({ op: 'select', table, column: columns });
                  return scenario.insertResult ?? {
                    data: [
                      {
                        id: 'claimed',
                        status: 'processing',
                        lease_expires_at: null,
                        attempt_count: 1,
                        max_attempts: 3,
                      },
                    ],
                    error: null,
                  };
                },
              };
            },
          };
        },
        upsert: (row: unknown, options?: unknown) => {
          calls.push({ op: 'upsert', table, row, options });
          if (scenario.insertThrows) {
            throw new Error('insert boom');
          }
          return {
            select: (columns: string) => {
              calls.push({ op: 'select', table, column: columns });
              return scenario.insertResult ?? {
                data: [
                  {
                    id: 'claimed',
                    status: 'processing',
                    lease_expires_at: null,
                    attempt_count: 1,
                    max_attempts: 3,
                  },
                ],
                error: null,
              };
            },
          };
        },
        select: (columns?: string) => {
          calls.push({ op: 'select', table, column: columns });
          return {
            eq: (col: string, val: unknown) => {
              calls.push({ op: 'eq', table, column: col, value: val });
              const result =
                table === 'orders'
                  ? scenario.orderResult
                  : scenario.itemsResult ?? scenario.selectResult;
              return {
                data: result?.data ?? null,
                error: result?.error ?? null,
                single: () => {
                  calls.push({ op: 'single', table });
                  return result ?? { data: null, error: null };
                },
              };
            },
          };
        },
        update: (row: unknown) => {
          calls.push({ op: 'update', table, row });
          return {
            eq: (col: string, val: unknown) => {
              calls.push({ op: 'eq', table, column: col, value: val });
              return scenario.updateResult ?? { error: null };
            },
          };
        },
      };
    },
    rpc: (name: string, params: unknown) => {
      calls.push({ op: 'rpc', name, params });
      if (scenario.rpcThrows) {
        return { data: null, error: { code: '40P01', message: 'deadlock' } };
      }
      if (name === 'confirm_order_payment') {
        return scenario.confirmResult ?? { data: { status: 'confirmed' }, error: null };
      }
      if (name === 'fail_order_payment') {
        return scenario.failResult ?? { data: { status: 'failed' }, error: null };
      }
      if (name === 'cleanup_cart_for_paid_order') {
        return scenario.cleanupResult ?? { data: null, error: null };
      }
      return { data: null, error: null };
    },
  };

  return { client, calls };
}

function buildDeps(mockClient: MockClient) {
  return {
    supabaseService: mockClient,
    webhookSecret: WEBHOOK_SECRET,
    keySecret: KEY_SECRET,
  };
}

// ---------------------------------------------------------------------------
// Signature verification (pure functions)
// ---------------------------------------------------------------------------

test('computeRazorpayWebhookSignature produces a deterministic SHA-256 hex digest', () => {
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, '{"id":"evt_1"}');
  assert.equal(typeof sig, 'string');
  assert.equal(sig.length, 64);
  assert.equal(
    computeRazorpayWebhookSignature(WEBHOOK_SECRET, '{"id":"evt_1"}'),
    sig,
  );
});

test('verifyRazorpayWebhookSignature accepts a valid signature', () => {
  const body = '{"id":"evt_1","event":"payment.captured"}';
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  assert.equal(verifyRazorpayWebhookSignature(WEBHOOK_SECRET, body, sig), true);
});

test('verifyRazorpayWebhookSignature rejects an invalid signature', () => {
  assert.equal(
    verifyRazorpayWebhookSignature(WEBHOOK_SECRET, 'body', 'badsignature'),
    false,
  );
});

test('verifyRazorpayWebhookSignature rejects an empty signature', () => {
  assert.equal(verifyRazorpayWebhookSignature(WEBHOOK_SECRET, 'body', ''), false);
});

test('verifyRazorpayWebhookSignature rejects a missing secret', () => {
  assert.equal(verifyRazorpayWebhookSignature('', 'body', 'sig'), false);
});

test('verifyRazorpayWebhookSignature is body-scoped', () => {
  const good = computeRazorpayWebhookSignature(WEBHOOK_SECRET, 'body-a');
  assert.equal(verifyRazorpayWebhookSignature(WEBHOOK_SECRET, 'body-b', good), false);
});

// ---------------------------------------------------------------------------
// Route-level tests with mocked Supabase
// ---------------------------------------------------------------------------

test('missing signature header returns 400', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: { payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } } },
  });
  const { client } = buildMockSupabase({});
  const res = await handleWebhookCore(makeRequest(body), buildDeps(client));
  assert.equal(res.status, 400);
  assert.equal(res.body.error, 'Missing signature');
});

test('invalid signature returns 401', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: { payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } } },
  });
  const { client } = buildMockSupabase({});
  const res = await handleWebhookCore(
    makeRequest(body, 'invalidsig'),
    buildDeps(client),
  );
  assert.equal(res.status, 401);
  assert.equal(res.body.error, 'Invalid signature');
});

test('valid payment.captured confirms the order and returns 200', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const { client, calls } = buildMockSupabase({
    insertResult: { data: [{ id: 'claimed', status: 'processing' }], error: null },
    orderResult: {
      data: {
        id: ORDER_ID,
        user_id: 'user-1',
        razorpay_order_id: RAZORPAY_ORDER_ID,
        payment_status: 'pending',
        status: 'pending',
        total: 2500,
        order_number: 'AVN-001',
      },
      error: null,
    },
    confirmResult: { data: { status: 'confirmed' }, error: null },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const res = await handleWebhookCore(makeRequest(body, sig), buildDeps(client));
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'processed');
  assert.equal(res.body.result, 'confirm');

  const insertCall = calls.find((c) => c.op === 'upsert' && c.table === 'razorpay_webhook_events');
  assert.ok(insertCall, 'expected insert on razorpay_webhook_events');
  assert.equal((insertCall.row as { event_id: string }).event_id, EVENT_ID);

  const rpcCall = calls.find((c) => c.op === 'rpc' && c.name === 'confirm_order_payment');
  assert.ok(rpcCall, 'expected confirm_order_payment RPC');
  assert.equal((rpcCall.params as { p_order_id: string }).p_order_id, ORDER_ID);
  assert.equal((rpcCall.params as { p_payment_id: string }).p_payment_id, PAYMENT_ID);
});

test('valid order.paid confirms the order and returns 200', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'order.paid',
    payload: {
      order: { entity: { id: RAZORPAY_ORDER_ID, status: 'paid', amount: 2500, currency: 'INR' } },
    },
  });
  const { client, calls } = buildMockSupabase({
    insertResult: { data: [{ id: 'claimed', status: 'processing' }], error: null },
    orderResult: {
      data: {
        id: ORDER_ID,
        user_id: 'user-1',
        razorpay_order_id: RAZORPAY_ORDER_ID,
        razorpay_payment_id: PAYMENT_ID,
        payment_status: 'pending',
        status: 'pending',
        total: 2500,
        order_number: 'AVN-001',
      },
      error: null,
    },
    confirmResult: { data: { status: 'confirmed' }, error: null },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const res = await handleWebhookCore(makeRequest(body, sig), buildDeps(client));
  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'confirm');

  const rpcCall = calls.find((c) => c.op === 'rpc' && c.name === 'confirm_order_payment');
  assert.ok(rpcCall, 'expected confirm_order_payment RPC for order.paid');
  assert.equal((rpcCall.params as { p_order_id: string }).p_order_id, ORDER_ID);
  assert.equal((rpcCall.params as { p_payment_id: string }).p_payment_id, PAYMENT_ID);
});

test('order.paid and payment.captured for same payment do not confirm twice', async () => {
  // First event: payment.captured confirms
  const body1 = JSON.stringify({
    id: 'evt_captured',
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const { client: client1, calls: calls1 } = buildMockSupabase({
    insertResult: { data: [{ id: 'claimed', status: 'processing' }], error: null },
    orderResult: {
      data: {
        id: ORDER_ID,
        user_id: 'user-1',
        razorpay_order_id: RAZORPAY_ORDER_ID,
        payment_status: 'pending',
        status: 'pending',
        total: 2500,
        order_number: 'AVN-001',
      },
      error: null,
    },
    confirmResult: { data: { status: 'confirmed' }, error: null },
  });
  const sig1 = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body1);
  const res1 = await handleWebhookCore(makeRequest(body1, sig1), buildDeps(client1));
  assert.equal(res1.status, 200);
  assert.equal(res1.body.result, 'confirm');
  assert.equal(calls1.filter((c) => c.op === 'rpc').length, 1);

  // Second event: order.paid for same order — order is now 'paid', skipped
  const body2 = JSON.stringify({
    id: 'evt_order_paid',
    event: 'order.paid',
    payload: {
      order: { entity: { id: RAZORPAY_ORDER_ID, status: 'paid', amount: 2500, currency: 'INR' } },
    },
  });
  const { client: client2, calls: calls2 } = buildMockSupabase({
    insertResult: { data: [{ id: 'claimed2', status: 'processing' }], error: null },
    orderResult: {
      data: {
        id: ORDER_ID,
        user_id: 'user-1',
        razorpay_order_id: RAZORPAY_ORDER_ID,
        payment_status: 'paid',
        status: 'confirmed',
        total: 2500,
        order_number: 'AVN-001',
      },
      error: null,
    },
  });
  const sig2 = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body2);
  const res2 = await handleWebhookCore(makeRequest(body2, sig2), buildDeps(client2));
  assert.equal(res2.status, 200);
  assert.equal(res2.body.result, 'skip');
  // No confirm RPC should be called because order is already paid
  const confirmCalls2 = calls2.filter((c) => c.op === 'rpc' && c.name === 'confirm_order_payment');
  assert.equal(confirmCalls2.length, 0);
  // Cleanup RPC is invoked for already-paid confirm-type events (idempotent)
  const cleanupCalls2 = calls2.filter((c) => c.op === 'rpc' && c.name === 'cleanup_cart_for_paid_order');
  assert.equal(cleanupCalls2.length, 1);
});

test('valid payment.failed fails the order and returns 200', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.failed',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const { client, calls } = buildMockSupabase({
    insertResult: { data: [{ id: 'claimed', status: 'processing' }], error: null },
    orderResult: {
      data: {
        id: ORDER_ID,
        user_id: 'user-1',
        razorpay_order_id: RAZORPAY_ORDER_ID,
        payment_status: 'pending',
        status: 'pending',
        total: 2500,
        order_number: 'AVN-001',
      },
      error: null,
    },
    failResult: { data: { status: 'failed' }, error: null },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const res = await handleWebhookCore(makeRequest(body, sig), buildDeps(client));
  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'fail');

  const rpcCall = calls.find((c) => c.op === 'rpc' && c.name === 'fail_order_payment');
  assert.ok(rpcCall, 'expected fail_order_payment RPC');
  assert.equal((rpcCall.params as { p_gateway_status: string }).p_gateway_status, 'failed');
  assert.equal((rpcCall.params as { p_signature_valid: boolean }).p_signature_valid, true);
});

test('duplicate completed event returns 200 without reprocessing', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const { client, calls } = buildMockSupabase({
    insertResult: { data: [], error: null },
    selectResult: { data: { status: 'completed' }, error: null },
  });
  const res = await handleWebhookCore(makeRequest(body, sig), buildDeps(client));
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'duplicate');
  assert.equal(res.body.claim, 'duplicate_completed');

  const rpcCall = calls.find((c) => c.op === 'rpc');
  assert.equal(rpcCall, undefined);
});

test('active processing lease skips concurrent duplicate', async () => {
  // Lease not yet expired (future timestamp)
  const futureLease = new Date(Date.now() + 60000).toISOString(); // 1 minute from now
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const { client, calls } = buildMockSupabase({
    insertResult: { data: [], error: null },
    selectResult: {
      data: {
        status: 'processing',
        lease_expires_at: futureLease,
        attempt_count: 1,
        max_attempts: 3,
      },
      error: null,
    },
  });
  const res = await handleWebhookCore(makeRequest(body, sig), buildDeps(client));
  assert.equal(res.status, 200);
  assert.equal(res.body.claim, 'duplicate_processing');

  const rpcCall = calls.find((c) => c.op === 'rpc');
  assert.equal(rpcCall, undefined);
});

test('expired processing lease is reclaimed for retry', async () => {
  // Lease already expired (past timestamp)
  const pastLease = new Date(Date.now() - 60000).toISOString(); // 1 minute ago
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.failed',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const { client, calls } = buildMockSupabase({
    insertResult: { data: [], error: null },
    selectResult: {
      data: {
        status: 'processing',
        lease_expires_at: pastLease,
        attempt_count: 1,
        max_attempts: 3,
      },
      error: null,
    },
    orderResult: {
      data: {
        id: ORDER_ID,
        user_id: 'user-1',
        razorpay_order_id: RAZORPAY_ORDER_ID,
        payment_status: 'pending',
        status: 'pending',
        total: 2500,
        order_number: 'AVN-001',
      },
      error: null,
    },
    failResult: { data: { status: 'failed' }, error: null },
  });
  const res = await handleWebhookCore(makeRequest(body, sig), buildDeps(client));
  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'fail');

  // The expired-lease event was reclaimed (update with new lease + incremented attempt)
  const updateCall = calls.find((c) => c.op === 'update' && c.table === 'razorpay_webhook_events');
  assert.ok(updateCall, 'expected update to reclaim expired lease');
  const row = updateCall.row as { attempt_count?: number; status?: string };
  assert.equal(row.status, 'processing');
  assert.equal(row.attempt_count, 2); // incremented from 1 to 2
});

test('failed event with exhausted max_attempts is skipped permanently', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.failed',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const { client, calls } = buildMockSupabase({
    insertResult: { data: [], error: null },
    selectResult: {
      data: {
        status: 'failed',
        lease_expires_at: null,
        attempt_count: 3,
        max_attempts: 3,
      },
      error: null,
    },
  });
  const res = await handleWebhookCore(makeRequest(body, sig), buildDeps(client));
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'skipped');
  assert.equal(res.body.reason, 'max_attempts_exceeded');
  assert.equal(calls.find((c) => c.op === 'rpc'), undefined);
});

test('refund.created does not mark order refunded and returns 200', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'refund.created',
    payload: {
      refund: { entity: { id: REFUND_ID, order_id: RAZORPAY_ORDER_ID, amount: 1000, currency: 'INR', status: 'created' } },
    },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const { client, calls } = buildMockSupabase({
    insertResult: { data: [{ id: 'claimed', status: 'processing' }], error: null },
  });
  const res = await handleWebhookCore(makeRequest(body, sig), buildDeps(client));
  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'skip');
  assert.equal(calls.find((c) => c.op === 'rpc'), undefined);
});

test('refund.failed does not mark order refunded and returns 200', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'refund.failed',
    payload: {
      refund: { entity: { id: REFUND_ID, order_id: RAZORPAY_ORDER_ID, amount: 1000, currency: 'INR', status: 'failed' } },
    },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const { client, calls } = buildMockSupabase({
    insertResult: { data: [{ id: 'claimed', status: 'processing' }], error: null },
  });
  const res = await handleWebhookCore(makeRequest(body, sig), buildDeps(client));
  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'skip');
  assert.equal(calls.find((c) => c.op === 'rpc'), undefined);
});

test('refund.processed does not mark order refunded (partial vs full indistinguishability)', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'refund.processed',
    payload: {
      refund: { entity: { id: REFUND_ID, order_id: RAZORPAY_ORDER_ID, amount: 1000, currency: 'INR', status: 'processed' } },
    },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const { client, calls } = buildMockSupabase({
    insertResult: { data: [{ id: 'claimed', status: 'processing' }], error: null },
    orderResult: {
      data: {
        id: ORDER_ID,
        user_id: 'user-1',
        razorpay_order_id: RAZORPAY_ORDER_ID,
        payment_status: 'paid',
        status: 'confirmed',
        total: 2500,
        order_number: 'AVN-001',
      },
      error: null,
    },
  });
  const res = await handleWebhookCore(makeRequest(body, sig), buildDeps(client));
  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'skip');
  assert.equal(calls.find((c) => c.op === 'rpc'), undefined);
});

test('refund.processed with full refund amount still skips (no partial/full distinction)', async () => {
  // Refund amount equals order total — still cannot confirm it is a full refund
  // without a refunds table; must skip for manual review.
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'refund.processed',
    payload: {
      refund: { entity: { id: REFUND_ID, order_id: RAZORPAY_ORDER_ID, amount: 2500, currency: 'INR', status: 'processed' } },
    },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const { client, calls } = buildMockSupabase({
    insertResult: { data: [{ id: 'claimed', status: 'processing' }], error: null },
    orderResult: {
      data: {
        id: ORDER_ID,
        user_id: 'user-1',
        razorpay_order_id: RAZORPAY_ORDER_ID,
        payment_status: 'paid',
        status: 'confirmed',
        total: 2500,
        order_number: 'AVN-001',
      },
      error: null,
    },
  });
  const res = await handleWebhookCore(makeRequest(body, sig), buildDeps(client));
  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'skip');
  assert.equal(calls.find((c) => c.op === 'rpc'), undefined);
});

test('unknown event type returns 200 and skips', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'some.unknown.event',
    payload: {},
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const { client, calls } = buildMockSupabase({
    insertResult: { data: [{ id: 'claimed', status: 'processing' }], error: null },
  });
  const res = await handleWebhookCore(makeRequest(body, sig), buildDeps(client));
  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'skip');
  assert.equal(calls.find((c) => c.op === 'rpc'), undefined);
});

test('payment.authorized is held (no state change) and returns 200', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.authorized',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const { client, calls } = buildMockSupabase({
    insertResult: { data: [{ id: 'claimed', status: 'processing' }], error: null },
  });
  const res = await handleWebhookCore(makeRequest(body, sig), buildDeps(client));
  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'skip');
  assert.equal(calls.find((c) => c.op === 'rpc'), undefined);
});

test('already paid order is not regressed and returns 200', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const { client, calls } = buildMockSupabase({
    insertResult: { data: [{ id: 'claimed', status: 'processing' }], error: null },
    orderResult: {
      data: {
        id: ORDER_ID,
        user_id: 'user-1',
        razorpay_order_id: RAZORPAY_ORDER_ID,
        payment_status: 'paid',
        status: 'confirmed',
        total: 2500,
        order_number: 'AVN-001',
      },
      error: null,
    },
  });
  const res = await handleWebhookCore(makeRequest(body, sig), buildDeps(client));
  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'skip');
  const cleanupCalls = calls.filter((c) => c.op === 'rpc' && c.name === 'cleanup_cart_for_paid_order');
  assert.equal(cleanupCalls.length, 1);
  assert.equal((cleanupCalls[0].params as { p_order_id: string }).p_order_id, ORDER_ID);

  const confirmCalls = calls.filter((c) => c.op === 'rpc' && c.name === 'confirm_order_payment');
  assert.equal(confirmCalls.length, 0);
});

test('database RPC error returns 500 and marks event failed', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const { client, calls } = buildMockSupabase({
    insertResult: { data: [{ id: 'claimed', status: 'processing' }], error: null },
    orderResult: {
      data: {
        id: ORDER_ID,
        user_id: 'user-1',
        razorpay_order_id: RAZORPAY_ORDER_ID,
        payment_status: 'pending',
        status: 'pending',
        total: 2500,
        order_number: 'AVN-001',
      },
      error: null,
    },
    confirmResult: { data: null, error: { code: '40P01', message: 'deadlock' } },
    rpcThrows: true,
  });
  const res = await handleWebhookCore(makeRequest(body, sig), buildDeps(client));
  assert.equal(res.status, 500);

  const failedUpdate = calls.find(
    (c) => c.op === 'update' && c.table === 'razorpay_webhook_events',
  );
  assert.ok(failedUpdate, 'expected update marking event failed');
  const row = failedUpdate.row as { status: string };
  assert.equal(row.status, 'failed');
});

test('invalid JSON body returns 400', async () => {
  const { client } = buildMockSupabase({});
  const res = await handleWebhookCore(
    makeRequest('invalid-json', computeRazorpayWebhookSignature(WEBHOOK_SECRET, 'invalid-json')),
    buildDeps(client),
  );
  assert.equal(res.status, 400);
  assert.equal(res.body.error, 'Invalid request body');
});

test('missing event id returns 400', async () => {
  const body = JSON.stringify({ event: 'payment.captured' });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const { client } = buildMockSupabase({});
  const res = await handleWebhookCore(makeRequest(body, sig, null), buildDeps(client));
  assert.equal(res.status, 400);
  assert.equal(res.body.error, 'Missing event id');
});

test('crash/retry scenario: processing event with expired lease is reclaimed and succeeds', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);

  // Simulate a previous worker that crashed: event in 'processing' with expired lease
  const { client: client1, calls: calls1 } = buildMockSupabase({
    insertResult: { data: [], error: null },
    selectResult: {
      data: {
        status: 'processing',
        lease_expires_at: new Date(Date.now() - 300000).toISOString(), // 5 min ago
        attempt_count: 1,
        max_attempts: 3,
      },
      error: null,
    },
    orderResult: {
      data: {
        id: ORDER_ID,
        user_id: 'user-1',
        razorpay_order_id: RAZORPAY_ORDER_ID,
        payment_status: 'pending',
        status: 'pending',
        total: 2500,
        order_number: 'AVN-001',
      },
      error: null,
    },
    confirmResult: { data: { status: 'confirmed' }, error: null },
  });
  const res1 = await handleWebhookCore(makeRequest(body, sig), buildDeps(client1));
  assert.equal(res1.status, 200);
  assert.equal(res1.body.result, 'confirm');

  // Verify attempt count was incremented during reclaim
  const updateCalls = calls1.filter((c) => c.op === 'update' && c.table === 'razorpay_webhook_events');
  const reclaimCall = updateCalls.find((c) => {
    const row = c.row as { attempt_count?: number };
    return row.attempt_count === 2;
  });
  assert.ok(reclaimCall, 'expected attempt_count incremented to 2 during reclaim');
});

test('confirm_cart_not_cleared is treated as successful (no retry, no second order)', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const { client, calls } = buildMockSupabase({
    insertResult: { data: [{ id: 'claimed', status: 'processing' }], error: null },
    orderResult: {
      data: {
        id: ORDER_ID,
        user_id: 'user-1',
        razorpay_order_id: RAZORPAY_ORDER_ID,
        payment_status: 'pending',
        status: 'pending',
        total: 2500,
        order_number: 'AVN-001',
      },
      error: null,
    },
    confirmResult: {
      data: { status: 'confirmed_cart_not_cleared', reason: 'missing_or_invalid_cart_snapshots' },
      error: null,
    },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const res = await handleWebhookCore(makeRequest(body, sig), buildDeps(client));

  // Treat as successful: result is 'confirm', not 'error'
  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'confirm');

  // Only one confirm RPC call — no retry, no second order creation
  const confirmCalls = calls.filter(
    (c) => c.op === 'rpc' && c.name === 'confirm_order_payment',
  );
  assert.equal(confirmCalls.length, 1);

  // No fail_order_payment RPC should be called
  const failCalls = calls.filter((c) => c.op === 'rpc' && c.name === 'fail_order_payment');
  assert.equal(failCalls.length, 0);
});

test('already_paid via webhook is idempotent and skipped without duplicate RPC', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'order.paid',
    payload: {
      order: { entity: { id: RAZORPAY_ORDER_ID, status: 'paid', amount: 2500, currency: 'INR' } },
    },
  });
  const { client, calls } = buildMockSupabase({
    insertResult: { data: [{ id: 'claimed', status: 'processing' }], error: null },
    orderResult: {
      data: {
        id: ORDER_ID,
        user_id: 'user-1',
        razorpay_order_id: RAZORPAY_ORDER_ID,
        razorpay_payment_id: PAYMENT_ID,
        payment_status: 'paid',
        status: 'confirmed',
        total: 2500,
        order_number: 'AVN-001',
      },
      error: null,
    },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const res = await handleWebhookCore(makeRequest(body, sig), buildDeps(client));

  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'skip');

  // Order already paid locally → no confirm RPC (idempotent)
  const confirmCalls = calls.filter(
    (c) => c.op === 'rpc' && c.name === 'confirm_order_payment',
  );
  assert.equal(confirmCalls.length, 0);

  // Cleanup RPC is invoked for already-paid confirm-type events
  const cleanupCalls = calls.filter(
    (c) => c.op === 'rpc' && c.name === 'cleanup_cart_for_paid_order',
  );
  assert.equal(cleanupCalls.length, 1);
  assert.equal(
    (cleanupCalls[0].params as { p_order_id: string }).p_order_id,
    ORDER_ID,
  );
});

test('confirmed status from webhook results in confirm with single RPC call', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const { client, calls } = buildMockSupabase({
    insertResult: { data: [{ id: 'claimed', status: 'processing' }], error: null },
    orderResult: {
      data: {
        id: ORDER_ID,
        user_id: 'user-1',
        razorpay_order_id: RAZORPAY_ORDER_ID,
        payment_status: 'pending',
        status: 'pending',
        total: 2500,
        order_number: 'AVN-001',
      },
      error: null,
    },
    confirmResult: { data: { status: 'confirmed' }, error: null },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const res = await handleWebhookCore(makeRequest(body, sig), buildDeps(client));

  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'confirm');

  const confirmCalls = calls.filter(
    (c) => c.op === 'rpc' && c.name === 'confirm_order_payment',
  );
  assert.equal(confirmCalls.length, 1);
});

test('duplicate event after completion returns duplicate_completed', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);

  // First delivery completes
  const { client: client1 } = buildMockSupabase({
    insertResult: { data: [{ id: 'claimed', status: 'processing' }], error: null },
    orderResult: {
      data: {
        id: ORDER_ID,
        user_id: 'user-1',
        razorpay_order_id: RAZORPAY_ORDER_ID,
        payment_status: 'pending',
        status: 'pending',
        total: 2500,
        order_number: 'AVN-001',
      },
      error: null,
    },
    confirmResult: { data: { status: 'confirmed' }, error: null },
  });
  const res1 = await handleWebhookCore(makeRequest(body, sig), buildDeps(client1));
  assert.equal(res1.status, 200);
  assert.equal(res1.body.result, 'confirm');

  // Second delivery sees completed status
  const { client: client2, calls: calls2 } = buildMockSupabase({
    insertResult: { data: [], error: null },
    selectResult: {
      data: { status: 'completed', attempt_count: 1, max_attempts: 3 },
      error: null,
    },
  });
  const res2 = await handleWebhookCore(makeRequest(body, sig), buildDeps(client2));
  assert.equal(res2.status, 200);
  assert.equal(res2.body.claim, 'duplicate_completed');
  assert.equal(calls2.find((c) => c.op === 'rpc'), undefined);
});


test('cleanup_cart_for_paid_order is called for already-paid confirm-type webhook events', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const { client, calls } = buildMockSupabase({
    insertResult: { data: [{ id: 'claimed', status: 'processing' }], error: null },
    orderResult: {
      data: {
        id: ORDER_ID,
        user_id: 'user-1',
        razorpay_order_id: RAZORPAY_ORDER_ID,
        payment_status: 'paid',
        status: 'confirmed',
        total: 2500,
        order_number: 'AVN-001',
      },
      error: null,
    },
  });
  const res = await handleWebhookCore(makeRequest(body, sig), buildDeps(client));

  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'skip');

  const cleanupCalls = calls.filter(
    (c) => c.op === 'rpc' && c.name === 'cleanup_cart_for_paid_order',
  );
  assert.equal(cleanupCalls.length, 1);
  assert.equal(
    (cleanupCalls[0].params as { p_order_id: string }).p_order_id,
    ORDER_ID,
  );

  const confirmCalls = calls.filter(
    (c) => c.op === 'rpc' && c.name === 'confirm_order_payment',
  );
  assert.equal(confirmCalls.length, 0);
});

test('cleanup failure after confirmed_cart_not_cleared marks event as failed for retry', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const { client, calls } = buildMockSupabase({
    insertResult: { data: [{ id: 'claimed', status: 'processing' }], error: null },
    orderResult: {
      data: {
        id: ORDER_ID,
        user_id: 'user-1',
        razorpay_order_id: RAZORPAY_ORDER_ID,
        payment_status: 'pending',
        status: 'pending',
        total: 2500,
        order_number: 'AVN-001',
      },
      error: null,
    },
    confirmResult: {
      data: { status: 'confirmed_cart_not_cleared', reason: 'missing_or_invalid_cart_snapshots' },
      error: null,
    },
    cleanupResult: { data: null, error: { code: '40P01', message: 'deadlock' } },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const res = await handleWebhookCore(makeRequest(body, sig), buildDeps(client));

  assert.equal(res.status, 500);
  assert.equal(res.body.error, 'Webhook processing failed');

  const failedUpdate = calls.find(
    (c) => c.op === 'update' && c.table === 'razorpay_webhook_events',
  );
  assert.ok(failedUpdate, 'expected update marking event failed');
  const row = failedUpdate.row as { status: string };
  assert.equal(row.status, 'failed');
});

test('payment.captured with rpc reconciliation_required is NOT reported as confirm', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const { client, calls } = buildMockSupabase({
    insertResult: { data: [{ id: 'claimed', status: 'processing' }], error: null },
    orderResult: {
      data: {
        id: ORDER_ID,
        user_id: 'user-1',
        razorpay_order_id: RAZORPAY_ORDER_ID,
        payment_status: 'pending',
        status: 'pending',
        total: 2500,
        order_number: 'AVN-001',
      },
      error: null,
    },
    confirmResult: { data: { status: 'reconciliation_required' }, error: null },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const res = await handleWebhookCore(makeRequest(body, sig), buildDeps(client));

  // Never reported as successful payment confirmation
  assert.equal(res.status, 200);
  assert.notEqual(res.body.result, 'confirm');
  assert.equal(res.body.result, 'skip');

  // Event marked completed (no retry) — reconciliation is manual, not retried
  const completedUpdate = calls.find(
    (c) => c.op === 'update' && c.table === 'razorpay_webhook_events',
  );
  assert.ok(completedUpdate, 'expected update marking event completed');
  assert.equal((completedUpdate.row as { status?: string }).status, 'completed');

  // Only one confirm RPC call — no retry, no second order
  const confirmCalls = calls.filter(
    (c) => c.op === 'rpc' && c.name === 'confirm_order_payment',
  );
  assert.equal(confirmCalls.length, 1);
});

test('payment.captured with rpc refunded_no_change is NOT reported as confirm', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const { client } = buildMockSupabase({
    insertResult: { data: [{ id: 'claimed', status: 'processing' }], error: null },
    orderResult: {
      data: {
        id: ORDER_ID,
        user_id: 'user-1',
        razorpay_order_id: RAZORPAY_ORDER_ID,
        payment_status: 'pending',
        status: 'pending',
        total: 2500,
        order_number: 'AVN-001',
      },
      error: null,
    },
    confirmResult: { data: { status: 'refunded_no_change' }, error: null },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const res = await handleWebhookCore(makeRequest(body, sig), buildDeps(client));

  assert.equal(res.status, 200);
  assert.notEqual(res.body.result, 'confirm');
  assert.equal(res.body.result, 'skip');
});

test('captured payment on a cancelled order requires reconciliation, not confirm', async () => {
  // Order is already cancelled (terminal). confirm_order_payment returns
  // reconciliation_required for terminal order status.
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const { client, calls } = buildMockSupabase({
    insertResult: { data: [{ id: 'claimed', status: 'processing' }], error: null },
    orderResult: {
      data: {
        id: ORDER_ID,
        user_id: 'user-1',
        razorpay_order_id: RAZORPAY_ORDER_ID,
        payment_status: 'pending',
        status: 'cancelled',
        total: 2500,
        order_number: 'AVN-001',
      },
      error: null,
    },
    confirmResult: { data: { status: 'reconciliation_required' }, error: null },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const res = await handleWebhookCore(makeRequest(body, sig), buildDeps(client));

  assert.equal(res.status, 200);
  assert.notEqual(res.body.result, 'confirm');
  assert.equal(res.body.result, 'skip');

  const confirmCalls = calls.filter(
    (c) => c.op === 'rpc' && c.name === 'confirm_order_payment',
  );
  assert.equal(confirmCalls.length, 1);
  const failCalls = calls.filter(
    (c) => c.op === 'rpc' && c.name === 'fail_order_payment',
  );
  assert.equal(failCalls.length, 0);
});

test('payment.captured with rpc confirmed is still reported as confirm', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const { client } = buildMockSupabase({
    insertResult: { data: [{ id: 'claimed', status: 'processing' }], error: null },
    orderResult: {
      data: {
        id: ORDER_ID,
        user_id: 'user-1',
        razorpay_order_id: RAZORPAY_ORDER_ID,
        payment_status: 'pending',
        status: 'pending',
        total: 2500,
        order_number: 'AVN-001',
      },
      error: null,
    },
    confirmResult: { data: { status: 'confirmed' }, error: null },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const res = await handleWebhookCore(makeRequest(body, sig), buildDeps(client));

  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'confirm');
});

// ---------------------------------------------------------------------------
// Realistic Razorpay payload tests (no top-level id � event ID from header)
// ---------------------------------------------------------------------------

test('realistic payload without top-level id processes successfully with header', async () => {
  const body = JSON.stringify({
    entity: 'event',
    account_id: 'acc_test',
    event: 'payment.captured',
    contains: ['payment'],
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID, amount: 84900, currency: 'INR', status: 'captured' } },
    },
    created_at: 1700000000,
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const { client } = buildMockSupabase({
    insertResult: { data: [{ id: 'claimed', status: 'processing' }], error: null },
    orderResult: {
      data: { id: ORDER_ID, user_id: 'user-1', razorpay_order_id: RAZORPAY_ORDER_ID, razorpay_payment_id: null, payment_status: 'pending', status: 'pending', total: 849 },
      error: null,
    },
    confirmResult: { data: { status: 'confirmed' }, error: null },
  });
  const res = await handleWebhookCore(
    makeRequest(body, sig, 'evt_realistic_001'),
    buildDeps(client),
  );
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'processed');
  assert.equal(res.body.eventId, 'evt_realistic_001');
});

test('duplicate delivery with same event ID returns duplicate', async () => {
  const body = JSON.stringify({
    entity: 'event',
    event: 'payment.captured',
    payload: { payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } } },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const { client } = buildMockSupabase({
    insertResult: { data: [], error: null },
    selectResult: { data: { status: 'completed', lease_expires_at: null, attempt_count: 1, max_attempts: 3 }, error: null },
  });
  const res = await handleWebhookCore(
    makeRequest(body, sig, 'evt_dup_002'),
    buildDeps(client),
  );
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'duplicate');
});

test('missing x-razorpay-event-id header returns 400 Missing event id', async () => {
  const body = JSON.stringify({
    entity: 'event',
    event: 'payment.captured',
    payload: { payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } } },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const { client } = buildMockSupabase({});
  const res = await handleWebhookCore(
    makeRequest(body, sig, null),
    buildDeps(client),
  );
  assert.equal(res.status, 400);
  assert.equal(res.body.error, 'Missing event id');
});
