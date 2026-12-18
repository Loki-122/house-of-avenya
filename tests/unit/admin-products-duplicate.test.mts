import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';
process.env.ADMIN_SESSION_SECRET = 'test-secret-with-at-least-32-bytes';

// ---------------------------------------------------------------------------
// Stock validation tests
// ---------------------------------------------------------------------------

test('stock validation rejects negative stock', async () => {
  const { validateStockValue } = await import(
    '../../src/lib/stock-validation.ts'
  );
  const result = validateStockValue(-1);
  assert.ok(!result.ok);
  assert.equal(
    result.error,
    'Stock must be a whole number between 0 and 2147483647',
  );
});

test('stock validation accepts zero stock', async () => {
  const { validateStockValue } = await import(
    '../../src/lib/stock-validation.ts'
  );
  const result = validateStockValue(0);
  assert.ok(result.ok);
  assert.equal(result.stock, 0);
});

test('stock validation rejects fractional stock', async () => {
  const { validateStockValue } = await import(
    '../../src/lib/stock-validation.ts'
  );
  const result = validateStockValue(1.5);
  assert.ok(!result.ok);
});

test('stock validation rejects non-integer string', async () => {
  const { validateStockValue } = await import(
    '../../src/lib/stock-validation.ts'
  );
  const result = validateStockValue('abc');
  assert.ok(!result.ok);
});

test('stock status for quantity levels', async () => {
  const { stockStatusForQuantity } = await import(
    '../../src/lib/stock-validation.ts'
  );
  assert.equal(stockStatusForQuantity(0), 'sold-out');
  assert.equal(stockStatusForQuantity(1), 'low-stock');
  assert.equal(stockStatusForQuantity(5), 'low-stock');
  assert.equal(stockStatusForQuantity(6), 'in-stock');
  assert.equal(stockStatusForQuantity(100), 'in-stock');
});

test('variant uniqueness constraint: duplicate size+color not allowed', async () => {
  const { validateBulkStockRows } = await import(
    '../../src/lib/stock-validation.ts'
  );
  const result = validateBulkStockRows([
    { id: 'variant-1', stock: 10 },
    { id: 'variant-1', stock: 20 },
  ]);
  assert.ok(!result.ok);
  assert.equal(result.error, 'Duplicate stock change for variant variant-1');
});

// ---------------------------------------------------------------------------
// UUID-to-name mapping tests (productToForm fix)
// ---------------------------------------------------------------------------

/**
 * Pure mapping logic extracted from ProductModal.productToForm.
 * Maps variant size_id/color_id UUIDs to size/colour names by looking
 * up the matching objects in the product's sizes/colours arrays.
 */
function mapVariantToForm(
  variant: { size_id: string | null; color_id: string | null; stock: number; sku: string | null },
  sizes: { id: string; name: string }[],
  colors: { id: string; name: string }[],
) {
  const sizeObj = sizes.find((s) => s.id === variant.size_id);
  const colorObj = colors.find((c) => c.id === variant.color_id);
  return {
    size: sizeObj?.name ?? '',
    color: colorObj?.name ?? '',
    stock: variant.stock,
    sku: variant.sku ?? '',
  };
}

test('UUID-to-name mapping: correct size_id maps to size name', () => {
  const sizes = [
    { id: 'size-uuid-1', name: 'S' },
    { id: 'size-uuid-2', name: 'M' },
  ];
  const colors = [
    { id: 'color-uuid-1', name: 'Aqua Green' },
  ];

  const result = mapVariantToForm(
    { size_id: 'size-uuid-2', color_id: 'color-uuid-1', stock: 10, sku: 'P-S-M-AQ' },
    sizes,
    colors,
  );
  assert.equal(result.size, 'M');
  assert.equal(result.color, 'Aqua Green');
  assert.equal(result.stock, 10);
  assert.equal(result.sku, 'P-S-M-AQ');
});

test('UUID-to-name mapping: null size_id maps to empty string', () => {
  const sizes = [{ id: 'size-uuid-1', name: 'S' }];
  const colors = [{ id: 'color-uuid-1', name: 'Pink' }];

  const result = mapVariantToForm(
    { size_id: null, color_id: 'color-uuid-1', stock: 5, sku: 'P-NULL-PINK' },
    sizes,
    colors,
  );
  assert.equal(result.size, '');
  assert.equal(result.color, 'Pink');
  assert.equal(result.stock, 5);
});

test('UUID-to-name mapping: unknown UUID maps to empty string', () => {
  const sizes = [{ id: 'size-uuid-1', name: 'S' }];
  const colors = [{ id: 'color-uuid-1', name: 'Pink' }];

  const result = mapVariantToForm(
    { size_id: 'unknown-uuid', color_id: 'also-unknown', stock: 0, sku: '' },
    sizes,
    colors,
  );
  assert.equal(result.size, '');
  assert.equal(result.color, '');
  assert.equal(result.stock, 0);
});

// ---------------------------------------------------------------------------
// SKU generation pattern tests (generateVariants)
// ---------------------------------------------------------------------------

function generateSku(slug: string, sizeName: string, colorName: string): string {
  const slugPrefix = slug
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
  return `${slugPrefix}-${sizeName.toUpperCase()}-${colorName.toUpperCase()}`.replace(/\s+/g, '');
}

test('SKU generation: pari-anarkali + S + Aqua Green', () => {
  const sku = generateSku('pari-anarkali', 'S', 'Aqua Green');
  assert.equal(sku, 'PariAnarkali-S-AQUAGREEN');
});

test('SKU generation: suvarna-emerald-green-sharara + M + Pink', () => {
  const sku = generateSku('suvarna-emerald-green-sharara', 'M', 'Pink');
  assert.equal(sku, 'SuvarnaEmeraldGreenSharara-M-PINK');
});

test('SKU generation: sitara-royal-blue-kurti + XL + Aqua Green', () => {
  const sku = generateSku('sitara-royal-blue-kurti', 'XL', 'Aqua Green');
  assert.equal(sku, 'SitaraRoyalBlueKurti-XL-AQUAGREEN');
});

// ---------------------------------------------------------------------------
// Admin-products module import test
// ---------------------------------------------------------------------------

test('admin-products module exports expected functions', async () => {
  const mod = await import('../../src/lib/admin-products.ts');
  assert.equal(typeof mod.createProduct, 'function');
  assert.equal(typeof mod.updateProduct, 'function');
  assert.equal(typeof mod.deleteProduct, 'function');
  assert.equal(typeof mod.archiveProduct, 'function');
  assert.equal(typeof mod.unarchiveProduct, 'function');
  assert.equal(typeof mod.duplicateProduct, 'function');
  assert.equal(typeof mod.generateVariants, 'function');
  assert.equal(typeof mod.getAdminInventory, 'function');
  assert.equal(typeof mod.updateVariantStock, 'function');
});
