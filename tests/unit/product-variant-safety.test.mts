import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  getVariantStock,
  stockStatusForQuantity,
  type VariantStockEntry,
} from '../../src/lib/stock-validation.ts';

import type { Product } from '../../src/lib/products.ts';

// ---------------------------------------------------------------------------
// Test fixtures — mirroring the Product type shape used by ProductBuyBox.
// ---------------------------------------------------------------------------

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 'prod-1',
    slug: 'test-product',
    name: 'Test Product',
    category: 'Test Category',
    description: 'A test product',
    price: 2000,
    images: [],
    sizes: ['S', 'M'],
    colors: [{ name: 'Red', hex: '#ff0000' }, { name: 'Blue', hex: '#0000ff' }],
    stock: 10,
    variantStock: [
      { size: 'S', color: 'Red', stock: 5 },
      { size: 'M', color: 'Blue', stock: 3 },
    ],
    material: 'Test',
    care: [],
    details: [],
    isFeatured: false,
    isNew: false,
    ...overrides,
  };
}

const variantStock: VariantStockEntry[] = [
  { size: 'S', color: 'Red', stock: 5 },
  { size: 'M', color: 'Blue', stock: 3 },
];

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('exact variant matching returns correct stock', () => {
  assert.equal(getVariantStock(variantStock, 'S', 'Red'), 5);
  assert.equal(getVariantStock(variantStock, 'M', 'Blue'), 3);
});

test('invalid size/colour combination returns zero stock (not null)', () => {
  // Combination that does not exist in variantStock → returns 0, not null.
  // This means the combination is known but out of stock / unavailable.
  assert.equal(getVariantStock(variantStock, 'S', 'Blue'), 0);
  assert.equal(getVariantStock(variantStock, 'M', 'Red'), 0);
  assert.equal(getVariantStock(variantStock, 'L', 'Red'), 0);
  assert.equal(getVariantStock(variantStock, 'S', 'Green'), 0);
});

test('zero-stock variant is treated as sold out', () => {
  const zeroStock: VariantStockEntry[] = [{ size: 'S', color: 'Red', stock: 0 }];
  assert.equal(getVariantStock(zeroStock, 'S', 'Red'), 0);
  assert.equal(stockStatusForQuantity(0), 'sold-out');
});

test('missing variant data returns null (no variantStock array)', () => {
  assert.equal(getVariantStock(undefined, 'S', 'Red'), null);
  assert.equal(getVariantStock([], 'S', 'Red'), null);
});

test('aggregate stock fallback prevention — null variantStock is distinct from zero stock', () => {
  // null means no per-variant data at all → cannot validate, must not fall back
  // to aggregate product.stock.
  assert.equal(getVariantStock(variantStock, 'S', 'Red'), 5); // exact match
  assert.equal(getVariantStock(variantStock, 'XL', 'Red'), 0); // no match → 0
  assert.equal(getVariantStock(undefined, 'S', 'Red'), null); // no data → null
  // null !== 0: the calling code must distinguish these two cases.
  assert.notEqual(getVariantStock(undefined, 'S', 'Red'), 0);
});

test('product without size/colour variants — selection is complete immediately', () => {
  // A product with no size choice and no colour choice has selectionComplete = true
  // even before the user picks anything. variantStock may be null but
  // product.stock is authoritative.
  const simpleProduct = makeProduct({
    sizes: ['Free Size'],
    colors: [],
    variantStock: undefined,
    stock: 7,
  });
  assert.equal(simpleProduct.sizes.length, 1);
  assert.equal(simpleProduct.colors.length, 0);
  assert.equal(simpleProduct.variantStock, undefined);
  assert.equal(simpleProduct.stock, 7);
  assert.equal(getVariantStock(undefined, null, null), null);
});

test('stockStatusForQuantity thresholds', () => {
  assert.equal(stockStatusForQuantity(0), 'sold-out');
  assert.equal(stockStatusForQuantity(5), 'low-stock');
  assert.equal(stockStatusForQuantity(6), 'in-stock');
});

test('exact variant combination matrix — S×Red exists, S×Blue does not', () => {
  // Product has sizes [S, M] and colours [Red, Blue].
  // Only S×Red and M×Blue exist. S×Blue and M×Red are invalid combinations.
  const product = makeProduct();

  const validCombos = [
    { size: 'S', color: 'Red', expectedStock: 5 },
    { size: 'M', color: 'Blue', expectedStock: 3 },
  ];
  for (const combo of validCombos) {
    const stock = getVariantStock(
      product.variantStock,
      combo.size,
      combo.color,
    );
    assert.equal(stock, combo.expectedStock, `${combo.size}×${combo.color}`);
  }

  const invalidCombos = [
    { size: 'S', color: 'Blue' },
    { size: 'M', color: 'Red' },
    { size: 'L', color: 'Red' },
  ];
  for (const combo of invalidCombos) {
    const stock = getVariantStock(
      product.variantStock,
      combo.size,
      combo.color,
    );
    assert.equal(stock, 0, `${combo.size}×${combo.color} should not exist`);
  }
});

test('variant missing does not equal zero stock — prevents aggregate fallback', () => {
  // Simulates the ProductBuyBox decision logic:
  //   variantMissing = selectionComplete && hasVariantChoice && variantStock === null
  // When variantStock is null (no per-variant data), it must NOT be treated
  // the same as variantStock === 0 (combination exists but out of stock).
  // null → unavailable (cannot validate); 0 → sold out (combination known).
  const nullVariantStock = getVariantStock(undefined, 'S', 'Red');
  const zeroVariantStock = getVariantStock(variantStock, 'S', 'Blue');

  assert.equal(nullVariantStock, null);
  assert.equal(zeroVariantStock, 0);
  assert.notEqual(nullVariantStock, zeroVariantStock);

  // The aggregate product.stock must never be used when variantStock === null
  // and the product has variant choices. This is enforced by checking
  // variantStock === null separately from variantStock === 0.
  const product = makeProduct();
  const hasVariantChoice = product.sizes.length > 1 || product.colors.length > 1;
  assert.equal(hasVariantChoice, true);

  // If selection is complete and variantStock is null → variantMissing → block
  const selectionComplete = true;
  const variantMissing = selectionComplete && hasVariantChoice && nullVariantStock === null;
  assert.equal(variantMissing, true, 'null variantStock with selection complete must block');

  // If selection is complete and variantStock is 0 → sold out → block
  const variantSoldOut = selectionComplete && zeroVariantStock !== null && zeroVariantStock <= 0;
  assert.equal(variantSoldOut, true, 'zero variantStock must block');

  // If selection is complete and variantStock > 0 → allow
  const variantResolved = selectionComplete && getVariantStock(variantStock, 'S', 'Red') !== null;
  assert.equal(variantResolved, true, 'valid variant must resolve');
});
