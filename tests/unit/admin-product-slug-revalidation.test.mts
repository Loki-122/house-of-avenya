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
let existingProductLookupFails = false;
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
const OLD_SLUG = 'old-slug';
const NEW_SLUG = 'new-slug';

const existingProductRow = {
  id: PRODUCT_ID,
  slug: OLD_SLUG,
  name: 'Existing Product',
  category: { name: 'Anarkali Sets', slug: 'anarkali-sets' },
  description: 'Original description',
  price: 2000,
  compare_at_price: null,
  material: 'Original material',
  is_featured: false,
  is_new: true,
  is_active: true,
  created_at: new Date().toISOString(),
};

const sizeRows = [{ id: 'size-1', name: 'M' }];
const colourRows = [{ id: 'color-1', name: 'Pink', hex: '#ffc0cb' }];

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
    if (existingProductLookupFails) {
      return new Response(JSON.stringify({ message: 'Lookup failed' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify([existingProductRow]), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  // Product update PATCH
  if (url.includes('/rest/v1/products') && method === 'PATCH' && url.includes(`id=eq.${encodeURIComponent(PRODUCT_ID)}`)) {
    return new Response(null, { status: 204 });
  }
  // Per-product size map (fetchSizeMap via selection junction)
  if (url.includes('/rest/v1/product_size_selection') && method === 'GET' && url.includes(`product_id=eq.${encodeURIComponent(PRODUCT_ID)}`)) {
    return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  // Per-product colour map (fetchColourMap via selection junction)
  if (url.includes('/rest/v1/product_colour_selection') && method === 'GET' && url.includes(`product_id=eq.${encodeURIComponent(PRODUCT_ID)}`)) {
    return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  // Resolve global size/colour by name (no-op in these tests)
  if (url.includes('/rest/v1/sizes') && method === 'GET') {
    return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (url.includes('/rest/v1/colours') && method === 'GET') {
    return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  // Create global size/colour (not triggered when forms are empty)
  if ((url.includes('/rest/v1/sizes') || url.includes('/rest/v1/colours')) && method === 'POST') {
    return new Response(JSON.stringify([{ id: `global-${fetchCalls.length}` }]), { status: 201, headers: { 'Content-Type': 'application/json' } });
  }
  // Create size/colour selections (idempotent)
  if ((url.includes('/rest/v1/product_size_selection') || url.includes('/rest/v1/product_colour_selection')) && method === 'POST') {
    return new Response(JSON.stringify([]), { status: 201, headers: { 'Content-Type': 'application/json' } });
  }
  // Existing variants
  if (url.includes('/rest/v1/product_variants') && method === 'GET' && url.includes(`product_id=eq.${encodeURIComponent(PRODUCT_ID)}`)) {
    return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  // Variant upsert
  if (url.includes('/rest/v1/product_variants') && method === 'POST') {
    return new Response(JSON.stringify([]), { status: 201, headers: { 'Content-Type': 'application/json' } });
  }
  // Image delete/insert
  if (url.includes('/rest/v1/product_images') && method === 'DELETE') {
    return new Response(null, { status: 204 });
  }
  if (url.includes('/rest/v1/product_images') && method === 'POST') {
    return new Response(JSON.stringify([]), { status: 201, headers: { 'Content-Type': 'application/json' } });
  }
  // Details/care delete/insert
  if ((url.includes('/rest/v1/product_details') || url.includes('/rest/v1/product_care')) && method === 'DELETE') {
    return new Response(null, { status: 204 });
  }
  if ((url.includes('/rest/v1/product_details') || url.includes('/rest/v1/product_care')) && method === 'POST') {
    return new Response(JSON.stringify([]), { status: 201, headers: { 'Content-Type': 'application/json' } });
  }
  return new Response('Unexpected mocked Supabase request', { status: 500 });
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

function formData(slug: string): FormData {
  const form = new FormData();
  form.set('name', 'Test Product');
  form.set('slug', slug);
  form.set('category_id', '');
  form.set('description', 'A test product');
  form.set('price', '4000');
  form.set('compare_at_price', '');
  form.set('material', '');
  form.set('is_featured', 'off');
  form.set('is_new', 'off');
  form.set('is_active', 'on');
  form.set('variants', JSON.stringify([]));
  form.set('globalSizeIds', JSON.stringify(['size-1']));
  form.set('globalColourIds', JSON.stringify(['color-1']));
  form.set('details', JSON.stringify([]));
  form.set('care', JSON.stringify([]));
  form.set('images', JSON.stringify([]));
  return form;
}

test('updateProduct revalidates only the new slug when slug is unchanged', async () => {
  revalidatedPaths.length = 0;
  fetchCalls.length = 0;
  signedOut = false;
  existingProductLookupFails = false;
  installRevalidateCapture();
  try {
    const { updateProduct } = await import('../../src/lib/admin-products.ts');

    await updateProduct(PRODUCT_ID, formData(OLD_SLUG));

    // Old and new slug are the same; should revalidate once (no duplicate).
    const productPathRevalidations = revalidatedPaths.filter((p) => p.startsWith('/products/'));
    assert.equal(productPathRevalidations.length, 1, `expected 1 product path revalidation, got ${productPathRevalidations.length}`);
    assert.ok(productPathRevalidations.includes(`/products/${OLD_SLUG}`), `expected /products/${OLD_SLUG} to be revalidated`);

    // Catalogue-wide routes also revalidated.
    assert.ok(revalidatedPaths.includes('/'), 'expected / to be revalidated');
    assert.ok(revalidatedPaths.includes('/women'), 'expected /women to be revalidated');
    assert.ok(revalidatedPaths.includes('/collections'), 'expected /collections to be revalidated');
    assert.ok(revalidatedPaths.includes('/new-arrivals'), 'expected /new-arrivals to be revalidated');
  } finally {
    uninstallRevalidateCapture();
  }
});

test('updateProduct revalidates both old and new slug when slug changes', async () => {
  revalidatedPaths.length = 0;
  fetchCalls.length = 0;
  signedOut = false;
  existingProductLookupFails = false;
  installRevalidateCapture();
  try {
    const { updateProduct } = await import('../../src/lib/admin-products.ts');

    await updateProduct(PRODUCT_ID, formData(NEW_SLUG));

    // Both old and new slugs must be revalidated.
    assert.ok(revalidatedPaths.includes(`/products/${OLD_SLUG}`), `expected /products/${OLD_SLUG} to be revalidated`);
    assert.ok(revalidatedPaths.includes(`/products/${NEW_SLUG}`), `expected /products/${NEW_SLUG} to be revalidated`);

    // No duplicate revalidation of the same path.
    const oldSlugCount = revalidatedPaths.filter((p) => p === `/products/${OLD_SLUG}`).length;
    const newSlugCount = revalidatedPaths.filter((p) => p === `/products/${NEW_SLUG}`).length;
    assert.equal(oldSlugCount, 1, `expected /products/${OLD_SLUG} revalidated once, got ${oldSlugCount}`);
    assert.equal(newSlugCount, 1, `expected /products/${NEW_SLUG} revalidated once, got ${newSlugCount}`);

    // Catalogue-wide routes also revalidated.
    assert.ok(revalidatedPaths.includes('/'), 'expected / to be revalidated');
    assert.ok(revalidatedPaths.includes('/women'), 'expected /women to be revalidated');
    assert.ok(revalidatedPaths.includes('/collections'), 'expected /collections to be revalidated');
    assert.ok(revalidatedPaths.includes('/new-arrivals'), 'expected /new-arrivals to be revalidated');
  } finally {
    uninstallRevalidateCapture();
  }
});

test('updateProduct does not revalidate any routes when the database update fails', async () => {
  revalidatedPaths.length = 0;
  fetchCalls.length = 0;
  signedOut = false;
  existingProductLookupFails = false;
  installRevalidateCapture();
  try {
    // Make the PATCH fail.
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'PATCH' && url.includes('/rest/v1/products') && url.includes(`id=eq.${encodeURIComponent(PRODUCT_ID)}`)) {
        return new Response(JSON.stringify({ message: 'Update failed' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      // Global size/colour resolution + selection junctions (new admin flow)
      if (url.includes('/rest/v1/product_size_selection') && method === 'GET') {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/rest/v1/product_colour_selection') && method === 'GET') {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/rest/v1/sizes') && method === 'GET') {
        return new Response(JSON.stringify([{ id: EXISTING_SIZE_ID, name: 'M' }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/rest/v1/colours') && method === 'GET') {
        return new Response(JSON.stringify([{ id: EXISTING_COLOUR_ID, name: 'Pink' }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if ((url.includes('/rest/v1/product_size_selection') || url.includes('/rest/v1/product_colour_selection')) && method === 'POST') {
        return new Response(JSON.stringify([]), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      if ((url.includes('/rest/v1/sizes') || url.includes('/rest/v1/colours')) && method === 'POST') {
        return new Response(JSON.stringify([{ id: `global-${fetchCalls.length}` }]), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      return originalFetch(input, init);
    };

    const { updateProduct } = await import('../../src/lib/admin-products.ts');

    await assert.rejects(
      updateProduct(PRODUCT_ID, formData(NEW_SLUG)),
      /Update failed/,
      'should reject when the database update fails',
    );

    // No revalidation should have occurred since the update failed before
    // reaching the revalidation block.
    assert.equal(revalidatedPaths.length, 0, 'expected no revalidations when update fails');

    globalThis.fetch = originalFetch;
  } finally {
    uninstallRevalidateCapture();
  }
});

test('updateProduct stops safely when existing product lookup fails', async () => {
  revalidatedPaths.length = 0;
  fetchCalls.length = 0;
  signedOut = false;
  existingProductLookupFails = true;
  installRevalidateCapture();
  try {
    const { updateProduct } = await import('../../src/lib/admin-products.ts');

    await assert.rejects(
      updateProduct(PRODUCT_ID, formData(NEW_SLUG)),
      /Product not found/,
      'should reject when existing product lookup fails',
    );

    // No revalidation should have occurred since we never reached the update.
    assert.equal(revalidatedPaths.length, 0, 'expected no revalidations when product lookup fails');
  } finally {
    uninstallRevalidateCapture();
  }
});

test('updateProduct revalidates catalogue-wide routes when slug is unchanged', async () => {
  revalidatedPaths.length = 0;
  fetchCalls.length = 0;
  signedOut = false;
  existingProductLookupFails = false;
  installRevalidateCapture();
  try {
    const { updateProduct } = await import('../../src/lib/admin-products.ts');

    await updateProduct(PRODUCT_ID, formData(OLD_SLUG));

    const catalogueRoutes = ['/', '/women', '/collections', '/new-arrivals'];
    for (const route of catalogueRoutes) {
      assert.ok(revalidatedPaths.includes(route), `expected ${route} to be revalidated`);
    }
  } finally {
    uninstallRevalidateCapture();
  }
});

// ---------------------------------------------------------------------------
// SKU collision check during updateProduct
// ---------------------------------------------------------------------------

function formDataWithVariants(slug: string, variants: Array<{ size: string; color: string; stock: number; sku: string }>): FormData {
  const form = new FormData();
  form.set('name', 'Test Product');
  form.set('slug', slug);
  form.set('category_id', '');
  form.set('description', 'A test product');
  form.set('price', '4000');
  form.set('compare_at_price', '');
  form.set('material', '');
  form.set('is_featured', 'off');
  form.set('is_new', 'off');
  form.set('is_active', 'on');
  form.set('variants', JSON.stringify(variants));
  form.set('globalSizeIds', JSON.stringify(['size-1']));
  form.set('globalColourIds', JSON.stringify(['color-1']));
  form.set('details', JSON.stringify([]));
  form.set('care', JSON.stringify([]));
  form.set('images', JSON.stringify([]));
  return form;
}

test('updateProduct SKU check passes when variant SKU belongs to same product with same size+color', async () => {
  revalidatedPaths.length = 0;
  fetchCalls.length = 0;
  signedOut = false;
  existingProductLookupFails = false;
  installRevalidateCapture();
  try {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;

      if (url === `${SUPABASE_URL}/auth/v1/user`) {
        return new Response(JSON.stringify({ id: USER_ID, email: 'admin@example.invalid' }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/rest/v1/profiles')) {
        return new Response(JSON.stringify([{ id: USER_ID, email: 'admin@example.invalid', full_name: 'Admin', phone: null, role: 'admin' }]), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      // getAdminProductById
      if (url.includes('/rest/v1/products') && method === 'GET' && url.includes(`id=eq.${encodeURIComponent(PRODUCT_ID)}`)) {
        return new Response(JSON.stringify([existingProductRow]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      // Product update PATCH
      if (url.includes('/rest/v1/products') && method === 'PATCH' && url.includes(`id=eq.${encodeURIComponent(PRODUCT_ID)}`)) {
        return new Response(null, { status: 204 });
      }
      // Per-product size map
      if (url.includes('/rest/v1/product_sizes') && method === 'GET' && url.includes(`product_id=eq.${encodeURIComponent(PRODUCT_ID)}`)) {
        return new Response(JSON.stringify(sizeRows), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      // Per-product colour map
      if (url.includes('/rest/v1/product_colors') && method === 'GET' && url.includes(`product_id=eq.${encodeURIComponent(PRODUCT_ID)}`)) {
        return new Response(JSON.stringify(colourRows), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      // Existing variants — returns a variant with size/color relations (single objects, not arrays)
      if (url.includes('/rest/v1/product_variants') && method === 'GET' && url.includes(`product_id=eq.${encodeURIComponent(PRODUCT_ID)}`) && !url.includes('sku=')) {
        return new Response(JSON.stringify([{
          id: 'variant-1',
          product_id: PRODUCT_ID,
          size_id: 'size-1',
          color_id: 'color-1',
          stock: 10,
          sku: 'TEST-SKU-1',
          size: { name: 'M' },
          color: { name: 'Pink' },
        }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      // SKU collision query — returns the same variant (same product, same size+color)
      if (url.includes('/rest/v1/product_variants') && method === 'GET' && url.includes('sku=in.')) {
        return new Response(JSON.stringify([{
          id: 'variant-1',
          product_id: PRODUCT_ID,
          sku: 'TEST-SKU-1',
          size: { name: 'M' },
          color: { name: 'Pink' },
        }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      // Variant delete/upsert
      if (url.includes('/rest/v1/product_variants') && method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      if (url.includes('/rest/v1/product_variants') && method === 'POST') {
        return new Response(JSON.stringify([]), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      // Image/delete/care
      if ((url.includes('/rest/v1/product_images') || url.includes('/rest/v1/product_details') || url.includes('/rest/v1/product_care')) && method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      if ((url.includes('/rest/v1/product_images') || url.includes('/rest/v1/product_details') || url.includes('/rest/v1/product_care')) && method === 'POST') {
        return new Response(JSON.stringify([]), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      // Global size/colour resolution + selection junctions (new admin flow)
      if (url.includes('/rest/v1/product_size_selection') && method === 'GET') {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/rest/v1/product_colour_selection') && method === 'GET') {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/rest/v1/sizes') && method === 'GET') {
        return new Response(JSON.stringify([{ id: 'size-1', name: 'M' }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/rest/v1/colours') && method === 'GET') {
        return new Response(JSON.stringify([{ id: 'color-1', name: 'Pink' }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if ((url.includes('/rest/v1/product_size_selection') || url.includes('/rest/v1/product_colour_selection')) && method === 'POST') {
        return new Response(JSON.stringify([]), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      if ((url.includes('/rest/v1/sizes') || url.includes('/rest/v1/colours')) && method === 'POST') {
        return new Response(JSON.stringify([{ id: `global-${fetchCalls.length}` }]), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      return originalFetch(input, init);
    };

    const { updateProduct } = await import('../../src/lib/admin-products.ts');

    await updateProduct(PRODUCT_ID, formDataWithVariants(OLD_SLUG, [
      { size: 'M', color: 'Pink', stock: 10, sku: 'TEST-SKU-1' },
    ]));

    // Should not throw — SKU belongs to same product with same size+color.
    assert.ok(true, 'updateProduct should succeed when SKU matches existing variant');

    globalThis.fetch = originalFetch;
  } finally {
    uninstallRevalidateCapture();
  }
});

test('updateProduct SKU check fails when variant SKU belongs to different product', async () => {
  revalidatedPaths.length = 0;
  fetchCalls.length = 0;
  signedOut = false;
  existingProductLookupFails = false;
  installRevalidateCapture();
  try {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url === `${SUPABASE_URL}/auth/v1/user`) {
        return new Response(JSON.stringify({ id: USER_ID, email: 'admin@example.invalid' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/rest/v1/profiles')) {
        return new Response(JSON.stringify([{ id: USER_ID, email: 'admin@example.invalid', full_name: 'Admin', phone: null, role: 'admin' }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/rest/v1/products') && method === 'GET' && url.includes(`id=eq.${encodeURIComponent(PRODUCT_ID)}`)) {
        return new Response(JSON.stringify([existingProductRow]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/rest/v1/products') && method === 'PATCH' && url.includes(`id=eq.${encodeURIComponent(PRODUCT_ID)}`)) {
        return new Response(null, { status: 204 });
      }
      if (url.includes('/rest/v1/product_sizes') && method === 'GET' && url.includes(`product_id=eq.${encodeURIComponent(PRODUCT_ID)}`)) {
        return new Response(JSON.stringify(sizeRows), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/rest/v1/product_colors') && method === 'GET' && url.includes(`product_id=eq.${encodeURIComponent(PRODUCT_ID)}`)) {
        return new Response(JSON.stringify(colourRows), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/rest/v1/product_variants') && method === 'GET' && url.includes(`product_id=eq.${encodeURIComponent(PRODUCT_ID)}`) && !url.includes('sku=')) {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      // SKU collision query — returns variant belonging to a DIFFERENT product
      if (url.includes('/rest/v1/product_variants') && method === 'GET' && url.includes('sku=in.')) {
        return new Response(JSON.stringify([{
          id: 'variant-other',
          product_id: 'other-product-id',
          sku: 'DUPLICATE-SKU',
          size: { name: 'M' },
          color: { name: 'Pink' },
        }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/rest/v1/product_variants') && method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      if (url.includes('/rest/v1/product_variants') && method === 'POST') {
        return new Response(JSON.stringify([]), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      if ((url.includes('/rest/v1/product_images') || url.includes('/rest/v1/product_details') || url.includes('/rest/v1/product_care')) && method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      if ((url.includes('/rest/v1/product_images') || url.includes('/rest/v1/product_details') || url.includes('/rest/v1/product_care')) && method === 'POST') {
        return new Response(JSON.stringify([]), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      // Global size/colour resolution + selection junctions (new admin flow)
      if (url.includes('/rest/v1/product_size_selection') && method === 'GET') {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/rest/v1/product_colour_selection') && method === 'GET') {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/rest/v1/sizes') && method === 'GET') {
        return new Response(JSON.stringify([{ id: 'size-1', name: 'M' }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/rest/v1/colours') && method === 'GET') {
        return new Response(JSON.stringify([{ id: 'color-1', name: 'Pink' }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if ((url.includes('/rest/v1/product_size_selection') || url.includes('/rest/v1/product_colour_selection')) && method === 'POST') {
        return new Response(JSON.stringify([]), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      if ((url.includes('/rest/v1/sizes') || url.includes('/rest/v1/colours')) && method === 'POST') {
        return new Response(JSON.stringify([{ id: `global-${fetchCalls.length}` }]), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('Unexpected mocked Supabase request', { status: 500 });
    };

    const { updateProduct } = await import('../../src/lib/admin-products.ts');

    await assert.rejects(
      updateProduct(PRODUCT_ID, formDataWithVariants(OLD_SLUG, [
        { size: 'M', color: 'Pink', stock: 10, sku: 'DUPLICATE-SKU' },
      ])),
      /Duplicate SKU: DUPLICATE-SKU/,
      'should reject when SKU belongs to a different product',
    );

    globalThis.fetch = originalFetch;
  } finally {
    uninstallRevalidateCapture();
  }
});

test('updateProduct SKU check fails when same SKU exists for different size+color in same product', async () => {
  revalidatedPaths.length = 0;
  fetchCalls.length = 0;
  signedOut = false;
  existingProductLookupFails = false;
  installRevalidateCapture();
  try {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url === `${SUPABASE_URL}/auth/v1/user`) {
        return new Response(JSON.stringify({ id: USER_ID, email: 'admin@example.invalid' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/rest/v1/profiles')) {
        return new Response(JSON.stringify([{ id: USER_ID, email: 'admin@example.invalid', full_name: 'Admin', phone: null, role: 'admin' }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/rest/v1/products') && method === 'GET' && url.includes(`id=eq.${encodeURIComponent(PRODUCT_ID)}`)) {
        return new Response(JSON.stringify([existingProductRow]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/rest/v1/products') && method === 'PATCH' && url.includes(`id=eq.${encodeURIComponent(PRODUCT_ID)}`)) {
        return new Response(null, { status: 204 });
      }
      if (url.includes('/rest/v1/product_sizes') && method === 'GET' && url.includes(`product_id=eq.${encodeURIComponent(PRODUCT_ID)}`)) {
        return new Response(JSON.stringify(sizeRows), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/rest/v1/product_colors') && method === 'GET' && url.includes(`product_id=eq.${encodeURIComponent(PRODUCT_ID)}`)) {
        return new Response(JSON.stringify(colourRows), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/rest/v1/product_variants') && method === 'GET' && url.includes(`product_id=eq.${encodeURIComponent(PRODUCT_ID)}`) && !url.includes('sku=')) {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      // SKU collision query — returns variant with same product but DIFFERENT size+color
      if (url.includes('/rest/v1/product_variants') && method === 'GET' && url.includes('sku=in.')) {
        return new Response(JSON.stringify([{
          id: 'variant-2',
          product_id: PRODUCT_ID,
          sku: 'DUPLICATE-SKU-2',
          size: { name: 'L' },
          color: { name: 'Pink' },
        }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/rest/v1/product_variants') && method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      if (url.includes('/rest/v1/product_variants') && method === 'POST') {
        return new Response(JSON.stringify([]), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      if ((url.includes('/rest/v1/product_images') || url.includes('/rest/v1/product_details') || url.includes('/rest/v1/product_care')) && method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      if ((url.includes('/rest/v1/product_images') || url.includes('/rest/v1/product_details') || url.includes('/rest/v1/product_care')) && method === 'POST') {
        return new Response(JSON.stringify([]), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      // Global size/colour resolution + selection junctions (new admin flow)
      if (url.includes('/rest/v1/product_size_selection') && method === 'GET') {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/rest/v1/product_colour_selection') && method === 'GET') {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/rest/v1/sizes') && method === 'GET') {
        return new Response(JSON.stringify([{ id: 'size-1', name: 'M' }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/rest/v1/colours') && method === 'GET') {
        return new Response(JSON.stringify([{ id: 'color-1', name: 'Pink' }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if ((url.includes('/rest/v1/product_size_selection') || url.includes('/rest/v1/product_colour_selection')) && method === 'POST') {
        return new Response(JSON.stringify([]), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      if ((url.includes('/rest/v1/sizes') || url.includes('/rest/v1/colours')) && method === 'POST') {
        return new Response(JSON.stringify([{ id: `global-${fetchCalls.length}` }]), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('Unexpected mocked Supabase request', { status: 500 });
    };

    const { updateProduct } = await import('../../src/lib/admin-products.ts');

    await assert.rejects(
      updateProduct(PRODUCT_ID, formDataWithVariants(OLD_SLUG, [
        { size: 'M', color: 'Pink', stock: 10, sku: 'DUPLICATE-SKU-2' },
      ])),
      /Duplicate SKU: DUPLICATE-SKU-2/,
      'should reject when same SKU exists for different size+color in same product',
    );

    globalThis.fetch = originalFetch;
  } finally {
    uninstallRevalidateCapture();
  }
});
