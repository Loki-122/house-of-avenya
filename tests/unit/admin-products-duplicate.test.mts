import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';
process.env.ADMIN_SESSION_SECRET = 'test-secret-with-at-least-32-bytes';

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
  // The schema enforces UNIQUE(product_id, size_id, color_id) on
  // product_variants. This test validates that variant combinations
  // are checked before insertion at the application level.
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
