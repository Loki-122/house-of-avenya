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
// Mock next/headers cookies so requireAdminToken() resolves as an admin.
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
// Mock next/cache revalidatePath to capture which routes are revalidated.
// ---------------------------------------------------------------------------

const cachePath = path.join(
  path.dirname(require.resolve('next/package.json')),
  'cache.js',
);
const cache = require(cachePath);
const originalRevalidatePath = cache.revalidatePath;

const revalidatedPaths: Array<string> = [];

function installRevalidateCapture(): void {
  cache.revalidatePath = (path: string): void => {
    revalidatedPaths.push(path);
  };
}

function uninstallRevalidateCapture(): void {
  cache.revalidatePath = originalRevalidatePath;
}

// ---------------------------------------------------------------------------
// Mock Supabase / PostgREST responses.
// ---------------------------------------------------------------------------

const PRODUCT_ID = 'prod-1';
const EXISTING_SIZE_ID = 'size-existing-1';
const EXISTING_COLOUR_ID = 'colour-existing-1';

const existingProductRow = {
  id: PRODUCT_ID,
  slug: 'test-product',
  name: 'Test Product',
  category_id: 'cat-1',
  description: 'A test product',
  price: 4000,
  compare_at_price: null,
  material: 'Silk',
  is_featured: false,
  is_new: false,
  is_active: true,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

const existingSizes = [
  { id: EXISTING_SIZE_ID, product_id: PRODUCT_ID, name: 'M', display_order: 0 },
];
const existingColours = [
  {
    id: EXISTING_COLOUR_ID,
    product_id: PRODUCT_ID,
    name: 'Pink',
    hex: '#ffc0cb',
    display_order: 0,
  },
];

const existingVariants = [
  {
    id: 'variant-existing-1',
    product_id: PRODUCT_ID,
    size_id: EXISTING_SIZE_ID,
    color_id: EXISTING_COLOUR_ID,
    stock: 10,
    sku: 'TEST-M-PINK',
    is_active: true,
    size: { name: 'M' },
    color: { name: 'Pink' },
  },
];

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
  // getAdminProductById — fetch existing product by id
  if (url.includes('/rest/v1/products') && method === 'GET' && url.includes(`id=eq.${encodeURIComponent(PRODUCT_ID)}`)) {
    return new Response(JSON.stringify([existingProductRow]), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  // Product update PATCH
  if (url.includes('/rest/v1/products') && method === 'PATCH' && url.includes(`id=eq.${encodeURIComponent(PRODUCT_ID)}`)) {
    if (body?.slug === 'fail-slug') {
      return new Response(JSON.stringify({ message: 'Update failed' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(null, { status: 204 });
  }
  // Fetch existing size/colour selections via junctions (fetchSizeMap/fetchColourMap)
  if (url.includes('/rest/v1/product_size_selection') && method === 'GET' && url.includes(`product_id=eq.${encodeURIComponent(PRODUCT_ID)}`)) {
    return new Response(JSON.stringify([{ size_id: EXISTING_SIZE_ID, size: { id: EXISTING_SIZE_ID, name: 'M' } }]), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  if (url.includes('/rest/v1/product_colour_selection') && method === 'GET' && url.includes(`product_id=eq.${encodeURIComponent(PRODUCT_ID)}`)) {
    return new Response(JSON.stringify([{ colour_id: EXISTING_COLOUR_ID, colour: { id: EXISTING_COLOUR_ID, name: 'Pink' } }]), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  // Resolve global size by name
  if (url.includes('/rest/v1/sizes') && method === 'GET' && url.includes('name=eq.')) {
    const name = url.split('name=eq.')[1];
    const found = name === 'M' ? [{ id: EXISTING_SIZE_ID, name: 'M' }] : [];
    return new Response(JSON.stringify(found), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  // Resolve global colour by name
  if (url.includes('/rest/v1/colours') && method === 'GET' && url.includes('name=eq.')) {
    const name = url.split('name=eq.')[1];
    const found = name === 'Pink' ? [{ id: EXISTING_COLOUR_ID, name: 'Pink' }] : [];
    return new Response(JSON.stringify(found), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  // Create global size
  if (url.includes('/rest/v1/sizes') && method === 'POST') {
    const newId = `size-global-${fetchCalls.length}`;
    const sizeData = Array.isArray(body) ? body[0] : body;
    return new Response(JSON.stringify([{ id: newId, name: sizeData.name }]), { status: 201, headers: { 'Content-Type': 'application/json' } });
  }
  // Create global colour
  if (url.includes('/rest/v1/colours') && method === 'POST') {
    const newId = `colour-global-${fetchCalls.length}`;
    const colourData = Array.isArray(body) ? body[0] : body;
    return new Response(JSON.stringify([{ id: newId, name: colourData.name, hex: colourData.hex }]), { status: 201, headers: { 'Content-Type': 'application/json' } });
  }
  // Create size/colour selections (idempotent)
  if ((url.includes('/rest/v1/product_size_selection') || url.includes('/rest/v1/product_colour_selection')) && method === 'POST') {
    return new Response(JSON.stringify([]), { status: 201, headers: { 'Content-Type': 'application/json' } });
  }
  // Existing variants (with size/color names)
  if (url.includes('/rest/v1/product_variants') && method === 'GET' && url.includes(`product_id=eq.${encodeURIComponent(PRODUCT_ID)}`)) {
    return new Response(JSON.stringify(existingVariants), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  // SKU collision query — returns existing variants matching the submitted SKUs
  if (url.includes('/rest/v1/product_variants') && method === 'GET' && url.includes('sku=in.')) {
    return new Response(JSON.stringify(existingVariants), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  // Variant reference check (legacy path no longer used; keep for safety)
  if (url.includes('/rest/v1/product_variants') && method === 'GET' && url.includes(`size_id=eq.`)) {
    return new Response(JSON.stringify(existingVariants), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (url.includes('/rest/v1/product_variants') && method === 'GET' && url.includes(`color_id=eq.`)) {
    return new Response(JSON.stringify(existingVariants), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  // Variant delete/upsert
  if (url.includes('/rest/v1/product_variants') && method === 'DELETE') {
    return new Response(null, { status: 204 });
  }
  // Selection removal (idempotent sync: remove options no longer selected)
  if ((url.includes('/rest/v1/product_size_selection') || url.includes('/rest/v1/product_colour_selection')) && method === 'DELETE') {
    return new Response(null, { status: 204 });
  }
  if (url.includes('/rest/v1/product_variants') && method === 'PATCH') {
    return new Response(JSON.stringify([{ id: 'patched', ...body }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (url.includes('/rest/v1/product_variants') && method === 'POST') {
    return new Response(JSON.stringify([{ id: 'variant-new', ...body }]), { status: 201, headers: { 'Content-Type': 'application/json' } });
  }
  // Image/delete/care/details
  if ((url.includes('/rest/v1/product_images') || url.includes('/rest/v1/product_details') || url.includes('/rest/v1/product_care')) && method === 'DELETE') {
    return new Response(null, { status: 204 });
  }
  if ((url.includes('/rest/v1/product_images') || url.includes('/rest/v1/product_details') || url.includes('/rest/v1/product_care')) && method === 'POST') {
    return new Response(JSON.stringify([]), { status: 201, headers: { 'Content-Type': 'application/json' } });
  }
  return new Response('Unexpected mocked Supabase request', { status: 500 });
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formData(overrides: Partial<{
  sizes: string;
  colors: string;
  variants: string;
  slug: string;
}> = {}): FormData {
  const form = new FormData();
  form.set('name', 'Test Product');
  form.set('slug', overrides.slug ?? 'test-product');
  form.set('category_id', 'cat-1');
  form.set('description', 'A test product');
  form.set('price', '4000');
  form.set('compare_at_price', '');
  form.set('material', '');
  form.set('is_featured', 'off');
  form.set('is_new', 'off');
  form.set('is_active', 'on');
  form.set('sizes', overrides.sizes ?? JSON.stringify([{ id: EXISTING_SIZE_ID, name: 'M' }]));
  form.set('colors', overrides.colors ?? JSON.stringify([{ id: EXISTING_COLOUR_ID, name: 'Pink', hex: '#ffc0cb' }]));
  form.set('variants', overrides.variants ?? JSON.stringify([
    { variantId: 'variant-existing-1', size: 'M', color: 'Pink', stock: 10, sku: 'TEST-M-PINK' },
  ]));
  form.set('details', JSON.stringify([]));
  form.set('care', JSON.stringify([]));
  form.set('images', JSON.stringify([]));
  return form;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('updateProduct resolves existing global size and does not duplicate', async () => {
  revalidatedPaths.length = 0;
  fetchCalls.length = 0;
  signedOut = false;
  installRevalidateCapture();
  try {
    const { updateProduct } = await import('../../src/lib/admin-products.ts');

    await updateProduct(PRODUCT_ID, formData({
      sizes: JSON.stringify([{ id: EXISTING_SIZE_ID, name: 'M' }]),
    }));

    // Global size 'M' already exists -> no POST to /rest/v1/sizes.
    const sizeCreates = fetchCalls.filter(
      (c) => c.method === 'POST' && c.url.includes('/rest/v1/sizes'),
    );
    assert.equal(sizeCreates.length, 0, 'expected no global size creation POST when size exists');

    // M is already selected for this product — idempotent sync makes no
    // redundant selection write (and never duplicates).
    const selectionCreates = fetchCalls.filter(
      (c) => c.method === 'POST' && c.url.includes('/rest/v1/product_size_selection'),
    );
    assert.equal(selectionCreates.length, 0, 'expected no redundant size selection POST when already selected');
  } finally {
    uninstallRevalidateCapture();
  }
});

test('updateProduct creates new global size when form.sizes contains a new name', async () => {
  revalidatedPaths.length = 0;
  fetchCalls.length = 0;
  signedOut = false;
  installRevalidateCapture();
  try {
    const { updateProduct } = await import('../../src/lib/admin-products.ts');

    await updateProduct(PRODUCT_ID, formData({
      sizes: JSON.stringify([
        { id: EXISTING_SIZE_ID, name: 'M' },
        { id: 'new-size-1', name: 'L' },
      ]),
    }));

    // A POST to /rest/v1/sizes should have been made for the new size 'L'.
    const sizeCreates = fetchCalls.filter(
      (c) => c.method === 'POST' && c.url.includes('/rest/v1/sizes'),
    );
    assert.equal(sizeCreates.length, 1, 'expected 1 global size creation POST');
    assert.equal(sizeCreates[0].body[0].name, 'L');

    // Selection association for the new size should be ensured (M already
    // selected, so only the new size L gets a selection POST).
    const selectionCreates = fetchCalls.filter(
      (c) => c.method === 'POST' && c.url.includes('/rest/v1/product_size_selection'),
    );
    assert.equal(selectionCreates.length, 1, 'expected 1 size selection POST (only the newly added size)');
  } finally {
    uninstallRevalidateCapture();
  }
});

test('updateProduct creates new global colour when form.colors contains a new name', async () => {
  revalidatedPaths.length = 0;
  fetchCalls.length = 0;
  signedOut = false;
  installRevalidateCapture();
  try {
    const { updateProduct } = await import('../../src/lib/admin-products.ts');

    await updateProduct(PRODUCT_ID, formData({
      colors: JSON.stringify([
        { id: EXISTING_COLOUR_ID, name: 'Pink', hex: '#ffc0cb' },
        { id: 'new-colour-1', name: 'Emerald', hex: '#00ff00' },
      ]),
    }));

    const colourCreates = fetchCalls.filter(
      (c) => c.method === 'POST' && c.url.includes('/rest/v1/colours'),
    );
    assert.equal(colourCreates.length, 1, 'expected 1 global colour creation POST');
    assert.equal(colourCreates[0].body[0].name, 'Emerald');
    assert.equal(colourCreates[0].body[0].hex, '#00ff00');

    const selectionCreates = fetchCalls.filter(
      (c) => c.method === 'POST' && c.url.includes('/rest/v1/product_colour_selection'),
    );
    assert.equal(selectionCreates.length, 1, 'expected 1 colour selection POST (only the newly added colour)');
  } finally {
    uninstallRevalidateCapture();
  }
});

test('updateProduct reuses existing global size matched by name, does not duplicate', async () => {
  revalidatedPaths.length = 0;
  fetchCalls.length = 0;
  signedOut = false;
  installRevalidateCapture();
  try {
    const { updateProduct } = await import('../../src/lib/admin-products.ts');

    await updateProduct(PRODUCT_ID, formData({
      sizes: JSON.stringify([{ id: EXISTING_SIZE_ID, name: 'M' }]),
    }));

    const sizeCreates = fetchCalls.filter(
      (c) => c.method === 'POST' && c.url.includes('/rest/v1/sizes'),
    );
    assert.equal(sizeCreates.length, 0, 'expected no global size creation POST when size exists');
  } finally {
    uninstallRevalidateCapture();
  }
});

test('updateProduct never deletes shared global sizes or colours', async () => {
  revalidatedPaths.length = 0;
  fetchCalls.length = 0;
  signedOut = false;
  installRevalidateCapture();
  try {
    const { updateProduct } = await import('../../src/lib/admin-products.ts');

    await updateProduct(PRODUCT_ID, formData({
      sizes: JSON.stringify([]),
      colors: JSON.stringify([]),
    }));

    const sizeDeletes = fetchCalls.filter(
      (c) => c.method === 'DELETE' && c.url.includes('/rest/v1/sizes'),
    );
    const colourDeletes = fetchCalls.filter(
      (c) => c.method === 'DELETE' && c.url.includes('/rest/v1/colours'),
    );
    assert.equal(sizeDeletes.length, 0, 'expected no global size deletion');
    assert.equal(colourDeletes.length, 0, 'expected no global colour deletion');
  } finally {
    uninstallRevalidateCapture();
  }
});

test('updateProduct preserves existing variant IDs, SKUs, and stock when combo unchanged', async () => {
  revalidatedPaths.length = 0;
  fetchCalls.length = 0;
  signedOut = false;
  installRevalidateCapture();
  try {
    const { updateProduct } = await import('../../src/lib/admin-products.ts');

    await updateProduct(PRODUCT_ID, formData({
      sizes: JSON.stringify([{ id: EXISTING_SIZE_ID, name: 'M' }]),
      colors: JSON.stringify([{ id: EXISTING_COLOUR_ID, name: 'Pink', hex: '#ffc0cb' }]),
      variants: JSON.stringify([
        { variantId: 'variant-existing-1', size: 'M', color: 'Pink', stock: 10, sku: 'TEST-M-PINK' },
      ]),
    }));

    // Nothing changed (same size, color, stock, SKU), so no PATCH is needed.
    const variantPatches = fetchCalls.filter(
      (c) => c.method === 'PATCH' && c.url.includes('/rest/v1/product_variants'),
    );
    assert.equal(variantPatches.length, 0, 'expected no variant PATCH when nothing changed');

    // No DELETE for the existing variant.
    const variantDeletes = fetchCalls.filter(
      (c) => c.method === 'DELETE' && c.url.includes('/rest/v1/product_variants'),
    );
    assert.equal(variantDeletes.length, 0, 'expected no variant deletion when combo unchanged');
  } finally {
    uninstallRevalidateCapture();
  }
});

test('updateProduct creates new variant for new size-colour combination using global IDs', async () => {
  revalidatedPaths.length = 0;
  fetchCalls.length = 0;
  signedOut = false;
  installRevalidateCapture();
  try {
    const { updateProduct } = await import('../../src/lib/admin-products.ts');

    await updateProduct(PRODUCT_ID, formData({
      sizes: JSON.stringify([
        { id: EXISTING_SIZE_ID, name: 'M' },
        { id: 'new-size-1', name: 'L' },
      ]),
      colors: JSON.stringify([
        { id: EXISTING_COLOUR_ID, name: 'Pink', hex: '#ffc0cb' },
      ]),
      variants: JSON.stringify([
        { variantId: 'variant-existing-1', size: 'M', color: 'Pink', stock: 10, sku: 'TEST-M-PINK' },
        { variantId: undefined, size: 'L', color: 'Pink', stock: 0, sku: '' },
      ]),
    }));

    // A POST to product_variants should create the new L×Pink variant.
    const variantCreates = fetchCalls.filter(
      (c) => c.method === 'POST' && c.url.includes('/rest/v1/product_variants'),
    );
    assert.equal(variantCreates.length, 1, 'expected 1 variant creation POST');
    const variantBody = Array.isArray(variantCreates[0].body)
      ? variantCreates[0].body[0]
      : variantCreates[0].body;
    assert.match(variantBody.size_id, /^size-global-/, 'expected new global size id');
    assert.equal(variantBody.color_id, EXISTING_COLOUR_ID, 'expected existing global colour id reused');
    assert.equal(variantBody.product_id, PRODUCT_ID);
    assert.equal(variantBody.stock, 0, 'expected auto-created variant stock 0');
  } finally {
    uninstallRevalidateCapture();
  }
});

test('updateProduct does not create sizes or colours when product PATCH fails', async () => {
  revalidatedPaths.length = 0;
  fetchCalls.length = 0;
  signedOut = false;
  installRevalidateCapture();
  try {
    const { updateProduct } = await import('../../src/lib/admin-products.ts');

    await assert.rejects(
      updateProduct(PRODUCT_ID, formData({
        slug: 'fail-slug',
        sizes: JSON.stringify([{ id: 'new-size-1', name: 'XL' }]),
      })),
      /Update failed/,
      'should reject when the database update fails',
    );

    // No global size/colour writes should have been attempted before the PATCH.
    const sizeWrites = fetchCalls.filter(
      (c) => c.url.includes('/rest/v1/sizes') && c.method !== 'GET',
    );
    const colourWrites = fetchCalls.filter(
      (c) => c.url.includes('/rest/v1/colours') && c.method !== 'GET',
    );
    assert.equal(sizeWrites.length, 0, 'expected no size writes when update fails');
    assert.equal(colourWrites.length, 0, 'expected no colour writes when update fails');
  } finally {
    uninstallRevalidateCapture();
  }
});

test('updateProduct stops safely when existing product lookup fails', async () => {
  revalidatedPaths.length = 0;
  fetchCalls.length = 0;
  signedOut = false;
  installRevalidateCapture();
  try {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.includes('/rest/v1/products') && method === 'GET' && url.includes(`id=eq.${encodeURIComponent(PRODUCT_ID)}`)) {
        return new Response(JSON.stringify({ message: 'Lookup failed' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return originalFetch(input, init);
    };

    const { updateProduct } = await import('../../src/lib/admin-products.ts');

    await assert.rejects(
      updateProduct(PRODUCT_ID, formData()),
      /Product not found/,
      'should reject when existing product lookup fails',
    );

    // No writes should have occurred.
    const writes = fetchCalls.filter((c) => c.method !== 'GET');
    assert.equal(writes.length, 0, 'expected no writes when product lookup fails');

    globalThis.fetch = originalFetch;
  } finally {
    uninstallRevalidateCapture();
  }
});
