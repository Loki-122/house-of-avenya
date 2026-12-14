import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';

import {
  CURATED_GALLERY,
  curateImagesForSlug,
  sanitizeProductImages,
} from '../../src/lib/image-utils.ts';

const expectedGalleries = [
  {
    slug: 'suvarna-emerald-green-sharara',
    sources: [
      '/images/client-shoot/suvarna/suvarna-main.webp.jpeg',
      '/images/client-shoot/shoot2/_TSS2237-full.webp',
      '/images/client-shoot/shoot2/_TSS2249-full.webp',
      '/images/client-shoot/shoot2/_TSS2315-full.webp',
      '/images/client-shoot/shoot2/_TSS2323-full.webp',
      '/images/client-shoot/shoot2/_TSS2332-full.webp',
    ],
  },
  {
    slug: 'sitara-royal-blue-kurti',
    sources: [
      '/images/client-shoot/shoot3/_TSS1826-full.webp',
      '/images/client-shoot/shoot1/_TSS1910-full.webp',
      '/images/client-shoot/shoot1/_TSS1907-full.webp',
      '/images/client-shoot/shoot3/_TSS1804-full.webp',
      '/images/client-shoot/shoot1/_TSS1896-full.webp',
      '/images/client-shoot/shoot1/_TSS1869-full.webp',
    ],
  },
  {
    slug: 'vannam-black-georgette-kurti',
    sources: [
      '/images/client-shoot/shoot1/_TSS2023-full.webp',
      '/images/client-shoot/shoot2/_TSS2081-full.webp',
      '/images/client-shoot/shoot2/_TSS2157-full.webp',
      '/images/client-shoot/shoot1/_TSS1970-full.webp',
      '/images/client-shoot/shoot1/_TSS2030-full.webp',
      '/images/client-shoot/shoot2/_TSS2062-full.webp',
    ],
  },
];

for (const { slug, sources } of expectedGalleries) {
  test(`${slug} promotes its requested image and retains its curated secondary images`, () => {
    assert.deepEqual(CURATED_GALLERY[slug], sources);

    const images = curateImagesForSlug(
      slug,
      sources.map((src) => ({ src, alt: src })),
    );

    assert.deepEqual(images.map((image) => image.src), sources);
    for (const src of sources) {
      assert.ok(existsSync(path.join(process.cwd(), 'public', src.slice(1))), `${src} should exist`);
    }
  });

}

test('SUVARNA fallback images use the new gold outfit as primary', () => {
  const images = sanitizeProductImages([], 'avn-suvarna', 'suvarna-emerald-green-sharara');

  assert.deepEqual(images.map((image) => image.src), [
    '/images/client-shoot/suvarna/suvarna-main.webp.jpeg',
    '/images/client-shoot/shoot2/_TSS2237-full.webp',
    '/images/client-shoot/shoot2/_TSS2249-full.webp',
    '/images/client-shoot/shoot2/_TSS2276-full.webp',
  ]);
});
