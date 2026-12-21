import type { ProductImage } from './products';

const STOCK_IMAGE_HOSTS = ['images.pexels.com', 'images.unsplash.com'];

export const PLACEHOLDER_IMAGE = '/avenya-gold-logo-png.png';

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

/**
 * Return the admin-saved images in their saved order (already sorted by
 * display_order by the caller), filtering out stock-image placeholders.
 * Falls back to a static product assignment when no valid images exist, and
 * to a placeholder when nothing is available. The admin-selected primary
 * image (first by display_order) is always the public main image.
 */
export function sanitizeProductImages(
  images: ProductImage[],
  productId: string,
  productSlug: string
): ProductImage[] {
  const validImages = images.filter((img) => img.src && !isStockImage(img.src));
  if (validImages.length > 0) {
    return validImages;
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
