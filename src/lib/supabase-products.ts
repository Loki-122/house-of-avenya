import { createSupabaseServerClient } from './supabase-server';
import { getCanonicalProductImages } from './image-utils';
import type { Product } from './products';
import { sortProductSizes } from './products';

type DbSize = {
  product_id: string;
  id: string;
  name: string;
  display_order: number;
};

type DbColour = {
  product_id: string;
  id: string;
  name: string;
  hex: string;
  display_order: number;
};

type DbVariant = {
  id: string;
  product_id: string;
  size_id: string | null;
  color_id: string | null;
  stock: number;
  sku: string | null;
  is_active: boolean;
};

type DbProductRow = {
  id: string;
  slug: string;
  name: string;
  category_id: string | null;
  description: string;
  price: number;
  compare_at_price: number | null;
  material: string | null;
  is_featured: boolean;
  is_new: boolean;
  is_active: boolean;
  category: { name: string; slug: string } | null;
};

type DbProductImage = { id: string; src: string; alt: string; display_order: number };
type DbProductDetail = { id: string; label: string; value: string; display_order: number };
type DbProductCare = { id: string; instruction: string; display_order: number };

type DbProductWithRelations = DbProductRow & {
  images: DbProductImage[];
  details: DbProductDetail[];
  care: DbProductCare[];
};

type ProductContext = {
  product: DbProductRow;
  images: DbProductImage[];
  details: DbProductDetail[];
  care: DbProductCare[];
  sizes: DbSize[];
  colours: DbColour[];
  variants: DbVariant[];
};

function mapDbProductToProduct(ctx: ProductContext): Product {
  const { product, images, details, care, sizes, colours, variants } = ctx;

  const sizeMap = new Map(sizes.map((s) => [s.id, s.name]));
  const colourMap = new Map(colours.map((c) => [c.id, { name: c.name, hex: c.hex }]));

  const productSizes = sortProductSizes(sizes);
  const productColours = colours
    .sort((a, b) => a.display_order - b.display_order)
    .map((c) => ({ name: c.name, hex: c.hex }));

  // A variant is purchasable only when both its size and colour are selected
  // for this product (global junctions are the source of truth). This excludes
  // orphaned variants whose option was removed from the selection, preventing
  // phantom combinations while preserving the variant rows themselves.
  const selectedSizeIds = new Set(sizes.map((s) => s.id));
  const selectedColourIds = new Set(colours.map((c) => c.id));
  const activeVariants = variants.filter(
    (v) =>
      v.is_active !== false &&
      v.size_id != null &&
      selectedSizeIds.has(v.size_id) &&
      v.color_id != null &&
      selectedColourIds.has(v.color_id),
  );
  const totalStock = activeVariants.reduce((sum, v) => sum + v.stock, 0);
  const variantStock = activeVariants.map((variant) => ({
    id: variant.id,
    size: variant.size_id ? (sizeMap.get(variant.size_id) ?? null) : null,
    color: variant.color_id ? (colourMap.get(variant.color_id)?.name ?? null) : null,
    stock: variant.stock,
  }));

  const productImages = getCanonicalProductImages(images);

  return {
    id: product.id,
    slug: product.slug,
    name: product.name,
    category: product.category?.name ?? 'Uncategorized',
    description: product.description,
    price: product.price,
    compareAtPrice: product.compare_at_price ?? undefined,
    images: productImages,
    sizes: productSizes,
    colors: productColours,
    stock: totalStock,
    variantStock,
    material: product.material ?? '',
    care: care.sort((a, b) => a.display_order - b.display_order).map((c) => c.instruction),
    details: details.sort((a, b) => a.display_order - b.display_order).map((d) => ({ label: d.label, value: d.value })),
    isFeatured: product.is_featured,
    isNew: product.is_new,
  };
}

async function fetchProductContext(
  supabase: ReturnType<typeof createSupabaseServerClient>,
  filterColumn: string,
  filterValue: string,
): Promise<ProductContext | null> {
  const { data: products, error: productError } = await supabase
    .from('products')
    .select(`*, category:categories(name, slug), images:product_images(*), details:product_details(*), care:product_care(*)`)
    .eq(filterColumn, filterValue);

  if (productError) {
    console.error('Error fetching product:', productError);
    throw productError;
  }
  const product = products?.[0];
  if (!product) return null;
  if (!product.is_active) {
    throw new Error('INACTIVE_PRODUCT');
  }

  const [sizeResult, colourResult, variantResult] = await Promise.all([
    supabase
      .from('product_size_selection')
      .select('size_id, size:sizes(id, name, display_order)')
      .eq('product_id', product.id),
    supabase
      .from('product_colour_selection')
      .select('colour_id, colour:colours(id, name, hex, display_order)')
      .eq('product_id', product.id),
    supabase.from('product_variants').select('*').eq('product_id', product.id),
  ]);

  if (sizeResult.error || colourResult.error || variantResult.error) {
    console.error('Error fetching product context relations:', {
      size: sizeResult.error,
      colour: colourResult.error,
      variant: variantResult.error,
    });
    throw new Error('Failed to fetch product context relations');
  }

  const sizes = (sizeResult.data ?? []).map((r) => {
    const size = Array.isArray(r.size) ? r.size[0] : r.size;
    return {
      product_id: product.id,
      id: size.id,
      name: size.name,
      display_order: size.display_order,
    };
  }) as DbSize[];

  const colours = (colourResult.data ?? []).map((r) => {
    const colour = Array.isArray(r.colour) ? r.colour[0] : r.colour;
    return {
      product_id: product.id,
      id: colour.id,
      name: colour.name,
      hex: colour.hex,
      display_order: colour.display_order,
    };
  }) as DbColour[];

  const variants = (variantResult.data ?? []).map((v: DbVariant) => ({
    ...v,
    size_id: v.size_id ?? null,
    color_id: v.color_id ?? null,
  })) as DbVariant[];

  return {
    product: product as DbProductRow,
    images: (product as DbProductWithRelations).images ?? [],
    details: (product as DbProductWithRelations).details ?? [],
    care: (product as DbProductWithRelations).care ?? [],
    sizes,
    colours,
    variants,
  };
}

async function fetchProductList(
  supabase: ReturnType<typeof createSupabaseServerClient>,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  applyFilters: (q: any) => any,
): Promise<Product[]> {
  const { data: products, error } = await applyFilters(
    supabase
      .from('products')
      .select(`*, category:categories(name, slug), images:product_images(*), details:product_details(*), care:product_care(*)`)
      .eq('is_active', true),
  );

  if (error) {
    console.error('Error fetching products:', error);
    return [];
  }

  const productIds = (products ?? []).map((p: { id: string }) => p.id);
  if (productIds.length === 0) return [];

  const [sizeResult, colourResult, variantResult] = await Promise.all([
    supabase
      .from('product_size_selection')
      .select('product_id, size_id, size:sizes(id, name, display_order)')
      .in('product_id', productIds),
    supabase
      .from('product_colour_selection')
      .select('product_id, colour_id, colour:colours(id, name, hex, display_order)')
      .in('product_id', productIds),
    supabase.from('product_variants').select('*').in('product_id', productIds),
  ]);

  const sizesByProduct = new Map<string, DbSize[]>();
  const coloursByProduct = new Map<string, DbColour[]>();
  const variantsByProduct = new Map<string, DbVariant[]>();

  for (const r of sizeResult.data ?? []) {
    const size = Array.isArray(r.size) ? r.size[0] : r.size;
    const list = sizesByProduct.get(r.product_id) ?? [];
    list.push({
      product_id: r.product_id,
      id: size.id,
      name: size.name,
      display_order: size.display_order,
    });
    sizesByProduct.set(r.product_id, list);
  }
  for (const r of colourResult.data ?? []) {
    const colour = Array.isArray(r.colour) ? r.colour[0] : r.colour;
    const list = coloursByProduct.get(r.product_id) ?? [];
    list.push({
      product_id: r.product_id,
      id: colour.id,
      name: colour.name,
      hex: colour.hex,
      display_order: colour.display_order,
    });
    coloursByProduct.set(r.product_id, list);
  }
  for (const v of variantResult.data ?? []) {
    const list = variantsByProduct.get(v.product_id) ?? [];
    list.push({ ...v, size_id: v.size_id ?? null, color_id: v.color_id ?? null });
    variantsByProduct.set(v.product_id, list);
  }

  return (products ?? [])
    .map((p: { id: string }) => {
      const ctx: ProductContext = {
        product: p as DbProductRow,
        images: (p as DbProductWithRelations).images ?? [],
        details: (p as DbProductWithRelations).details ?? [],
        care: (p as DbProductWithRelations).care ?? [],
        sizes: sizesByProduct.get(p.id) ?? [],
        colours: coloursByProduct.get(p.id) ?? [],
        variants: variantsByProduct.get(p.id) ?? [],
      };
      return mapDbProductToProduct(ctx);
    })
    .filter((p: Product) => p !== null) as Product[];
}

export async function getAllProducts(): Promise<Product[]> {
  const supabase = createSupabaseServerClient();
  return fetchProductList(supabase, (q) => q.order('created_at', { ascending: true }));
}

export async function getProductBySlug(slug: string): Promise<Product | null> {
  const supabase = createSupabaseServerClient();
  const ctx = await fetchProductContext(supabase, 'slug', slug);
  if (!ctx) return null;
  return mapDbProductToProduct(ctx);
}

export async function getProductById(id: string): Promise<Product | null> {
  const supabase = createSupabaseServerClient();
  const ctx = await fetchProductContext(supabase, 'id', id);
  if (!ctx) return null;
  return mapDbProductToProduct(ctx);
}

export async function getNewArrivals(): Promise<Product[]> {
  const supabase = createSupabaseServerClient();
  return fetchProductList(supabase, (q) => q.eq('is_new', true).order('created_at', { ascending: false }));
}

export async function getFeaturedProducts(): Promise<Product[]> {
  const supabase = createSupabaseServerClient();
  return fetchProductList(supabase, (q) => q.eq('is_featured', true).order('created_at', { ascending: false }));
}

export async function getCategories(): Promise<string[]> {
  const supabase = createSupabaseServerClient();
  const { data, error } = await supabase.from('categories').select('name').order('display_order', { ascending: true });
  if (error) {
    console.error('Error fetching categories:', error);
    return [];
  }
  return (data ?? []).map((c) => c.name);
}

