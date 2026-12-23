import type { ProductImage } from './products';

export const PLACEHOLDER_IMAGE = '/avenya-gold-logo-png.png';

const STOCK_IMAGE_HOSTS = ['images.pexels.com', 'images.unsplash.com'];

function isStockImage(url: string): boolean {
  try {
    const hostname = new URL(url).hostname;
    return STOCK_IMAGE_HOSTS.some((host) => hostname.includes(host));
  } catch {
    return false;
  }
}

function getStaticProductImages(productId: string, productSlug: string): ProductImage[] | null {
  const slugToId: Record<string, string> = {
    'pari-anarkali': 'avn-pari',
    'suvarna-emerald-green-sharara': 'avn-suvarna',
    'sitara-royal-blue-kurti': 'avn-sitara',
    'vannam-black-georgette-kurti': 'avn-vannam',
  };
  const staticProductMap: Record<string, ProductImage[]> = {
    'avn-pari': [
      { src: '/images/client-shoot/shoot3/_TSS1293-full.webp', alt: 'PARI Anarkali — aqua green front view' },
      { src: '/images/client-shoot/shoot3/_TSS1299-full.webp', alt: 'PARI Anarkali — aqua green side view' },
      { src: '/images/client-shoot/shoot3/_TSS1301-full.webp', alt: 'PARI Anarkali — pink dupatta detail' },
    ],
    'avn-suvarna': [
      { src: '/images/client-shoot/suvarna/suvarna-main.webp.jpeg', alt: 'SUVARNA gold outfit' },
      { src: '/images/client-shoot/shoot2/_TSS2237-full.webp', alt: 'SUVARNA Sharara Set — emerald green front view' },
      { src: '/images/client-shoot/shoot2/_TSS2249-full.webp', alt: 'SUVARNA Sharara Set — emerald green side view' },
      { src: '/images/client-shoot/shoot2/_TSS2276-full.webp', alt: 'SUVARNA Sharara Set — metallic sheen detail' },
    ],
    'avn-sitara': [
      { src: '/images/client-shoot/shoot1/_TSS1853-full.webp', alt: 'SITARA Short Kurti — royal blue front view' },
      { src: '/images/client-shoot/shoot1/_TSS1860-full.webp', alt: 'SITARA Short Kurti — royal blue side view' },
      { src: '/images/client-shoot/shoot1/_TSS1861-full.webp', alt: 'SITARA Short Kurti — bell sleeve detail' },
    ],
    'avn-vannam': [
      { src: '/images/client-shoot/shoot1/_TSS1970-full.webp', alt: 'VANNAM Short Kurti — black with Madras-check front view' },
      { src: '/images/client-shoot/shoot1/_TSS1974-full.webp', alt: 'VANNAM Short Kurti — black with Madras-check side view' },
      { src: '/images/client-shoot/shoot1/_TSS1979-full.webp', alt: 'VANNAM Short Kurti — Peter Pan collar detail' },
    ],
  };

  return staticProductMap[productId] ?? staticProductMap[slugToId[productSlug] ?? ''] ?? null;
}

/** A product image row as stored in the `product_images` table. */
export type StoredProductImage = {
  id: string;
  src: string;
  alt: string;
  display_order: number;
};

/**
 * A URL that can be loaded in a public gallery. `blob:` and `data:` URLs are
 * session-local (for example a leftover from a localhost upload) and never
 * resolve in the storefront, so they are excluded here rather than surfaced
 * as a broken main image. Existing storage rows are not modified or deleted.
 */
function isLoadableImageUrl(src: string): boolean {
  if (!src || typeof src !== 'string') return false;
  if (src.startsWith('blob:') || src.startsWith('data:')) return false;
  return true;
}

/**
 * Canonical product image pipeline — single source of truth shared by admin
 * and storefront.
 *
 * Returns the images exactly as stored in `product_images`, deduplicated by
 * stable `id` and sorted by `display_order`. Session-local URLs (`blob:`,
 * `data:`) that cannot load in the storefront are excluded so the first
 * valid image becomes the primary image. No stock-image filtering, no
 * static fallback, no placeholder injection. If the canonical gallery is
 * empty, an empty array is returned — both admin and storefront apply the
 * same rule so they always match.
 *
 * The first image (lowest `display_order`) is the primary image.
 */
export function getCanonicalProductImages(images: StoredProductImage[]): ProductImage[] {
  if (!images) return [];
  const seen = new Set<string>();
  const unique = images.filter((img) => {
    if (seen.has(img.id)) return false;
    seen.add(img.id);
    return true;
  });

  return unique
    .filter((img) => isLoadableImageUrl(img.src))
    .sort((a, b) => a.display_order - b.display_order)
    .map((img) => ({ id: img.id, src: img.src, alt: img.alt }));
}

/**
 * Deprecated: kept for backward compatibility. Callers should use
 * `getCanonicalProductImages` instead. This wrapper preserves the old
 * signature but applies canonical rules (no filtering, no fallback).
 */
export function sanitizeProductImages(
  images: ProductImage[],
  _productId: string,
  _productSlug: string,
): ProductImage[] {
  void _productId;
  void _productSlug;
  return images.map((img) => ({ src: img.src, alt: img.alt }));
}

export { isStockImage, getStaticProductImages };
