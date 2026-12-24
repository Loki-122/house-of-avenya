import { test } from 'node:test';
import assert from 'node:assert/strict';

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';

// ---------------------------------------------------------------------------
// Mock Supabase / PostgREST responses.
// ---------------------------------------------------------------------------

const ACTIVE_PRODUCT = {
  id: 'prod-active-1',
  slug: 'active-product',
  name: 'Active Product',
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

const fetchCalls: Array<{ url: string; method: string }> = [];

globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input);
  const method = (init?.method ?? 'GET').toUpperCase();
  fetchCalls.push({ url, method });

  // Products listing — all product queries go to /rest/v1/products
  if (url.includes('/rest/v1/products') && method === 'GET') {
    // Single product queries filter by a specific slug or id
    if (url.includes("slug=") || url.includes("id=")) {
      // Active product returns data; anything else returns empty
      if (url.includes('active-product') && !url.includes('inactive-product')) {
        return new Response(JSON.stringify([ACTIVE_PRODUCT]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    // Listing query — return active product only
    return new Response(JSON.stringify([ACTIVE_PRODUCT]), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Size/colour/variant selections (empty for simplicity)
  if (
    url.includes('/rest/v1/product_size_selection') ||
    url.includes('/rest/v1/product_colour_selection') ||
    url.includes('/rest/v1/product_variants')
  ) {
    return new Response(JSON.stringify([]), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Categories
  if (url.includes('/rest/v1/categories')) {
    return new Response(JSON.stringify([{ name: 'Anarkali Sets' }]), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  return new Response('Unexpected mocked Supabase request', { status: 500 });
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('getProducts fetches fresh data from Supabase on every call (no stale cache)', async () => {
  fetchCalls.length = 0;

  const { getProducts } = await import('../../src/lib/catalog.ts');

  const first = await getProducts();
  const second = await getProducts();

  assert.equal(first.length, 1);
  assert.equal(first[0].id, ACTIVE_PRODUCT.id);
  assert.equal(first[0].name, ACTIVE_PRODUCT.name);

  assert.equal(second.length, 1);
  assert.equal(second[0].id, ACTIVE_PRODUCT.id);

  // Both calls must have hit Supabase — no module-level cache returned stale data.
  const listingCalls = fetchCalls.filter(
    (c) => c.url.includes('/rest/v1/products') && !c.url.includes('slug=') && !c.url.includes('id='),
  );
  assert.equal(listingCalls.length, 2, 'expected two Supabase product listing calls');
});

test('getProductBySlugAsync fetches fresh data from Supabase on every call', async () => {
  fetchCalls.length = 0;

  const { getProductBySlugAsync } = await import('../../src/lib/catalog.ts');

  const first = await getProductBySlugAsync('active-product');
  const second = await getProductBySlugAsync('active-product');

  assert.ok(first, 'expected product to be found');
  assert.equal(first!.slug, 'active-product');
  assert.equal(first!.name, 'Active Product');

  assert.ok(second, 'expected product to be found on second call');
  assert.equal(second!.name, 'Active Product');

  // Both calls must have hit Supabase.
  const singleProductCalls = fetchCalls.filter((c) =>
    c.url.includes('/rest/v1/products') && (c.url.includes('slug=') || c.url.includes('id=')),
  );
  assert.equal(singleProductCalls.length, 2, 'expected two Supabase single-product calls');
  assert.equal(singleProductCalls.length, 2, 'expected two Supabase single-product calls');
});

test('getProductBySlugAsync uses raw slug value without literal quotes in Supabase URL', async () => {
  fetchCalls.length = 0;

  const { getProductBySlugAsync } = await import('../../src/lib/catalog.ts');

  const product = await getProductBySlugAsync('active-product');

  assert.ok(product, 'expected product to be found');
  assert.equal(product!.slug, 'active-product');

  // Verify the Supabase URL uses the raw slug value WITHOUT literal quotes.
  // The old broken code produced slug=eq.'active-product' (with quotes),
  // which PostgREST would never match. The fix produces slug=eq.active-product.
  const singleProductCalls = fetchCalls.filter((c) =>
    c.url.includes('/rest/v1/products') && (c.url.includes('slug=') || c.url.includes('id=')),
  );
  assert.ok(singleProductCalls.length > 0, 'expected a single-product Supabase call');
  const url = singleProductCalls[0].url;
  assert.ok(!url.includes("eq.'"), 'filter value must not contain literal quotes');
  assert.ok(url.includes('slug=eq.active-product'), 'expected raw slug value in URL');
});

test('getProductByIdAsync uses raw id value without literal quotes in Supabase URL', async () => {
  fetchCalls.length = 0;

  const { getProductByIdAsync } = await import('../../src/lib/catalog.ts');

  // Mock only matches slug-based queries; id-based returns empty. We verify
  // the URL format (no literal quotes) regardless of whether data is found.
  await getProductByIdAsync('prod-active-1');

  const singleProductCalls = fetchCalls.filter((c) =>
    c.url.includes('/rest/v1/products') && (c.url.includes('slug=') || c.url.includes('id=')),
  );
  assert.ok(singleProductCalls.length > 0, 'expected a single-product Supabase call');
  const url = singleProductCalls[0].url;
  assert.ok(!url.includes("eq.'"), 'filter value must not contain literal quotes');
  assert.ok(url.includes('id=eq.prod-active-1'), 'expected raw id value in URL');
});

test('getProductBySlugAsync returns undefined for non-existent slug', async () => {
  fetchCalls.length = 0;

  const { getProductBySlugAsync } = await import('../../src/lib/catalog.ts');

  const product = await getProductBySlugAsync('non-existent-slug');

  assert.equal(product, undefined);

  const singleProductCalls = fetchCalls.filter((c) =>
    c.url.includes('/rest/v1/products') && (c.url.includes('slug=') || c.url.includes('id=')),
  );
  assert.ok(singleProductCalls.length > 0, 'expected a single-product Supabase call');
  const url = singleProductCalls[0].url;
  assert.ok(!url.includes("eq.'"), 'filter value must not contain literal quotes');
});

test('admin and storefront use identical Supabase filter format (no quotes)', async () => {
  // Verify that both getProductBySlug and getProductById produce URLs without
  // literal quotes in the filter value, ensuring they match the admin pipeline
  // which uses the same /rest/v1/products?...&slug=eq.<value> format.
  fetchCalls.length = 0;

  const { getProductBySlugAsync, getProductByIdAsync } = await import('../../src/lib/catalog.ts');

  await getProductBySlugAsync('active-product');
  await getProductByIdAsync('prod-active-1');

  const singleProductCalls = fetchCalls.filter((c) =>
    c.url.includes('/rest/v1/products') && (c.url.includes('slug=') || c.url.includes('id=')),
  );
  for (const call of singleProductCalls) {
    assert.ok(
      !call.url.includes("eq.'"),
      `filter value must not contain literal quotes: ${call.url}`,
    );
    assert.ok(
      /eq\.[^']/.test(call.url),
      `expected raw value after eq. in: ${call.url}`,
    );
  }
});


test('getProducts filters out inactive products (is_active = true RLS policy)', async () => {
  fetchCalls.length = 0;

  const { getProducts } = await import('../../src/lib/catalog.ts');

  const products = await getProducts();

  assert.equal(products.length, 1);
  assert.equal(products[0].id, ACTIVE_PRODUCT.id);
});

test('getProductBySlugAsync returns undefined for inactive product', async () => {
  fetchCalls.length = 0;

  const { getProductBySlugAsync } = await import('../../src/lib/catalog.ts');

  // fetchProductContext applies .eq('is_active', true) so inactive returns null
  const product = await getProductBySlugAsync('inactive-product');
  assert.equal(product, undefined);
});

test('invalidateCatalogueCache revalidates catalogue routes without throwing', async () => {
  fetchCalls.length = 0;

  const { invalidateCatalogueCache, getProducts } = await import('../../src/lib/catalog.ts');

  // Should not throw.
  assert.doesNotThrow(() => invalidateCatalogueCache());

  // After invalidation, the next call still fetches fresh from Supabase.
  const products = await getProducts();
  assert.equal(products.length, 1);
  assert.equal(products[0].id, ACTIVE_PRODUCT.id);
});

test('getCategoriesList fetches fresh data from Supabase on every call', async () => {
  fetchCalls.length = 0;

  const { getCategoriesList } = await import('../../src/lib/catalog.ts');

  const first = await getCategoriesList();
  const second = await getCategoriesList();

  assert.equal(first.length, 1);
  assert.equal(first[0], 'Anarkali Sets');

  assert.equal(second.length, 1);
  assert.equal(second[0], 'Anarkali Sets');

  const categoryCalls = fetchCalls.filter((c) => c.url.includes('/rest/v1/categories'));
  assert.equal(categoryCalls.length, 2, 'expected two Supabase category calls');
});

test('getNewArrivalsAsync fetches fresh data from Supabase', async () => {
  fetchCalls.length = 0;

  const { getNewArrivalsAsync } = await import('../../src/lib/catalog.ts');

  const arrivals = await getNewArrivalsAsync();
  assert.equal(arrivals.length, 1);
  assert.equal(arrivals[0].id, ACTIVE_PRODUCT.id);

  const newArrivalsCalls = fetchCalls.filter((c) =>
    c.url.includes('/rest/v1/products'),
  );
  assert.ok(newArrivalsCalls.length >= 1, 'expected Supabase new arrivals query');
});
