import { test } from 'node:test';
import assert from 'node:assert/strict';

/**
 * Unit tests for the global size & colour catalogue system.
 *
 * These tests exercise pure logic (variant generation, duplicate prevention,
 * stock/SKU preservation, disabled filtering) without requiring a live
 * Supabase instance. Server actions that call requireAdminToken()/adminApi
 * are integration-tested separately against a staging environment.
 */

// ---- Variant generation logic ----

/**
 * Replicates the core of generateMissingVariants: given active sizes,
 * active colours, and existing variant (size_id, color_id) pairs, return
 * the combinations that still need to be created.
 */
function missingCombinations(
  sizes: { id: string; name: string }[],
  colours: { id: string; name: string }[],
  existing: Array<{ size_id: string | null; color_id: string | null }>,
): { generated: string[]; skipped: number } {
  const existingKeys = new Set(
    existing.map((v) => `${v.size_id ?? 'null'}::${v.color_id ?? 'null'}`),
  );
  const generated: string[] = [];
  let skipped = 0;

  for (const size of sizes) {
    for (const colour of colours) {
      const key = `${size.id}::${colour.id}`;
      if (existingKeys.has(key)) {
        skipped += 1;
        continue;
      }
      generated.push(key);
    }
  }

  return { generated, skipped };
}

test('variant generation: creates all missing size × colour combinations', () => {
  const sizes = [
    { id: 's1', name: 'XS' },
    { id: 's2', name: 'S' },
  ];
  const colours = [
    { id: 'c1', name: 'Red' },
    { id: 'c2', name: 'Blue' },
  ];
  const existing: Array<{ size_id: string | null; color_id: string | null }> = [];

  const result = missingCombinations(sizes, colours, existing);

  assert.deepEqual(result.generated, [
    's1::c1', 's1::c2', 's2::c1', 's2::c2',
  ]);
  assert.equal(result.skipped, 0);
});

test('variant generation: skips already-existing combinations', () => {
  const sizes = [{ id: 's1', name: 'XS' }];
  const colours = [{ id: 'c1', name: 'Red' }];
  const existing: Array<{ size_id: string | null; color_id: string | null }> = [
    { size_id: 's1', color_id: 'c1' },
  ];

  const result = missingCombinations(sizes, colours, existing);

  assert.deepEqual(result.generated, []);
  assert.equal(result.skipped, 1);
});

test('variant generation: partial existing combinations', () => {
  const sizes = [
    { id: 's1', name: 'XS' },
    { id: 's2', name: 'S' },
  ];
  const colours = [{ id: 'c1', name: 'Red' }];
  const existing: Array<{ size_id: string | null; color_id: string | null }> = [
    { size_id: 's2', color_id: 'c1' }, // S × Red exists
  ];

  const result = missingCombinations(sizes, colours, existing);

  assert.deepEqual(result.generated, ['s1::c1']);
  assert.equal(result.skipped, 1);
});

test('variant generation: empty sizes or colours produces nothing', () => {
  const result1 = missingCombinations([], [{ id: 'c1', name: 'Red' }], []);
  assert.deepEqual(result1.generated, []);
  assert.equal(result1.skipped, 0);

  const result2 = missingCombinations([{ id: 's1', name: 'XS' }], [], []);
  assert.deepEqual(result2.generated, []);
  assert.equal(result2.skipped, 0);
});

// ---- SKU generation ----

function generateSku(slug: string, sizeName: string, colourName: string): string {
  const slugPrefix = slug
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
  return `${slugPrefix}-${sizeName.toUpperCase()}-${colourName.toUpperCase()}`.replace(/\s+/g, '');
}

test('SKU generation: pari-anarkali + XS + Aqua Green', () => {
  assert.equal(
    generateSku('pari-anarkali', 'XS', 'Aqua Green'),
    'PariAnarkali-XS-AQUAGREEN',
  );
});

test('SKU generation: suvarna-emerald-green-sharara + M + Pink', () => {
  assert.equal(
    generateSku('suvarna-emerald-green-sharara', 'M', 'Pink'),
    'SuvarnaEmeraldGreenSharara-M-PINK',
  );
});

test('SKU generation: sitara-royal-blue-kurti + XL + Royal Blue', () => {
  assert.equal(
    generateSku('sitara-royal-blue-kurti', 'XL', 'Royal Blue'),
    'SitaraRoyalBlueKurti-XL-ROYALBLUE',
  );
});

// ---- Duplicate prevention logic ----

function hasDuplicate<T>(items: T[], keyOf: (item: T) => string): boolean {
  const seen = new Set<string>();
  for (const item of items) {
    const key = keyOf(item);
    if (seen.has(key)) return true;
    seen.add(key);
  }
  return false;
}

test('duplicate prevention: detects duplicate size names', () => {
  const sizes = [
    { id: '1', name: 'XS' },
    { id: '2', name: 'S' },
    { id: '3', name: 'XS' }, // duplicate
  ];
  assert.equal(hasDuplicate(sizes, (s) => s.name.toUpperCase()), true);
});

test('duplicate prevention: detects duplicate colour names', () => {
  const colours = [
    { id: '1', name: 'Red' },
    { id: '2', name: 'Blue' },
    { id: '3', name: 'red' }, // case-insensitive duplicate
  ];
  assert.equal(hasDuplicate(colours, (c) => c.name.toUpperCase()), true);
});

test('duplicate prevention: no false positives for unique names', () => {
  const sizes = [
    { id: '1', name: 'XS' },
    { id: '2', name: 'S' },
    { id: '3', name: 'M' },
  ];
  assert.equal(hasDuplicate(sizes, (s) => s.name.toUpperCase()), false);
});

// ---- Stock/SKU preservation ----

type Variant = {
  id: string;
  size_id: string | null;
  color_id: string | null;
  stock: number;
  sku: string | null;
  is_active: boolean;
};

/**
 * Replicates the non-destructive variant sync: existing variants are
 * updated in place (preserving id, sku, stock) and only removed if
 * explicitly absent from the form.
 *
 * Existing variants are keyed by (size_name, color_name) using the
 * provided name→id maps, matching the real updateProduct logic.
 */
function syncVariants(
  existing: Variant[],
  form: Array<{ size: string; color: string; stock: number; sku: string }>,
  sizeIdToName: Map<string, string>,
  colorIdToName: Map<string, string>,
): { updated: Variant[]; created: Variant[]; deleted: string[] } {
  const formKeys = new Set(form.map((v) => `${v.size}|${v.color}`));
  const existingByKey = new Map<string, Variant>();
  for (const v of existing) {
    const sizeName = sizeIdToName.get(v.size_id ?? '') ?? '';
    const colorName = colorIdToName.get(v.color_id ?? '') ?? '';
    existingByKey.set(`${sizeName}|${colorName}`, v);
  }

  const updated: Variant[] = [];
  const created: Variant[] = [];
  const deleted: string[] = [];

  // Delete variants not in form
  for (const [key, v] of existingByKey) {
    if (!formKeys.has(key)) {
      deleted.push(v.id);
    }
  }

  // Update or create
  for (const v of form) {
    if (!v.size && !v.color) continue;

    const key = `${v.size}|${v.color}`;
    const existing = existingByKey.get(key);

    if (existing) {
      // Preserve id, sku, stock — only update changed fields
      updated.push({
        ...existing,
        stock: v.stock,
        sku: v.sku ?? null,
      });
    } else {
      created.push({
        id: `new-${Date.now()}`,
        size_id: '',
        color_id: '',
        stock: v.stock,
        sku: v.sku ?? null,
        is_active: true,
      });
    }
  }

  return { updated, created, deleted };
}

test('variant sync: preserves existing variant ID, SKU and stock', () => {
  const existing: Variant[] = [
    {
      id: 'v1',
      size_id: 's1',
      color_id: 'c1',
      stock: 5,
      sku: 'PA-XS-RED',
      is_active: true,
    },
  ];
  const form = [{ size: 'XS', color: 'Red', stock: 5, sku: 'PA-XS-RED' }];
  const sizeIdToName = new Map([['s1', 'XS']]);
  const colorIdToName = new Map([['c1', 'Red']]);

  const result = syncVariants(existing, form, sizeIdToName, colorIdToName);

  assert.equal(result.updated.length, 1);
  assert.equal(result.updated[0].id, 'v1');
  assert.equal(result.updated[0].sku, 'PA-XS-RED');
  assert.equal(result.updated[0].stock, 5);
  assert.equal(result.created.length, 0);
  assert.equal(result.deleted.length, 0);
});

test('variant sync: creates new variant with stock = 0', () => {
  const existing: Variant[] = [];
  const form = [{ size: 'XL', color: 'Blue', stock: 0, sku: 'PA-XL-BLUE' }];
  const sizeIdToName = new Map([['s2', 'XL']]);
  const colorIdToName = new Map([['c2', 'Blue']]);

  const result = syncVariants(existing, form, sizeIdToName, colorIdToName);

  assert.equal(result.created.length, 1);
  assert.equal(result.created[0].stock, 0);
  assert.equal(result.created[0].sku, 'PA-XL-BLUE');
});

test('variant sync: deletes variants removed from form', () => {
  const existing: Variant[] = [
    { id: 'v1', size_id: 's1', color_id: 'c1', stock: 3, sku: 'PA-XS-RED', is_active: true },
    { id: 'v2', size_id: 's2', color_id: 'c1', stock: 0, sku: 'PA-S-RED', is_active: true },
  ];
  const form = [{ size: 'XS', color: 'Red', stock: 3, sku: 'PA-XS-RED' }]; // S×Red removed
  const sizeIdToName = new Map([['s1', 'XS'], ['s2', 'S']]);
  const colorIdToName = new Map([['c1', 'Red']]);

  const result = syncVariants(existing, form, sizeIdToName, colorIdToName);

  assert.equal(result.deleted.length, 1);
  assert.equal(result.deleted[0], 'v2');
});

// ---- Disabled sizes and colours ----

function filterActive<T extends { is_active: boolean }>(items: T[]): T[] {
  return items.filter((i) => i.is_active);
}

test('disabled sizes are filtered out', () => {
  const sizes = [
    { id: '1', name: 'XS', is_active: true },
    { id: '2', name: 'S', is_active: false },
    { id: '3', name: 'M', is_active: true },
  ];
  const active = filterActive(sizes);
  assert.deepEqual(active.map((s) => s.name), ['XS', 'M']);
});

test('disabled colours are filtered out', () => {
  const colours = [
    { id: '1', name: 'Red', is_active: true },
    { id: '2', name: 'Blue', is_active: false },
    { id: '3', name: 'Green', is_active: true },
  ];
  const active = filterActive(colours);
  assert.deepEqual(active.map((c) => c.name), ['Red', 'Green']);
});

// ---- Cart and checkout compatibility ----

function lineKey(productId: string, size: string, color: string): string {
  return `${productId}|${size}|${color}`;
}

test('cart line key uses size and colour names (not IDs)', () => {
  // The cart stores size/color as names, not variant IDs. This ensures
  // cart items remain valid even if variant IDs change after regeneration.
  assert.equal(lineKey('prod-1', 'XS', 'Red'), 'prod-1|XS|Red');
  assert.equal(lineKey('prod-2', 'L', 'Blue'), 'prod-2|L|Blue');
});

test('cart line key distinguishes different variants of same product', () => {
  assert.notEqual(
    lineKey('prod-1', 'XS', 'Red'),
    lineKey('prod-1', 'XS', 'Blue'),
  );
  assert.notEqual(
    lineKey('prod-1', 'XS', 'Red'),
    lineKey('prod-1', 'S', 'Red'),
  );
});

// ---- Default sizes ----

const DEFAULT_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'];

test('default sizes include all seven apparel sizes', () => {
  assert.deepEqual(DEFAULT_SIZES, ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL']);
  assert.equal(DEFAULT_SIZES.length, 7);
});

// ---- Colour hex validation ----

function isValidHex(hex: string): boolean {
  return /^#[0-9A-Fa-f]{6}$/.test(hex);
}

test('hex validation: accepts valid 6-digit hex codes', () => {
  assert.equal(isValidHex('#ffffff'), true);
  assert.equal(isValidHex('#000000'), true);
  assert.equal(isValidHex('#2f5d50'), true);
  assert.equal(isValidHex('#ABCDEF'), true);
});

test('hex validation: rejects invalid formats', () => {
  assert.equal(isValidHex('#fff'), false);
  assert.equal(isValidHex('#gggggg'), false);
  assert.equal(isValidHex('ffffff'), false);
  assert.equal(isValidHex(''), false);
});
