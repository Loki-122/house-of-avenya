import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  planMissingVariants,
  resolveCanonicalHex,
} from '../../src/lib/variant-generation.ts';

test('variant generation uses only the selected size x colour combinations', () => {
  const plan = planMissingVariants({
    productId: 'p1',
    sizes: [
      { id: 's1', name: 'S' },
      { id: 's2', name: 'M' },
    ],
    colours: [
      { id: 'c1', name: 'Red' },
      { id: 'c2', name: 'Blue' },
    ],
    existingKeys: [],
    slugPrefix: 'TestProduct',
  });

  assert.equal(plan.created, 4);
  assert.equal(plan.skipped, 0);
  assert.equal(plan.rows.length, 4);

  const combos = plan.rows.map((r) => `${r.size_id}:${r.color_id}`).sort();
  assert.deepEqual(combos, ['s1:c1', 's1:c2', 's2:c1', 's2:c2']);

  for (const row of plan.rows) {
    assert.equal(row.product_id, 'p1');
    assert.equal(row.stock, 0);
    assert.equal(row.is_active, true);
    assert.ok(row.sku.length > 0);
  }

  // SKUs are unique.
  assert.equal(new Set(plan.rows.map((r) => r.sku)).size, plan.rows.length);
});

test('variant generation skips existing combinations without modifying them', () => {
  const plan = planMissingVariants({
    productId: 'p1',
    sizes: [
      { id: 's1', name: 'S' },
      { id: 's2', name: 'M' },
    ],
    colours: [
      { id: 'c1', name: 'Red' },
      { id: 'c2', name: 'Blue' },
    ],
    existingKeys: ['s1::c1'],
    slugPrefix: 'TestProduct',
  });

  assert.equal(plan.created, 3);
  assert.equal(plan.skipped, 1);
  assert.ok(!plan.rows.some((r) => r.size_id === 's1' && r.color_id === 'c1'));
});

test('variant generation avoids SKU collisions by suffixing', () => {
  const plan = planMissingVariants({
    productId: 'p1',
    sizes: [{ id: 's2', name: 'M' }],
    colours: [{ id: 'c2', name: 'Blue' }],
    existingKeys: [],
    existingSkus: ['TestProduct-M-BLUE'],
    slugPrefix: 'TestProduct',
  });

  assert.equal(plan.created, 1);
  assert.equal(plan.rows[0].sku, 'TestProduct-M-BLUE-2');
  assert.equal(plan.rows[0].stock, 0);
});

test('variant generation never includes unselected global options', () => {
  // Only "S" is selected for this product; "M"/"XL" exist globally but are not
  // part of the selection and must not be generated.
  const plan = planMissingVariants({
    productId: 'p1',
    sizes: [{ id: 's1', name: 'S' }],
    colours: [
      { id: 'c1', name: 'Red' },
      { id: 'c2', name: 'Blue' },
    ],
    existingKeys: [],
    slugPrefix: 'TestProduct',
  });

  assert.equal(plan.rows.length, 2);
  assert.ok(plan.rows.every((r) => r.size_id === 's1'));
});

test('variant generation de-duplicates repeated selections by id', () => {
  const plan = planMissingVariants({
    productId: 'p1',
    sizes: [
      { id: 's1', name: 'S' },
      { id: 's1', name: 'S' },
    ],
    colours: [{ id: 'c1', name: 'Red' }],
    existingKeys: [],
    slugPrefix: 'TestProduct',
  });

  assert.equal(plan.created, 1);
});

test('canonical hex: consistent values resolve to the single hex', () => {
  const result = resolveCanonicalHex(['#6B1D2D', '#6b1d2d', ' #6b1d2d ']);
  assert.equal(result.conflicting, false);
  assert.equal(result.hex, '#6b1d2d');
});

test('canonical hex: conflicting values are reported, not silently chosen', () => {
  const result = resolveCanonicalHex(['#111111', '#222222']);
  assert.equal(result.conflicting, true);
  assert.equal(result.hex, null);
});

test('canonical hex: empty input yields no hex and no conflict', () => {
  const result = resolveCanonicalHex([]);
  assert.equal(result.conflicting, false);
  assert.equal(result.hex, null);
});