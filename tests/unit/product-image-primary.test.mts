import { test } from 'node:test';
import assert from 'node:assert/strict';

import { sanitizeProductImages } from '../../src/lib/image-utils.ts';

const adminImages = (srcs: string[]) =>
  srcs.map((src, i) => ({ src, alt: `Admin image ${i + 1}` }));

test('sanitizeProductImages preserves admin image order (first is primary)', () => {
  const images = adminImages([
    '/images/client-shoot/shoot3/_TSS1564-full.webp',
    '/images/client-shoot/shoot3/_TSS1308-full.webp',
    '/images/client-shoot/shoot3/_TSS1293-full.webp',
  ]);

  const result = sanitizeProductImages(images, 'avn-pari', 'pari-anarkali');

  assert.deepEqual(result.map((img) => img.src), [
    '/images/client-shoot/shoot3/_TSS1564-full.webp',
    '/images/client-shoot/shoot3/_TSS1308-full.webp',
    '/images/client-shoot/shoot3/_TSS1293-full.webp',
  ]);
  assert.equal(result[0].alt, 'Admin image 1');
});

test('sanitizeProductImages preserves stock images without filtering', () => {
  const images = adminImages([
    'https://images.pexels.com/photo-1.jpg',
    '/images/client-shoot/shoot3/_TSS1564-full.webp',
    'https://images.unsplash.com/photo-2.jpg',
    '/images/client-shoot/shoot3/_TSS1308-full.webp',
  ]);

  const result = sanitizeProductImages(images, 'avn-pari', 'pari-anarkali');

  assert.deepEqual(result.map((img) => img.src), [
    'https://images.pexels.com/photo-1.jpg',
    '/images/client-shoot/shoot3/_TSS1564-full.webp',
    'https://images.unsplash.com/photo-2.jpg',
    '/images/client-shoot/shoot3/_TSS1308-full.webp',
  ]);
});

test('sanitizeProductImages returns empty array when no admin images', () => {
  const result = sanitizeProductImages([], 'avn-suvarna', 'suvarna-emerald-green-sharara');

  assert.deepEqual(result, []);
});

test('sanitizeProductImages returns empty array for unknown product', () => {
  const result = sanitizeProductImages([], 'unknown-id', 'unknown-slug');

  assert.deepEqual(result, []);
});
