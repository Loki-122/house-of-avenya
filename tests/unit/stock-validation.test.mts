import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  getVariantStock,
  parseStockInput,
  stockStatusForQuantity,
  validateBulkStockRows,
  validateStockValue,
  type VariantStockEntry,
} from '../../src/lib/stock-validation.ts';

test('validateStockValue accepts zero and positive integers', () => {
  assert.deepEqual(validateStockValue(0), { ok: true, stock: 0 });
  assert.deepEqual(validateStockValue(7), { ok: true, stock: 7 });
});

test('validateStockValue rejects negative, fractional, NaN and non-numbers', () => {
  for (const value of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '3', null, undefined]) {
    assert.equal(validateStockValue(value).ok, false, String(value));
  }
});

test('parseStockInput accepts digit strings only', () => {
  assert.deepEqual(parseStockInput('0'), { ok: true, stock: 0 });
  assert.deepEqual(parseStockInput(' 12 '), { ok: true, stock: 12 });
  assert.deepEqual(parseStockInput(4), { ok: true, stock: 4 });
  for (const value of ['', ' ', '-1', '2.5', 'abc', '2abc', '1e3']) {
    assert.equal(parseStockInput(value).ok, false, JSON.stringify(value));
  }
});

test('validateBulkStockRows normalizes, rejects duplicates and invalid stock', () => {
  assert.deepEqual(validateBulkStockRows([{ id: ' a ', stock: 3 }]), {
    ok: true,
    rows: [{ id: 'a', stock: 3 }],
  });
  assert.equal(validateBulkStockRows([]).ok, false);
  assert.equal(validateBulkStockRows([{ id: 'a', stock: -1 }]).ok, false);
  assert.equal(validateBulkStockRows([{ id: 'a', stock: Number.NaN }]).ok, false);
  assert.equal(validateBulkStockRows([{ id: 'a', stock: 1 }, { id: 'a', stock: 2 }]).ok, false);
  assert.equal(validateBulkStockRows([{ id: '', stock: 1 }]).ok, false);
});

const variantStock: VariantStockEntry[] = [
  { size: 'S', color: 'Red', stock: 0 },
  { size: 'M', color: 'Red', stock: 3 },
];

test('getVariantStock returns per-variant stock and 0 for unknown combinations', () => {
  assert.equal(getVariantStock(variantStock, 'S', 'Red'), 0);
  assert.equal(getVariantStock(variantStock, 'M', 'Red'), 3);
  assert.equal(getVariantStock(variantStock, 'L', 'Red'), 0);
});

test('getVariantStock returns null when variant stock is unknown', () => {
  assert.equal(getVariantStock(undefined, 'S', 'Red'), null);
  assert.equal(getVariantStock([], 'S', 'Red'), null);
});

test('stockStatusForQuantity mirrors storefront thresholds', () => {
  assert.equal(stockStatusForQuantity(0), 'sold-out');
  assert.equal(stockStatusForQuantity(5), 'low-stock');
  assert.equal(stockStatusForQuantity(6), 'in-stock');
});
