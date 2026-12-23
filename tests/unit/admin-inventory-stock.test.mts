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
// Mock next/headers cookies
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

const VARIANT_ID = 'variant-1';
const VARIANT_ID_2 = 'variant-2';
const fetchCalls: Array<{ url: string; method: string; body?: unknown }> = [];
let failOnVariantId: string | null = null;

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
  if (url.includes('/rest/v1/product_variants') && method === 'GET') {
    return new Response(
      JSON.stringify([
        { id: VARIANT_ID, stock: 5 },
        { id: VARIANT_ID_2, stock: 3 },
      ]),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }
  if (url.includes('/rest/v1/product_variants') && method === 'PATCH') {
    const variantId = url.match(/id=eq\.([^&]+)/)?.[1];
    if (failOnVariantId && variantId === failOnVariantId) {
      return new Response(JSON.stringify({ message: 'Storage unavailable' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(
      JSON.stringify([{ id: variantId ?? VARIANT_ID, stock: body.stock }]),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }
  return new Response('Unexpected mocked Supabase request', { status: 500 });
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('updateVariantStock sends PATCH with validated stock and verifies one row updated', async () => {
  fetchCalls.length = 0;
  failOnVariantId = null;
  signedOut = false;

  const { updateVariantStock } = await import('../../src/lib/admin-products.ts');

  await updateVariantStock(VARIANT_ID, 10);

  const patchCall = fetchCalls.find((c) => c.method === 'PATCH' && c.url.includes('/rest/v1/product_variants'));
  assert.ok(patchCall, 'expected a PATCH call to product_variants');
  assert.equal(patchCall.body.stock, 10);
  assert.ok(
    patchCall.url.includes(`id=eq.${encodeURIComponent(VARIANT_ID)}`),
    'PATCH must filter by variant id',
  );
});

test('updateVariantStock rejects invalid stock values', async () => {
  fetchCalls.length = 0;
  signedOut = false;

  const { updateVariantStock } = await import('../../src/lib/admin-products.ts');

  await assert.rejects(
    updateVariantStock(VARIANT_ID, -1),
    /[Ss]tock/,
    'should reject negative stock',
  );
  await assert.rejects(
    updateVariantStock(VARIANT_ID, 1.5),
    /[Ss]tock/,
    'should reject fractional stock',
  );

  const patchCalls = fetchCalls.filter((c) => c.method === 'PATCH');
  assert.equal(patchCalls.length, 0, 'no PATCH should be made for invalid stock');
});

test('updateVariantStock rejects when not authenticated as admin', async () => {
  signedOut = true;
  try {
    const { updateVariantStock } = await import('../../src/lib/admin-products.ts');
    await assert.rejects(
      updateVariantStock(VARIANT_ID, 10),
      /Not authenticated/,
      'should reject when not authenticated as admin',
    );
  } finally {
    signedOut = false;
  }
});

test('bulkUpdateVariantStock rolls back all changes when a later update fails', async () => {
  fetchCalls.length = 0;
  failOnVariantId = VARIANT_ID_2;
  signedOut = false;

  const { bulkUpdateVariantStock } = await import('../../src/lib/admin-products.ts');

  await assert.rejects(
    bulkUpdateVariantStock([{ id: VARIANT_ID, stock: 10 }, { id: VARIANT_ID_2, stock: 20 }]),
    /Storage unavailable/,
    'should propagate the error',
  );

  // First variant was updated successfully; rollback should restore its original stock (5)
  const restoreCall = fetchCalls.find(
    (c) =>
      c.method === 'PATCH' &&
      c.url.includes(`id=eq.${encodeURIComponent(VARIANT_ID)}`) &&
      c.body.stock === 5,
  );
  assert.ok(restoreCall, 'expected a rollback PATCH restoring original stock for variant-1');
});

test('bulkUpdateVariantStock rejects invalid rows without any PATCH', async () => {
  fetchCalls.length = 0;
  signedOut = false;

  const { bulkUpdateVariantStock } = await import('../../src/lib/admin-products.ts');

  await assert.rejects(
    bulkUpdateVariantStock([{ id: '', stock: 10 }]),
    /variant id/,
    'should reject empty variant id',
  );

  const patchCalls = fetchCalls.filter((c) => c.method === 'PATCH');
  assert.equal(patchCalls.length, 0, 'no PATCH should be made for invalid rows');
});
