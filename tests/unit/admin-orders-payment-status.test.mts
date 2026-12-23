import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';

import { createAdminSessionCookieValue } from '../../src/lib/admin-session-cookie.ts';
import { ADMIN_SESSION_COOKIE } from '../../src/lib/admin-cookie.ts';

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';
process.env.ADMIN_SESSION_SECRET = 'test-secret-with-at-least-32-bytes';

const SUPABASE_URL = 'https://test.supabase.co';
const USER_ID = 'admin-user';
const REFRESH_TOKEN = 'test-admin-refresh-token';
const ACCESS_TOKEN = 'test-admin-access-token';
const cookieValue = createAdminSessionCookieValue(
  ACCESS_TOKEN,
  REFRESH_TOKEN,
  USER_ID,
);

// ---------------------------------------------------------------------------
// Mock next/headers cookies (same pattern as admin-dashboard-stats.test.mts)
// ---------------------------------------------------------------------------

const require = createRequire(import.meta.url);
const headersPath = path.join(
  path.dirname(require.resolve('next/package.json')),
  'headers.js',
);
const nh = require(headersPath);
let signedOut = false;
nh.cookies = async () => {
  if (signedOut) {
    return { get: () => undefined, getAll: () => [], has: () => false };
  }
  return {
    get: (name: string) =>
      name === ADMIN_SESSION_COOKIE ? { name, value: cookieValue } : undefined,
    getAll: () => [{ name: ADMIN_SESSION_COOKIE, value: cookieValue }],
    has: (name: string) => name === ADMIN_SESSION_COOKIE,
  };
};

// ---------------------------------------------------------------------------
// Mock Supabase / PostgREST
// ---------------------------------------------------------------------------

const ORDER_ID = 'order-123';
const fetchCalls: Array<{ url: string; method: string; body?: unknown }> = [];

globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input);
  const method = (init?.method ?? 'GET').toUpperCase();
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  fetchCalls.push({ url, method, body });

  if (url === `${SUPABASE_URL}/auth/v1/user`) {
    return new Response(JSON.stringify({ id: USER_ID, email: 'admin@example.invalid' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  if (url.includes('/rest/v1/profiles')) {
    return new Response(
      JSON.stringify([{ id: USER_ID, email: 'admin@example.invalid', full_name: 'Admin', phone: null, role: 'admin' }]),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }
  if (url.includes('/rest/v1/orders') && method === 'GET') {
    // Return the order with current status and payment_status
    return new Response(
      JSON.stringify([{ id: ORDER_ID, status: 'pending', payment_status: 'paid', user_id: USER_ID }]),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }
  if (url.includes('/rest/v1/orders') && method === 'PATCH') {
    // Verify the PATCH URL includes payment_status in the filter
    assert.ok(
      url.includes('payment_status=eq.'),
      `PATCH URL must include payment_status filter, got: ${url}`,
    );
    assert.equal(body.status, 'confirmed');
    return new Response(
      JSON.stringify([{ id: ORDER_ID, status: 'confirmed', payment_status: 'paid' }]),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }
  return new Response('Unexpected mocked Supabase request', { status: 500 });
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('updateOrderStatus includes payment_status in the optimistic concurrency filter', async () => {
  fetchCalls.length = 0;
  signedOut = false;

  const { updateOrderStatus } = await import('../../src/lib/admin-orders.ts');

  await updateOrderStatus({
    orderId: ORDER_ID,
    status: 'confirmed',
  });

  // Find the PATCH call and verify payment_status is in the URL filter
  const patchCall = fetchCalls.find((c) => c.method === 'PATCH' && c.url.includes('/rest/v1/orders'));
  assert.ok(patchCall, 'expected a PATCH call to orders');
  assert.ok(
    patchCall.url.includes('payment_status=eq.paid'),
    `PATCH URL must filter by payment_status=eq.paid, got: ${patchCall.url}`,
  );
  assert.equal(patchCall.body.status, 'confirmed');
});

test('updateOrderStatus rejects when not authenticated as admin', async () => {
  signedOut = true;
  try {
    const { updateOrderStatus } = await import('../../src/lib/admin-orders.ts');
    await assert.rejects(
      updateOrderStatus({ orderId: ORDER_ID, status: 'confirmed' }),
      /Not authenticated/,
      'should reject when not authenticated as admin',
    );
  } finally {
    signedOut = false;
  }
});
