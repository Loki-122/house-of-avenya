import type { ProductImage } from './products';

const STOCK_IMAGE_HOSTS = ['images.pexels.com', 'images.unsplash.com'];

export const PLACEHOLDER_IMAGE = '/avenya-gold-logo-png.png';

/**
 * Curated storefront galleries — the ONLY place to edit which photos a
 * product displays, and in what order. The first entry is the primary
 * image (cards, homepage, listings, related products, metadata).
 *
 * This is a presentational selection only: all original image files and
 * all Supabase product_images records remain unchanged. Products without
 * an entry here display their full image set as before.
 */
export const CURATED_GALLERY: Record<string, string[]> = {
  'pari-anarkali': [
    '/images/client-shoot/shoot3/_TSS1564-full.webp',
    '/images/client-shoot/shoot3/_TSS1308-full.webp',
    '/images/client-shoot/shoot3/_TSS1293-full.webp',
    '/images/client-shoot/shoot3/_TSS1736-full.webp',
    '/images/client-shoot/shoot3/_TSS1665-full.webp',
  ],
  'sitara-royal-blue-kurti': [
    '/images/client-shoot/shoot3/_TSS1826-full.webp',
    '/images/client-shoot/shoot1/_TSS1910-full.webp',
    '/images/client-shoot/shoot1/_TSS1907-full.webp',
    '/images/client-shoot/shoot3/_TSS1804-full.webp',
    '/images/client-shoot/shoot1/_TSS1896-full.webp',
    '/images/client-shoot/shoot1/_TSS1869-full.webp',
  ],
  'suvarna-emerald-green-sharara': [
    '/images/client-shoot/suvarna/suvarna-main.webp.jpeg',
    '/images/client-shoot/shoot2/_TSS2237-full.webp',
    '/images/client-shoot/shoot2/_TSS2249-full.webp',
    '/images/client-shoot/shoot2/_TSS2315-full.webp',
    '/images/client-shoot/shoot2/_TSS2323-full.webp',
    '/images/client-shoot/shoot2/_TSS2332-full.webp',
  ],
  'vannam-black-georgette-kurti': [
    '/images/client-shoot/shoot1/_TSS2023-full.webp',
    '/images/client-shoot/shoot2/_TSS2081-full.webp',
    '/images/client-shoot/shoot2/_TSS2157-full.webp',
    '/images/client-shoot/shoot1/_TSS1970-full.webp',
    '/images/client-shoot/shoot1/_TSS2030-full.webp',
    '/images/client-shoot/shoot2/_TSS2062-full.webp',
  ],
};

/**
 * Apply the curated selection for a slug to an image list: curated srcs in
 * configured order, preserving existing alt text where the image is already
 * present. Slugs without a selection are returned unchanged.
 */
export function curateImagesForSlug(slug: string, images: ProductImage[]): ProductImage[] {
  const selection = CURATED_GALLERY[slug];
  if (!selection) return images;

  const bySrc = new Map(images.filter((img) => img.src).map((img) => [img.src, img]));
  return selection.map(
    (src, i) =>
      bySrc.get(src) ?? { src, alt: `House of Avenya product image ${i + 1}` },
  );
}

function isStockImage(url: string): boolean {
  try {
    const hostname = new URL(url).hostname;
    return STOCK_IMAGE_HOSTS.some((host) => hostname.includes(host));
  } catch {
    return false;
  }
}

function getStaticProductImages(productId: string, productSlug: string): ProductImage[] | null {
  // Supabase products carry UUID ids, static ones carry avn-* ids — resolve by slug too.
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

export function sanitizeProductImages(
  images: ProductImage[],
  productId: string,
  productSlug: string
): ProductImage[] {
  const hasValidImages = images.some((img) => img.src && !isStockImage(img.src));

  if (hasValidImages) {
    return curateImagesForSlug(productSlug, images.filter((img) => img.src && !isStockImage(img.src)));
  }

  const staticImages = getStaticProductImages(productId, productSlug);
  if (staticImages) {
    return staticImages;
  }

  return [
    { src: PLACEHOLDER_IMAGE, alt: 'House of Avenya product' },
    { src: PLACEHOLDER_IMAGE, alt: 'House of Avenya product' },
    { src: PLACEHOLDER_IMAGE, alt: 'House of Avenya product' },
  ];
}