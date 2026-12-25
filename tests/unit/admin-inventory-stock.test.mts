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
// Mock next/cache revalidatePath (observable in tests)
// ---------------------------------------------------------------------------

const revalidatedPaths: string[] = [];
const requireCache = createRequire(import.meta.url);
const nextCachePath = path.join(
  path.dirname(requireCache.resolve('next/package.json')),
  'cache.js',
);
const nextCache = require(nextCachePath);
const originalRevalidatePath = nextCache.revalidatePath;
nextCache.revalidatePath = (pathArg: string, type?: string) => {
  revalidatedPaths.push(pathArg);
};

const VARIANT_ID = 'variant-1';
const VARIANT_ID_2 = 'variant-2';
const VARIANT_ID_3 = 'variant-3';
const fetchCalls: Array<{ url: string; method: string; body?: unknown }> = [];
let failOnVariantId: string | null = null;
let failRollbackForVariantId: Set<string> = new Set();
const patchCallCounts = new Map<string, number>();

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
        { id: VARIANT_ID, stock: 5, product: { slug: 'product-a' } },
        { id: VARIANT_ID_2, stock: 3, product: { slug: 'product-b' } },
        { id: VARIANT_ID_3, stock: 7, product: { slug: 'product-a' } },
      ]),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }
  if (url.includes('/rest/v1/product_variants') && method === 'PATCH') {
    const variantId = url.match(/id=eq\.([^&]+)/)?.[1];
    if (variantId) {
      const count = (patchCallCounts.get(variantId) ?? 0) + 1;
      patchCallCounts.set(variantId, count);
      // First PATCH is the update; subsequent PATCHes are rollbacks
      if (count === 1 && failOnVariantId && variantId === failOnVariantId) {
        return new Response(JSON.stringify({ message: 'Storage unavailable' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (count > 1 && failRollbackForVariantId.has(variantId)) {
        return new Response(JSON.stringify({ message: 'Rollback failed' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }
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
  revalidatedPaths.length = 0;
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
  revalidatedPaths.length = 0;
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

test('updateVariantStock with product slug revalidates that product page', async () => {
  fetchCalls.length = 0;
  revalidatedPaths.length = 0;
  failOnVariantId = null;
  signedOut = false;

  const { updateVariantStock } = await import('../../src/lib/admin-products.ts');

  await updateVariantStock(VARIANT_ID, 10, 'product-a');

  const productRevalidations = revalidatedPaths.filter((p) => p.startsWith('/products/'));
  assert.deepEqual(productRevalidations, ['/products/product-a'], 'should revalidate product-a once');
});

test('updateVariantStock without product slug does not revalidate any product page', async () => {
  fetchCalls.length = 0;
  revalidatedPaths.length = 0;
  failOnVariantId = null;
  signedOut = false;

  const { updateVariantStock } = await import('../../src/lib/admin-products.ts');

  await updateVariantStock(VARIANT_ID, 10);

  const productRevalidations = revalidatedPaths.filter((p) => p.startsWith('/products/'));
  assert.deepEqual(productRevalidations, [], 'should not revalidate any product page without slug');
});

test('bulkUpdateVariantStock rolls back all changes when a later update fails', async () => {
  fetchCalls.length = 0;
  revalidatedPaths.length = 0;
  failOnVariantId = VARIANT_ID_2;
  failRollbackForVariantId = new Set();
  patchCallCounts.clear();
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

  // All rollbacks succeed — no product detail revalidation
  const productRevalidations = revalidatedPaths.filter((p) => p.startsWith('/products/'));
  assert.deepEqual(productRevalidations, [], 'should not revalidate any product pages when all rollbacks succeed');
});

test('bulkUpdateVariantStock: one rollback fails — its product page is revalidated', async () => {
  fetchCalls.length = 0;
  revalidatedPaths.length = 0;
  revalidatedPaths.length = 0;
  failOnVariantId = VARIANT_ID_2;
  failRollbackForVariantId = new Set([VARIANT_ID]); // rollback for variant-1 fails
  patchCallCounts.clear();
  signedOut = false;

  const { bulkUpdateVariantStock } = await import('../../src/lib/admin-products.ts');

  await assert.rejects(
    bulkUpdateVariantStock([{ id: VARIANT_ID, stock: 10 }, { id: VARIANT_ID_2, stock: 20 }]),
    /could not be rolled back|Storage unavailable/,
    'should propagate the error',
  );

  // The update PATCH for variant-1 succeeded
  const updateCall = fetchCalls.find(
    (c) =>
      c.method === 'PATCH' &&
      c.url.includes(`id=eq.${encodeURIComponent(VARIANT_ID)}`) &&
      c.body.stock === 10,
  );
  assert.ok(updateCall, 'expected update PATCH for variant-1');

  // The rollback PATCH for variant-1 was attempted (and failed)
  const rollbackCall = fetchCalls.find(
    (c) =>
      c.method === 'PATCH' &&
      c.url.includes(`id=eq.${encodeURIComponent(VARIANT_ID)}`) &&
      c.body.stock === 5,
  );
  assert.ok(rollbackCall, 'expected rollback PATCH for variant-1');

  // Product page for variant-1's product (product-a) should be revalidated
  const productRevalidations = revalidatedPaths.filter((p) => p.startsWith('/products/'));
  assert.deepEqual(productRevalidations, ['/products/product-a'], 'should revalidate exactly product-a');
});

test('bulkUpdateVariantStock: multiple failed rollbacks same product — revalidated once', async () => {
  fetchCalls.length = 0;
  revalidatedPaths.length = 0;
  // VARIANT_ID (product-a) and VARIANT_ID_3 (product-a) succeed, VARIANT_ID_2 (product-b) fails
  failOnVariantId = VARIANT_ID_2;
  failRollbackForVariantId = new Set([VARIANT_ID, VARIANT_ID_3]);
  patchCallCounts.clear();
  signedOut = false;

  const { bulkUpdateVariantStock } = await import('../../src/lib/admin-products.ts');

  await assert.rejects(
    bulkUpdateVariantStock([
      { id: VARIANT_ID, stock: 10 },
      { id: VARIANT_ID_3, stock: 15 },
      { id: VARIANT_ID_2, stock: 20 },
    ]),
    /could not be rolled back|Storage unavailable/,
    'should propagate the error',
  );

  // Both variant-1 and variant-3 were updated successfully, then rollback failed
  const rollback1 = fetchCalls.find(
    (c) =>
      c.method === 'PATCH' &&
      c.url.includes(`id=eq.${encodeURIComponent(VARIANT_ID)}`) &&
      c.body.stock === 5,
  );
  assert.ok(rollback1, 'expected rollback PATCH for variant-1 (product-a)');

  const rollback3 = fetchCalls.find(
    (c) =>
      c.method === 'PATCH' &&
      c.url.includes(`id=eq.${encodeURIComponent(VARIANT_ID_3)}`) &&
      c.body.stock === 7,
  );
  assert.ok(rollback3, 'expected rollback PATCH for variant-3 (product-a)');

  // Both failed rollbacks belong to product-a — should be revalidated once
  const productRevalidations = revalidatedPaths.filter((p) => p.startsWith('/products/'));
  assert.deepEqual(productRevalidations, ['/products/product-a'], 'should revalidate product-a once');
});

test('bulkUpdateVariantStock: failed rollbacks across different products — each revalidated', async () => {
  fetchCalls.length = 0;
  revalidatedPaths.length = 0;
  // VARIANT_ID (product-a) and VARIANT_ID_2 (product-b) succeed, VARIANT_ID_3 (product-a) fails
  failOnVariantId = VARIANT_ID_3;
  failRollbackForVariantId = new Set([VARIANT_ID, VARIANT_ID_2]);
  patchCallCounts.clear();
  signedOut = false;

  const { bulkUpdateVariantStock } = await import('../../src/lib/admin-products.ts');

  await assert.rejects(
    bulkUpdateVariantStock([
      { id: VARIANT_ID, stock: 10 },
      { id: VARIANT_ID_2, stock: 20 },
      { id: VARIANT_ID_3, stock: 15 },
    ]),
    /could not be rolled back|Storage unavailable/,
    'should propagate the error',
  );

  // Both variant-1 (product-a) and variant-2 (product-b) were updated, then rollback failed
  const rollback1 = fetchCalls.find(
    (c) =>
      c.method === 'PATCH' &&
      c.url.includes(`id=eq.${encodeURIComponent(VARIANT_ID)}`) &&
      c.body.stock === 5,
  );
  assert.ok(rollback1, 'expected failed rollback PATCH for variant-1 (product-a)');

  const rollback2 = fetchCalls.find(
    (c) =>
      c.method === 'PATCH' &&
      c.url.includes(`id=eq.${encodeURIComponent(VARIANT_ID_2)}`) &&
      c.body.stock === 3,
  );
  assert.ok(rollback2, 'expected failed rollback PATCH for variant-2 (product-b)');

  // Both products should be revalidated
  const productRevalidations = revalidatedPaths.filter((p) => p.startsWith('/products/'));
  assert.deepEqual(
    productRevalidations.sort(),
    ['/products/product-a', '/products/product-b'],
    'should revalidate both product-a and product-b',
  );
});

test('bulkUpdateVariantStock: missing product slug does not crash', async () => {
  fetchCalls.length = 0;
  revalidatedPaths.length = 0;
  failOnVariantId = VARIANT_ID_2;
  failRollbackForVariantId = new Set([VARIANT_ID]);
  patchCallCounts.clear();
  signedOut = false;

  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.includes('/rest/v1/product_variants') && method === 'GET') {
        return new Response(
          JSON.stringify([
            { id: VARIANT_ID, stock: 5 }, // no product field
            { id: VARIANT_ID_2, stock: 3, product: { slug: 'product-b' } },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return originalFetch(input, init);
    };

    const { bulkUpdateVariantStock } = await import('../../src/lib/admin-products.ts');

    await assert.rejects(
      bulkUpdateVariantStock([{ id: VARIANT_ID, stock: 10 }, { id: VARIANT_ID_2, stock: 20 }]),
      /could not be rolled back|Storage unavailable/,
      'should not crash on missing slug',
    );

    // No product slug revalidation should occur for missing slug
    const productRevalidations = revalidatedPaths.filter((p) => p.startsWith('/products/'));
    assert.deepEqual(productRevalidations, [], 'should not revalidate any product page for missing slug');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('bulkUpdateVariantStock: normal bulk success revalidates all updated products', async () => {
  fetchCalls.length = 0;
  revalidatedPaths.length = 0;
  failOnVariantId = null;
  failRollbackForVariantId = new Set();
  patchCallCounts.clear();
  signedOut = false;

  const { bulkUpdateVariantStock } = await import('../../src/lib/admin-products.ts');

  await bulkUpdateVariantStock([{ id: VARIANT_ID, stock: 10 }, { id: VARIANT_ID_2, stock: 20 }]);

  // Both variants should have been updated
  const patch1 = fetchCalls.find(
    (c) => c.method === 'PATCH' && c.url.includes(`id=eq.${encodeURIComponent(VARIANT_ID)}`) && c.body.stock === 10,
  );
  assert.ok(patch1, 'expected update PATCH for variant-1');

  const patch2 = fetchCalls.find(
    (c) => c.method === 'PATCH' && c.url.includes(`id=eq.${encodeURIComponent(VARIANT_ID_2)}`) && c.body.stock === 20,
  );
  assert.ok(patch2, 'expected update PATCH for variant-2');

  // No rollback PATCHes should exist
  const rollback1 = fetchCalls.find(
    (c) => c.method === 'PATCH' && c.url.includes(`id=eq.${encodeURIComponent(VARIANT_ID)}`) && c.body.stock === 5,
  );
  assert.ok(!rollback1, 'no rollback PATCH should exist for variant-1');

  const rollback2 = fetchCalls.find(
    (c) => c.method === 'PATCH' && c.url.includes(`id=eq.${encodeURIComponent(VARIANT_ID_2)}`) && c.body.stock === 3,
  );
  assert.ok(!rollback2, 'no rollback PATCH should exist for variant-2');

  // Normal bulk success: all updated product slugs revalidated once
  const productRevalidations = revalidatedPaths.filter((p) => p.startsWith('/products/'));
  assert.deepEqual(
    productRevalidations.sort(),
    ['/products/product-a', '/products/product-b'],
    'should revalidate both product-a and product-b',
  );
});
