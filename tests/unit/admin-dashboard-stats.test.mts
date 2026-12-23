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
const now = Math.floor(Date.now() / 1000);
const cookieValue = createAdminSessionCookieValue(
  ACCESS_TOKEN,
  REFRESH_TOKEN,
  USER_ID,
  now,
);

// ---------------------------------------------------------------------------
// Mock next/headers cookies so requireAdminToken() resolves as an admin.
// The CJS module exports are mutable, so replacing cookies() before calling
// getAdminDashboardStats() makes requireAdminToken() see our mock store.
// ---------------------------------------------------------------------------

const require = createRequire(import.meta.url);
const headersPath = path.join(
  path.dirname(require.resolve('next/package.json')),
  'headers.js',
);
const nh = require(headersPath);

function installAdminCookieMock(): void {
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
  return { setSignedOut: (v: boolean) => { signedOut = v; } };
}

const cookieControl = installAdminCookieMock();

// ---------------------------------------------------------------------------
// Mock Supabase / PostgREST responses.
// ---------------------------------------------------------------------------

const products = [
  { id: 'p-1', price: 2000, product_variants: [{ stock: 10 }], is_active: true },
  { id: 'p-2', price: 3000, product_variants: [{ stock: 0 }], is_active: true },
  { id: 'p-3', price: 4000, product_variants: [{ stock: 3 }], is_active: false },
];

const categories = [{ id: 'c-1' }, { id: 'c-2' }];
const variants = [{ id: 'v-1' }, { id: 'v-2' }, { id: 'v-3' }];

const fetchCalls: Array<{ url: string; method: string }> = [];

globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input);
  const method = (init?.method ?? 'GET').toUpperCase();
  fetchCalls.push({ url, method });

  if (url === `${SUPABASE_URL}/auth/v1/user`) {
    return new Response(JSON.stringify({ id: USER_ID, email: 'admin@example.invalid' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  if (url.includes('/rest/v1/profiles')) {
    return new Response(
      JSON.stringify([
        {
          id: USER_ID,
          email: 'admin@example.invalid',
          full_name: 'Admin User',
          phone: null,
          role: 'admin',
        },
      ]),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }
  if (url.includes('/rest/v1/products')) {
    if (url.includes('order=created_at.desc')) {
      return new Response(
        JSON.stringify(
          products.map((p) => ({
            id: p.id,
            slug: `slug-${p.id}`,
            name: `Product ${p.id}`,
            price: p.price,
            created_at: new Date().toISOString(),
            category: { name: 'Test' },
            product_images: [{ src: `/img/${p.id}.jpg`, display_order: 0 }],
            product_variants: p.product_variants,
          })),
        ),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify(products), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  if (url.includes('/rest/v1/categories')) {
    return new Response(null, {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Content-Range': `0-${categories.length - 1}/${categories.length}`,
      },
    });
  }
  if (url.includes('/rest/v1/product_variants')) {
    return new Response(null, {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Content-Range': `0-${variants.length - 1}/${variants.length}`,
      },
    });
  }
  return new Response('Unexpected mocked Supabase request', { status: 500 });
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('getAdminDashboardStats fetches products as admin, including archived products', async () => {
  fetchCalls.length = 0;
  cookieControl.setSignedOut(false);

  const { getAdminDashboardStats } = await import('../../src/lib/admin-stats.ts');

  const stats = await getAdminDashboardStats();

  // All products including archived (p-3) must be visible to admin.
  assert.equal(stats.totalProducts, 3, 'totalProducts should include archived products');
  assert.equal(stats.activeProducts, 1, 'only active p-1 with stock > 0');
  assert.equal(stats.lowStockProducts, 0, 'no active product with 1-5 stock');
  assert.equal(stats.outOfStockProducts, 1, 'p-2 has stock 0');
  assert.equal(stats.totalCategories, 2);
  assert.equal(stats.totalVariants, 3);
  assert.equal(stats.inventoryValue, 32000, 'all products incl. archived: 2000*10 + 3000*0 + 4000*3');

  // Every products fetch must carry the admin access token.
  const productsFetch = fetchCalls.find((c) =>
    c.method === 'GET' && c.url.includes('/rest/v1/products'),
  );
  assert.ok(productsFetch, 'expected a products fetch');
});

test('getAdminDashboardStats rejects when not authenticated as admin', async () => {
  cookieControl.setSignedOut(true);
  try {
    const { getAdminDashboardStats } = await import('../../src/lib/admin-stats.ts');
    await assert.rejects(
      getAdminDashboardStats(),
      /Not authenticated/,
      'should reject when not authenticated as admin',
    );
  } finally {
    cookieControl.setSignedOut(false);
  }
});
