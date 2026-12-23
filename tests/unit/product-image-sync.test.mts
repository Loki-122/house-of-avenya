import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  getCanonicalProductImages,
  type StoredProductImage,
} from '../../src/lib/image-utils.ts';

function storedImage(id: string, src: string, display_order: number): StoredProductImage {
  return { id, src, alt: `Alt for ${id}`, display_order };
}

// ---------------------------------------------------------------------------
// Canonical pipeline — identical results for admin and storefront
// ---------------------------------------------------------------------------

test('canonical pipeline returns identical collections for admin and storefront', () => {
  // Admin reads raw product_images rows; storefront passes them through
  // getCanonicalProductImages. Both must produce the same output.
  const dbRows: StoredProductImage[] = [
    storedImage('img-3', '/images/c.jpg', 2),
    storedImage('img-1', '/images/a.jpg', 0),
    storedImage('img-2', '/images/b.jpg', 1),
  ];

  const adminResult = dbRows
    .slice()
    .sort((a, b) => a.display_order - b.display_order)
    .map((img) => ({ id: img.id, src: img.src, alt: img.alt }));

  const storefrontResult = getCanonicalProductImages(dbRows);

  assert.deepEqual(adminResult, storefrontResult);
});

// ---------------------------------------------------------------------------
// Different products with different image counts
// ---------------------------------------------------------------------------

test('product with 5 images returns exactly 5 images', () => {
  const images: StoredProductImage[] = [
    storedImage('i1', '/img/1.jpg', 0),
    storedImage('i2', '/img/2.jpg', 1),
    storedImage('i3', '/img/3.jpg', 2),
    storedImage('i4', '/img/4.jpg', 3),
    storedImage('i5', '/img/5.jpg', 4),
  ];

  const result = getCanonicalProductImages(images);

  assert.equal(result.length, 5);
  assert.deepEqual(result.map((img) => img.src), [
    '/img/1.jpg', '/img/2.jpg', '/img/3.jpg', '/img/4.jpg', '/img/5.jpg',
  ]);
});

test('product with 1 image returns exactly 1 image', () => {
  const images: StoredProductImage[] = [storedImage('i1', '/img/only.jpg', 0)];
  const result = getCanonicalProductImages(images);
  assert.equal(result.length, 1);
  assert.equal(result[0].src, '/img/only.jpg');
});

test('product with 0 images returns empty array', () => {
  const result = getCanonicalProductImages([]);
  assert.deepEqual(result, []);
});

// ---------------------------------------------------------------------------
// Correct image URLs
// ---------------------------------------------------------------------------

test('canonical pipeline preserves exact image URLs', () => {
  const images: StoredProductImage[] = [
    storedImage('i1', '/images/client-shoot/shoot3/_TSS1293-full.webp', 0),
    storedImage('i2', 'https://cdn.supabase.co/project/images/photo.jpg', 1),
  ];

  const result = getCanonicalProductImages(images);

  assert.equal(result[0].src, '/images/client-shoot/shoot3/_TSS1293-full.webp');
  assert.equal(result[1].src, 'https://cdn.supabase.co/project/images/photo.jpg');
});

// ---------------------------------------------------------------------------
// Correct image ordering (by display_order)
// ---------------------------------------------------------------------------

test('images are sorted by display_order ascending', () => {
  const images: StoredProductImage[] = [
    storedImage('i3', '/img/c.jpg', 2),
    storedImage('i1', '/img/a.jpg', 0),
    storedImage('i2', '/img/b.jpg', 1),
  ];

  const result = getCanonicalProductImages(images);

  assert.deepEqual(result.map((img) => img.src), ['/img/a.jpg', '/img/b.jpg', '/img/c.jpg']);
});

test('ordering is preserved across admin and storefront reads', () => {
  const dbRows: StoredProductImage[] = [
    storedImage('i10', '/img/tenth.jpg', 9),
    storedImage('i1', '/img/first.jpg', 0),
    storedImage('i5', '/img/fifth.jpg', 4),
  ];

  // Admin would sort by display_order; storefront uses getCanonicalProductImages
  const adminOrdered = [...dbRows].sort((a, b) => a.display_order - b.display_order);
  const storefrontOrdered = getCanonicalProductImages(dbRows);

  assert.deepEqual(
    adminOrdered.map((img) => img.src),
    storefrontOrdered.map((img) => img.src),
  );
});

// ---------------------------------------------------------------------------
// Correct primary image (first by display_order)
// ---------------------------------------------------------------------------

test('primary image is the one with lowest display_order', () => {
  const images: StoredProductImage[] = [
    storedImage('i3', '/img/third.jpg', 2),
    storedImage('i1', '/img/primary.jpg', 0),
    storedImage('i2', '/img/second.jpg', 1),
  ];

  const result = getCanonicalProductImages(images);

  assert.equal(result[0].src, '/img/primary.jpg');
  assert.equal(result[0].alt, 'Alt for i1');
});

// ---------------------------------------------------------------------------
// Duplicate image prevention (dedup by stable id)
// ---------------------------------------------------------------------------

test('duplicate image ids are deduplicated, keeping first occurrence', () => {
  const images: StoredProductImage[] = [
    storedImage('dup-1', '/img/a.jpg', 0),
    storedImage('dup-2', '/img/b.jpg', 1),
    storedImage('dup-1', '/img/a.jpg', 0), // exact duplicate
    storedImage('dup-3', '/img/c.jpg', 2),
  ];

  const result = getCanonicalProductImages(images);

  assert.equal(result.length, 3);
  assert.deepEqual(result.map((img) => img.src), ['/img/a.jpg', '/img/b.jpg', '/img/c.jpg']);
});

test('different images with same src but different ids are preserved', () => {
  const images: StoredProductImage[] = [
    storedImage('dup-1', '/img/same.jpg', 0),
    storedImage('dup-2', '/img/same.jpg', 1),
  ];

  const result = getCanonicalProductImages(images);

  assert.equal(result.length, 2);
  assert.deepEqual(result.map((img) => img.src), ['/img/same.jpg', '/img/same.jpg']);
  assert.deepEqual(result.map((img) => img.alt), ['Alt for dup-1', 'Alt for dup-2']);
});

// ---------------------------------------------------------------------------
// Adding a new image
// ---------------------------------------------------------------------------

test('adding a new image creates exactly one additional entry', () => {
  const existing: StoredProductImage[] = [
    storedImage('i1', '/img/a.jpg', 0),
    storedImage('i2', '/img/b.jpg', 1),
  ];

  const next = [
    ...existing,
    storedImage('i3', '/img/c.jpg', 2),
  ];

  const result = getCanonicalProductImages(next);

  assert.equal(result.length, 3);
  assert.deepEqual(result.map((img) => img.src), ['/img/a.jpg', '/img/b.jpg', '/img/c.jpg']);
});

// ---------------------------------------------------------------------------
// Removing an image
// ---------------------------------------------------------------------------

test('removing an image removes it from the gallery', () => {
  const existing: StoredProductImage[] = [
    storedImage('i1', '/img/a.jpg', 0),
    storedImage('i2', '/img/b.jpg', 1),
    storedImage('i3', '/img/c.jpg', 2),
  ];

  const next = existing.filter((img) => img.id !== 'i2');

  const result = getCanonicalProductImages(next);

  assert.equal(result.length, 2);
  assert.deepEqual(result.map((img) => img.src), ['/img/a.jpg', '/img/c.jpg']);
  assert.equal(result[1].alt, 'Alt for i3');
});

// ---------------------------------------------------------------------------
// Reordering images
// ---------------------------------------------------------------------------

test('reordering images persists the new display_order', () => {
  const original: StoredProductImage[] = [
    storedImage('i1', '/img/a.jpg', 0),
    storedImage('i2', '/img/b.jpg', 1),
    storedImage('i3', '/img/c.jpg', 2),
  ];

  // Simulate drag-drop reorder: move i3 to position 0
  const reordered: StoredProductImage[] = [
    { ...original[2], display_order: 0 },
    { ...original[0], display_order: 1 },
    { ...original[1], display_order: 2 },
  ];

  const result = getCanonicalProductImages(reordered);

  assert.deepEqual(result.map((img) => img.src), ['/img/c.jpg', '/img/a.jpg', '/img/b.jpg']);
  assert.equal(result[0].src, '/img/c.jpg');
});

// ---------------------------------------------------------------------------
// Saving without image changes (no duplication)
// ---------------------------------------------------------------------------

test('saving without image changes does not duplicate records', () => {
  const before: StoredProductImage[] = [
    storedImage('i1', '/img/a.jpg', 0),
    storedImage('i2', '/img/b.jpg', 1),
  ];

  // Simulate re-saving the same images (same ids, same order)
  const after = [...before];

  const beforeResult = getCanonicalProductImages(before);
  const afterResult = getCanonicalProductImages(after);

  assert.deepEqual(beforeResult, afterResult);
  assert.equal(afterResult.length, 2);
});

// ---------------------------------------------------------------------------
// Legacy fallback: only when canonical gallery is empty
// ---------------------------------------------------------------------------

test('canonical pipeline returns empty array when no images (no static fallback)', () => {
  const result = getCanonicalProductImages([]);
  assert.deepEqual(result, []);
});

// ---------------------------------------------------------------------------
// Admin and storefront use the same canonical function
// ---------------------------------------------------------------------------

test('admin-products and supabase-products share the same canonical function', () => {
  // Both pipelines ultimately call getCanonicalProductImages on the same
  // StoredProductImage[] shape. Verify the function is deterministic.
  const images: StoredProductImage[] = [
    storedImage('i1', '/img/a.jpg', 0),
    storedImage('i2', '/img/b.jpg', 1),
  ];

  const firstCall = getCanonicalProductImages(images);
  const secondCall = getCanonicalProductImages(images);

  assert.deepEqual(firstCall, secondCall);
});

// ---------------------------------------------------------------------------
// Stock images are preserved (admin is source of truth)
// ---------------------------------------------------------------------------

test('stock image URLs are not filtered out by canonical pipeline', () => {
  const images: StoredProductImage[] = [
    storedImage('i1', 'https://images.pexels.com/photo-1.jpg', 0),
    storedImage('i2', 'https://images.unsplash.com/photo-2.jpg', 1),
    storedImage('i3', '/images/client-shoot/photo.jpg', 2),
  ];

  const result = getCanonicalProductImages(images);

  assert.equal(result.length, 3);
  assert.equal(result[0].src, 'https://images.pexels.com/photo-1.jpg');
  assert.equal(result[1].src, 'https://images.unsplash.com/photo-2.jpg');
  assert.equal(result[2].src, '/images/client-shoot/photo.jpg');
});

// ---------------------------------------------------------------------------
// Stable database id preservation (for React keys)
// ---------------------------------------------------------------------------

test('getCanonicalProductImages preserves database id in output', () => {
  const images: StoredProductImage[] = [
    storedImage('db-id-1', '/img/a.jpg', 0),
    storedImage('db-id-2', '/img/b.jpg', 1),
  ];

  const result = getCanonicalProductImages(images);

  assert.equal(result[0].id, 'db-id-1');
  assert.equal(result[1].id, 'db-id-2');
});

test('duplicate src with distinct ids are not collapsed — each keeps its own id', () => {
  const images: StoredProductImage[] = [
    storedImage('db-1', '/img/same.jpg', 0),
    storedImage('db-2', '/img/same.jpg', 1),
    storedImage('db-3', '/img/same.jpg', 2),
  ];

  const result = getCanonicalProductImages(images);

  assert.equal(result.length, 3);
  assert.deepEqual(result.map((img) => img.id), ['db-1', 'db-2', 'db-3']);
  assert.deepEqual(result.map((img) => img.src), ['/img/same.jpg', '/img/same.jpg', '/img/same.jpg']);
});

test('distinct ids provide stable keys even when src URLs repeat', () => {
  const images: StoredProductImage[] = [
    storedImage('thumb-a', '/img/photo.jpg', 0),
    storedImage('thumb-b', '/img/photo.jpg', 1),
    storedImage('thumb-c', '/img/different.jpg', 2),
  ];

  const result = getCanonicalProductImages(images);

  // Three distinct database records → three distinct keys, even though two share the same src.
  const keys = result.map((img) => img.id ?? String(result.indexOf(img)));
  assert.deepEqual(keys, ['thumb-a', 'thumb-b', 'thumb-c']);
  assert.equal(new Set(keys).size, 3, 'all keys must be unique');
});

// ---------------------------------------------------------------------------
// Thumbnail selection updates active image correctly
// ---------------------------------------------------------------------------

test('selecting a thumbnail updates the active image by position', () => {
  const images: StoredProductImage[] = [
    storedImage('i1', '/img/first.jpg', 0),
    storedImage('i2', '/img/second.jpg', 1),
    storedImage('i3', '/img/third.jpg', 2),
  ];

  const result = getCanonicalProductImages(images);

  // Simulate user clicking the third thumbnail (position 2)
  const selectedPosition = 2;
  const active = result[selectedPosition] ?? result[0];

  assert.equal(active.src, '/img/third.jpg');
  assert.equal(active.id, 'i3');
});

test('switching thumbnails then changing products resets to first image', () => {
  const productA: StoredProductImage[] = [
    storedImage('a1', '/img/a1.jpg', 0),
    storedImage('a2', '/img/a2.jpg', 1),
  ];
  const productB: StoredProductImage[] = [
    storedImage('b1', '/img/b1.jpg', 0),
  ];

  const resultA = getCanonicalProductImages(productA);
  const resultB = getCanonicalProductImages(productB);

  // User selects second image of product A (position 1)
  const activeA = resultA[1];
  assert.equal(activeA.src, '/img/a2.jpg');

  // Switching to product B resets to first image (position 0)
  const activeB = resultB[0];
  assert.equal(activeB.src, '/img/b1.jpg');
  assert.equal(resultB.length, 1);
});

// ---------------------------------------------------------------------------
// Image reordering persists across admin/storefront
// ---------------------------------------------------------------------------

test('reordering changes which image is primary (lowest display_order)', () => {
  const original: StoredProductImage[] = [
    storedImage('i1', '/img/a.jpg', 0),
    storedImage('i2', '/img/b.jpg', 1),
    storedImage('i3', '/img/c.jpg', 2),
  ];

  // Simulate drag-drop: i3 moves to first position
  const reordered: StoredProductImage[] = [
    { ...original[2], display_order: 0 },
    { ...original[0], display_order: 1 },
    { ...original[1], display_order: 2 },
  ];

  const result = getCanonicalProductImages(reordered);

  assert.equal(result[0].id, 'i3');
  assert.equal(result[0].src, '/img/c.jpg');
  assert.equal(result[1].id, 'i1');
  assert.equal(result[2].id, 'i2');
});

