/**
 * Product model and the House of Avenya catalogue.
 *
 * This is the single source of truth for everything the shop needs to render a
 * product. It is deliberately a plain, serialisable shape: every field here can
 * be stored in a database column or JSON document without a translation layer,
 * so replacing this file with a Supabase query later changes where the data
 * comes from and nothing else.
 */

import { getVariantStock as resolveVariantStock, stockStatusForQuantity as resolveStockStatusForQuantity } from './stock-validation';

export type ProductImage = {
  /** Stable database image id when available; undefined for static catalogue images. */
  id?: string;
  /** Root-relative for files in /public, absolute once these move to a CDN. */
  src: string;
  alt: string;
};

export type ProductColor = {
  name: string;
  /** Hex used for the selector swatch. */
  hex: string;
};

export type ProductDetail = {
  label: string;
  value: string;
};

export type ProductVariantStock = {
  /** Stable variant row id when available (database catalogue). */
  id?: string;
  size: string | null;
  color: string | null;
  stock: number;
};

export type Product = {
  id: string;
  slug: string;
  name: string;
  category: string;
  description: string;
  /** Rupees. Never a preformatted string — see `formatPrice`. */
  price: number;
  /** Rupees. Present only when the piece is marked down. */
  compareAtPrice?: number;
  images: ProductImage[];
  /** 'Free Size' for unstitched and draped pieces, otherwise the apparel run. */
  sizes: string[];
  colors: ProductColor[];
  /** Units on hand across all sizes. 0 renders as sold out. */
  stock: number;
  /** Per size/colour availability when known (database catalogue). */
  variantStock?: ProductVariantStock[];
  material: string;
  care: string[];
  details: ProductDetail[];
  isFeatured: boolean;
  isNew: boolean;
};

const APPAREL_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'];
const FREE_SIZE = ['Free Size'];

/**
 * Colour palette shared across products.
 */
const AQUA_GREEN = { name: 'Aqua Green', hex: '#5db8b8' };
const PINK = { name: 'Pink', hex: '#e8a8b8' };
const EMERALD_GREEN = { name: 'Emerald Green', hex: '#2f5d50' };
const ROYAL_BLUE = { name: 'Royal Blue', hex: '#2b3a67' };
const BLACK = { name: 'Black', hex: '#1a1a1a' };

/**
 * Create product images from assigned photo filenames.
 * Uses the -full.webp variant for gallery display.
 */
function createProductImages(filenames: string[]): ProductImage[] {
  return filenames.map((filename, index) => {
    const baseName = filename.replace('.jpg', '');
    const shoot = getShootForPhoto(filename);
    return {
      src: `/images/client-shoot/${shoot}/${baseName}-full.webp`,
      alt: `${filename} — House of Avenya product view ${index + 1}`,
    };
  });
}

function getShootForPhoto(filename: string): 'shoot1' | 'shoot2' | 'shoot3' {
  // Mapping from photo-groups data
  const shoot1Photos = new Set([
    '_TSS1853.jpg', '_TSS1860.jpg', '_TSS1861.jpg', '_TSS1869.jpg', '_TSS1874.jpg',
    '_TSS1875.jpg', '_TSS1876.jpg', '_TSS1896.jpg', '_TSS1902.jpg', '_TSS1907.jpg',
    '_TSS1909.jpg', '_TSS1910.jpg', '_TSS1949.jpg', '_TSS1954.jpg', '_TSS1957.jpg',
    '_TSS1963.jpg', '_TSS1970.jpg', '_TSS1974.jpg', '_TSS1979.jpg', '_TSS2011.jpg',
    '_TSS2015.jpg', '_TSS2017.jpg', '_TSS2018.jpg', '_TSS2023.jpg', '_TSS2026.jpg',
    '_TSS2030.jpg', '_TSS2034.jpg', '_TSS2054.jpg'
  ]);
  const shoot2Photos = new Set([
    '_TSS2062.jpg', '_TSS2073.jpg', '_TSS2074.jpg', '_TSS2075.jpg', '_TSS2077.jpg',
    '_TSS2078.jpg', '_TSS2081.jpg', '_TSS2103.jpg', '_TSS2108.jpg', '_TSS2109.jpg',
    '_TSS2114.jpg', '_TSS2116.jpg', '_TSS2129.jpg', '_TSS2157.jpg', '_TSS2158.jpg',
    '_TSS2187.jpg', '_TSS2188.jpg', '_TSS2197.jpg', '_TSS2201.jpg', '_TSS2202.jpg',
    '_TSS2222.jpg', '_TSS2223.jpg', '_TSS2229.jpg', '_TSS2233.jpg', '_TSS2237.jpg',
    '_TSS2249.jpg', '_TSS2276.jpg', '_TSS2284.jpg', '_TSS2313.jpg', '_TSS2315.jpg',
    '_TSS2323.jpg', '_TSS2324.jpg', '_TSS2332.jpg', '_TSS2399.jpg', '_TSS2407.jpg'
  ]);
  if (shoot1Photos.has(filename)) return 'shoot1';
  if (shoot2Photos.has(filename)) return 'shoot2';
  return 'shoot3';
}

// PARI — 26 photos (shoot3)
const pariPhotos = [
  '_TSS1293.jpg', '_TSS1299.jpg', '_TSS1301.jpg', '_TSS1304.jpg', '_TSS1308.jpg',
  '_TSS1309.jpg', '_TSS1352.jpg', '_TSS1370.jpg', '_TSS1400.jpg', '_TSS1413.jpg',
  '_TSS1414.jpg', '_TSS1471.jpg', '_TSS1475.jpg', '_TSS1495.jpg', '_TSS1497.jpg',
  '_TSS1507.jpg', '_TSS1508.jpg', '_TSS1517.jpg', '_TSS1563.jpg', '_TSS1564.jpg',
  '_TSS1565.jpg', '_TSS1601.jpg', '_TSS1622.jpg', '_TSS1642.jpg', '_TSS1665.jpg',
  '_TSS1736.jpg'
];

// SUVARNA — 9 photos (shoot2)
const suvarnaPhotos = [
  '_TSS2237.jpg', '_TSS2249.jpg', '_TSS2276.jpg', '_TSS2284.jpg', '_TSS2313.jpg',
  '_TSS2315.jpg', '_TSS2323.jpg', '_TSS2324.jpg', '_TSS2332.jpg'
];

// SITARA — 34 photos (shoot1 + shoot3)
const sitaraPhotos = [
  '_TSS1853.jpg', '_TSS1860.jpg', '_TSS1861.jpg', '_TSS1869.jpg', '_TSS1874.jpg',
  '_TSS1875.jpg', '_TSS1876.jpg', '_TSS1896.jpg', '_TSS1902.jpg', '_TSS1907.jpg',
  '_TSS1909.jpg', '_TSS1910.jpg', '_TSS1949.jpg', '_TSS1954.jpg', '_TSS1957.jpg',
  '_TSS1963.jpg', '_TSS1760.jpg', '_TSS1761.jpg', '_TSS1768.jpg', '_TSS1780.jpg',
  '_TSS1799.jpg', '_TSS1802.jpg', '_TSS1804.jpg', '_TSS1808.jpg', '_TSS1810.jpg',
  '_TSS1813.jpg', '_TSS1815.jpg', '_TSS1819.jpg', '_TSS1826.jpg', '_TSS1830.jpg',
  '_TSS1844.jpg', '_TSS1845.jpg', '_TSS1851.jpg', '_TSS1852.jpg'
];

// VANNAM — 27 photos (shoot1 + shoot2)
const vannamPhotos = [
  '_TSS1970.jpg', '_TSS1974.jpg', '_TSS1979.jpg', '_TSS2011.jpg', '_TSS2015.jpg',
  '_TSS2017.jpg', '_TSS2018.jpg', '_TSS2023.jpg', '_TSS2026.jpg', '_TSS2030.jpg',
  '_TSS2034.jpg', '_TSS2054.jpg', '_TSS2062.jpg', '_TSS2073.jpg', '_TSS2074.jpg',
  '_TSS2075.jpg', '_TSS2077.jpg', '_TSS2078.jpg', '_TSS2081.jpg', '_TSS2103.jpg',
  '_TSS2108.jpg', '_TSS2109.jpg', '_TSS2114.jpg', '_TSS2116.jpg', '_TSS2129.jpg',
  '_TSS2157.jpg', '_TSS2158.jpg'
];

/**
 * The catalogue — four genuine client products for the 14 December launch.
 * Order determines homepage "New Arrivals" band (first 4 slots).
 */
export const products: Product[] = [
  {
    id: 'avn-pari',
    slug: 'pari-anarkali',
    name: 'PARI ANARKALI',
    category: 'Anarkali Sets',
    description:
      'Graceful, flowy and effortlessly elegant — the PARI Anarkali in aqua green and pink is perfect for every special occasion. Crafted in soft, flowy Georgette with delicate single-sequence embellishments on the Anarkali kurta and soft Georgette material for the dupatta. Features elegant back-knot detailing with beautiful tassels. Soft and comfortable lining for a smooth finish. Bottom not included (as per our store terms and conditions). Models wearing XS & XL.',
    price: 2399,
    images: createProductImages(pariPhotos),
    sizes: ['S', 'M', 'L', 'XL'],
    colors: [AQUA_GREEN, PINK],
    stock: 0,
    material: 'Soft, flowy Georgette with delicate single-sequence embellishments (Anarkali); soft Georgette (dupatta)',
    care: [
      'Steam iron only',
      'Machine wash',
      'Dry in shady places',
      'Do not use hard/ground/hot water/bleaching agents'
    ],
    details: [
      { label: 'Set Contains', value: 'Anarkali Kurta with Matching Dupatta' },
      { label: 'Fabric', value: 'Soft, flowy Georgette with delicate single-sequence embellishments' },
      { label: 'Lining', value: 'Soft and comfortable lining for a smooth finish' },
      { label: 'Back Detail', value: 'Elegant back-knot detailing with beautiful tassels' },
      { label: 'Bottom', value: 'Not included (as per store terms and conditions)' },
      { label: 'Models Wearing', value: 'XS & XL' },
      { label: 'Sizes Available', value: 'S, M, L, XL' },
      { label: 'Estimated Dispatch', value: '4 to 7 working days' }
    ],
    isFeatured: true,
    isNew: true,
  },
  {
    id: 'avn-suvarna',
    slug: 'suvarna-emerald-green-sharara',
    name: 'SUVARNA — Emerald Green Sharara Set',
    category: 'Sharara Sets',
    description:
      'Make a graceful statement with SUVARNA, an elegant emerald green sharara set crafted in snow foil tissue. The fabric\'s subtle metallic sheen lends the outfit a rich festive look, while the kurta\'s flowing silhouette and front slit detail add movement and charm. Paired with a matching sharara bottom, this ensemble brings together traditional elegance and contemporary style. Perfect for festive gatherings, celebrations, family functions and special occasions. Style it with statement earrings and traditional footwear to complete the look. Model wearing XL size.',
    price: 3249,
    images: createProductImages(suvarnaPhotos),
    sizes: ['S', 'M', 'L', 'XL'],
    colors: [EMERALD_GREEN],
    stock: 0,
    material: 'Snow Foil Tissue',
    care: [
      'Dry clean recommended to help preserve the foil finish',
      'Do not bleach',
      'Avoid harsh rubbing or wringing',
      'Store carefully, preferably folded with a soft fabric layer'
    ],
    details: [
      { label: 'Product Name', value: 'Suvarna' },
      { label: 'Style', value: 'Sharara Set' },
      { label: 'Colour', value: 'Emerald Green' },
      { label: 'Fabric', value: 'Snow Foil Tissue' },
      { label: 'Set Contains', value: 'Kurta and matching sharara bottom' },
      { label: 'Kurta Design', value: 'Elegant flowing silhouette with a front slit detail' },
      { label: 'Sleeves', value: 'Short sleeves' },
      { label: 'Finish', value: 'Subtle metallic sheen of snow foil tissue' },
      { label: 'Available Sizes', value: 'S, M, L, XL' },
      { label: 'Model Wearing', value: 'XL size' },
      { label: 'Estimated Dispatch', value: 'To be confirmed' }
    ],
    isFeatured: true,
    isNew: true,
  },
  {
    id: 'avn-sitara',
    slug: 'sitara-royal-blue-kurti',
    name: 'SITARA — Royal Blue Short Kurti',
    category: 'Short Kurtis',
    description:
      'An elegant short kurti crafted in soft, flowy georgette, featuring delicate scattered embellishments that add a subtle shimmer. Designed with a classic boat neckline and stylish full-length bell sleeves finished with beautiful flared cuffs. Its relaxed silhouette and graceful drape make it a lovely choice for effortless everyday elegance and casual outings. Pair it with denim, straight pants or leggings for a chic Indo-western look. Models wearing XS & XL.',
    price: 849,
    images: createProductImages(sitaraPhotos),
    sizes: ['S', 'M', 'L', 'XL'],
    colors: [ROYAL_BLUE],
    stock: 0,
    material: 'Soft, flowy Georgette with delicate scattered embellishments',
    care: [
      'Gentle hand wash / Machine Wash',
      'Do not bleach',
      'Dry in shade',
      'Steam iron on low heat, avoiding direct contact with embellishments'
    ],
    details: [
      { label: 'Product Name', value: 'Sitara - Short Kurti' },
      { label: 'Colour', value: 'Royal Blue' },
      { label: 'Fabric', value: 'Soft, flowy Georgette' },
      { label: 'Work', value: 'Delicate scattered embellishments' },
      { label: 'Neckline', value: 'Boat Neck' },
      { label: 'Sleeves', value: 'Bell sleeves Full-length' },
      { label: 'Fit', value: 'Relaxed silhouette' },
      { label: 'Set Contains', value: '1 Short Kurti' },
      { label: 'Bottom', value: 'Not included. Jeans shown in photographs are for styling purposes only.' },
      { label: 'Available Sizes', value: 'S, M, L, XL' },
      { label: 'Models Wearing', value: 'XS & XL' },
      { label: 'Estimated Dispatch', value: '5-7 working Days' }
    ],
    isFeatured: true,
    isNew: true,
  },
  {
    id: 'avn-vannam',
    slug: 'vannam-black-georgette-kurti',
    name: 'VANNAM — Black Georgette Short Kurti',
    category: 'Short Kurtis',
    description:
      'Bring a touch of colour to your everyday style with VANNAM, a chic black georgette short kurti designed with playful Madras-check accents. The distinctive Peter Pan collar, matching sleeve cuffs and front button placket add a charming contrast to the classic black base. Lightweight georgette and an easy, relaxed silhouette make it a comfortable and stylish choice for casual outings and everyday wear. Pair it with denim, straight-fit trousers or leggings for an effortless Indo-western look. Models wearing XS & XL.',
    price: 749,
    images: createProductImages(vannamPhotos),
    sizes: ['S', 'M', 'L', 'XL'],
    colors: [BLACK],
    stock: 0,
    material: 'Georgette with Madras-check detailing',
    care: [
      'Gentle hand wash recommended',
      'Wash separately with mild detergent',
      'Do not bleach',
      'Dry in shade',
      'Steam iron on low heat'
    ],
    details: [
      { label: 'Product Name', value: 'Vannam – short kurti' },
      { label: 'Colour', value: 'Black with colourful Madras-check accents' },
      { label: 'Fabric', value: 'Georgette' },
      { label: 'Neckline', value: 'Peter Pan collar' },
      { label: 'Design Details', value: 'Madras-check detailing on the collar, sleeve cuffs and front button placket' },
      { label: 'Sleeves', value: 'Short sleeves with Madras-check cuffs' },
      { label: 'Front Detail', value: 'Button detailing on the front placket' },
      { label: 'Set Contains', value: '1 Short Kurti' },
      { label: 'Bottom', value: 'Not included. Jeans shown in the photograph are for styling purposes only.' },
      { label: 'Available Sizes', value: 'S, M, L, XL' },
      { label: 'Models Wearing', value: 'XS & XL' },
      { label: 'Estimated Dispatch', value: 'To be confirmed' }
    ],
    isFeatured: true,
    isNew: true,
  }
];

export const APPAREL_SIZE_RUN = APPAREL_SIZES;
export const UNSTITCHED_SIZE = FREE_SIZE[0];

/**
 * Canonical apparel size rank, smallest to largest. XXXL included for products
 * that stock it. Used to stabilise size ordering across storefront and admin
 * when database `display_order` values tie or are missing.
 */
const SIZE_RANK = new Map(APPAREL_SIZE_RUN.map((size, index) => [size, index]));

/**
 * Sort product sizes so canonical apparel sizes run XS→S→M→L→XL→XXL→XXXL
 * first (by canonical rank), using `display_order` as a tiebreaker, and any
 * custom/non-canonical sizes after, also by `display_order`.
 */
export function sortProductSizes(
  sizes: { name: string; display_order: number }[],
): string[] {
  return [...sizes]
    .sort((a, b) => {
      const rankA = SIZE_RANK.get(a.name) ?? APPAREL_SIZE_RUN.length;
      const rankB = SIZE_RANK.get(b.name) ?? APPAREL_SIZE_RUN.length;
      if (rankA !== rankB) return rankA - rankB;
      return a.display_order - b.display_order;
    })
    .map((s) => s.name);
}

export const categories: string[] = Array.from(new Set(products.map((product) => product.category)));

export function getProductBySlug(slug: string): Product | undefined {
  return products.find((product) => product.slug === slug);
}

export function getProductById(id: string): Product | undefined {
  return products.find((product) => product.id === id);
}

export function getNewArrivals(): Product[] {
  return products.filter((product) => product.isNew);
}

export function getFeaturedProducts(): Product[] {
  return products.filter((product) => product.isFeatured);
}

export function productHref(product: Product): string {
  return `/products/${product.slug}`;
}

/**
 * Related products: same category first, then anything else in the catalogue,
 * never the product itself. Deterministic so server and client agree.
 */
export function getRelatedProducts(product: Product, limit = 4): Product[] {
  const others = products.filter((candidate) => candidate.id !== product.id);
  const sameCategory = others.filter((candidate) => candidate.category === product.category);
  const rest = others.filter((candidate) => candidate.category !== product.category);
  return [...sameCategory, ...rest].slice(0, limit);
}

export function isInStock(product: Product): boolean {
  return product.stock > 0;
}

/** Coarse availability used for the stock line on the product page. */
export type StockStatus = 'in-stock' | 'low-stock' | 'sold-out';

export function getStockStatus(product: Product): StockStatus {
  if (product.stock <= 0) return 'sold-out';
  if (product.stock <= 5) return 'low-stock';
  return 'in-stock';
}

export function getVariantStock(
  product: Product,
  size: string | null,
  color: string | null,
): number | null {
  return resolveVariantStock(product.variantStock, size, color);
}

export function getVariantId(
  product: Product,
  size: string | null,
  color: string | null,
): string | null {
  const entry = product.variantStock?.find(
    (variant) => variant.size === size && variant.color === color,
  );
  return entry?.id ?? null;
}

export function stockStatusForQuantity(stock: number): StockStatus {
  return resolveStockStatusForQuantity(stock);
}

/** A single size run keeps the selector honest — there is nothing to choose. */
export function hasSizeChoice(product: Product): boolean {
  return product.sizes.length > 1;
}

export function hasColorChoice(product: Product): boolean {
  return product.colors.length > 1;
}

export type Collection = {
  label: string;
  name: string;
  description: string;
  image: string;
  alt: string;
  href: string;
};

export const collections: Collection[] = [
  {
    label: '01',
    name: 'Heritage',
    description:
      'Rich textures, traditional craftsmanship and timeless Indian details reinterpreted for today.',
    image:
      '/images/client-shoot/shoot1/_TSS2030-full.webp',
    alt: 'Close-up of intricately embroidered Indian textile in deep red and gold threads',
    href: '/collections#heritage',
  },
  {
    label: '02',
    name: 'Modern Heirlooms',
    description: 'Contemporary silhouettes inspired by the elegance of Indian ceremonial dressing.',
    image:
      '/images/client-shoot/shoot2/_TSS2284-full.webp',
    alt: 'Woman wearing a contemporary Indian-fusion ensemble in warm natural light',
    href: '/collections#modern-heirlooms',
  },
  {
    label: '03',
    name: 'The Everyday Edit',
    description: 'Effortless Indian-fusion pieces designed for modern everyday living.',
    image:
      '/images/client-shoot/shoot3/_TSS1622-full.webp',
    alt: 'Woman in an effortless Indian-fusion drape photographed in a clean studio setting',
    href: '/collections#the-everyday-edit',
  },
];

export function isNewArrival(product: { isNew: boolean }): boolean {
  return product.isNew;
}