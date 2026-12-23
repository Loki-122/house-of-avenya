import { createSupabaseServerClient } from './supabase-server';
import { getCanonicalProductImages } from './image-utils';
import type { Product } from './products';
import { sortProductSizes } from './products';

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
  category: {
    name: string;
    slug: string;
  } | null;
};

type DbProductImage = {
  id: string;
  src: string;
  alt: string;
  display_order: number;
};

type DbProductDetail = {
  id: string;
  label: string;
  value: string;
  display_order: number;
};

type DbProductCare = {
  id: string;
  instruction: string;
  display_order: number;
};

/** Per-product size row (from the `product_sizes` table). */
type DbSize = {
  product_id: string;
  id: string;
  name: string;
  display_order: number;
};

/** Per-product colour row (from the `product_colors` table). */
type DbColour = {
  product_id: string;
  id: string;
  name: string;
  hex: string;
  display_order: number;
};

/** Variant row (references per-product sizes/colours). */
type DbVariant = {
  id: string;
  product_id: string;
  size_id: string | null;
  color_id: string | null;
  stock: number;
  sku: string | null;
  is_active: boolean;
};

/** Product row with joined relations (images, details, care). */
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

  // Selected sizes/colours for this product (from per-product tables).
  // Canonical apparel order (XS→XXXL) takes precedence so tied display_order
  // values don't scramble the size run; display_order is the tiebreaker.
  const productSizes = sortProductSizes(sizes);
  const productColours = colours
    .sort((a, b) => a.display_order - b.display_order)
    .map((c) => ({ name: c.name, hex: c.hex }));

  // Active variants only. The `product_variants` table has no `is_active`
  // column, so every stored variant is treated as active; a `false` check is
  // kept only as a safeguard for the unlikely case the column is added later.
  const activeVariants = variants.filter((v) => v.is_active !== false);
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
    care: care
      .sort((a, b) => a.display_order - b.display_order)
      .map((c) => c.instruction),
    details: details
      .sort((a, b) => a.display_order - b.display_order)
      .map((d) => ({ label: d.label, value: d.value })),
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
    .select(`
      *,
      category:categories(name, slug),
      images:product_images(*),
      details:product_details(*),
      care:product_care(*)
    `)
    .eq('is_active', true)
    .eq(filterColumn, filterValue);

  if (productError) {
    console.error('Error fetching product:', productError);
    return null;
  }
  const product = products?.[0];
  if (!product) return null;

  // Fetch per-product sizes for this product.
  const { data: sizeSelections } = await supabase
    .from('product_sizes')
    .select('id, name, display_order')
    .eq('product_id', product.id)
    .order('display_order', { ascending: true });

  // Fetch per-product colours for this product.
  const { data: colourSelections } = await supabase
    .from('product_colors')
    .select('id, name, hex, display_order')
    .eq('product_id', product.id)
    .order('display_order', { ascending: true });

  // Fetch variants for this product. The `product_variants` table has no
  // `is_active` column, so every stored variant is treated as active.
  const { data: variants } = await supabase
    .from('product_variants')
    .select('*')
    .eq('product_id', product.id);

  return {
    product,
    images: (product as DbProductWithRelations).images ?? [],
    details: (product as DbProductWithRelations).details ?? [],
    care: (product as DbProductWithRelations).care ?? [],
    sizes: (sizeSelections ?? []) as unknown as DbSize[],
    colours: (colourSelections ?? []) as unknown as DbColour[],
    variants: (variants ?? []).map((v) => ({
      ...v,
      size_id: v.size_id ?? null,
      color_id: v.color_id ?? null,
    })),
  };
}

export async function getAllProducts(): Promise<Product[]> {
  const supabase = createSupabaseServerClient();

  const { data: products, error } = await supabase
    .from('products')
    .select(`
      *,
      category:categories(name, slug),
      images:product_images(*),
      details:product_details(*),
      care:product_care(*)
    `)
    .eq('is_active', true)
    .order('created_at', { ascending: true });

  if (error) {
    console.error('Error fetching products:', error);
    return [];
  }

  const productIds = (products ?? []).map((p) => p.id);
  if (productIds.length === 0) return [];

  // Fetch all selected sizes/colours/variants for these products in batch.
  const [sizeResult, colourResult, variantResult] = await Promise.all([
    supabase
      .from('product_sizes')
      .select('product_id, id, name, display_order')
      .in('product_id', productIds)
      .order('display_order', { ascending: true }),
    supabase
      .from('product_colors')
      .select('product_id, id, name, hex, display_order')
      .in('product_id', productIds)
      .order('display_order', { ascending: true }),
    supabase
      .from('product_variants')
      .select('*')
      .in('product_id', productIds)
  ]);

  const sizeSelections = (sizeResult.data ?? []) as unknown as DbSize[];
  const colourSelections = (colourResult.data ?? []) as unknown as DbColour[];
  const variants = (variantResult.data ?? []) as DbVariant[];

  // Group by product_id.
  const sizesByProduct = new Map<string, DbSize[]>();
  const coloursByProduct = new Map<string, DbColour[]>();
  const variantsByProduct = new Map<string, DbVariant[]>();

  for (const s of sizeSelections) {
    const list = sizesByProduct.get(s.product_id) ?? [];
    list.push(s);
    sizesByProduct.set(s.product_id, list);
  }
  for (const c of colourSelections) {
    const list = coloursByProduct.get(c.product_id) ?? [];
    list.push(c);
    coloursByProduct.set(c.product_id, list);
  }
  for (const v of variants) {
    const list = variantsByProduct.get(v.product_id) ?? [];
    list.push(v);
    variantsByProduct.set(v.product_id, list);
  }

  return (products ?? [])
    .map((p) => {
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
    .filter((p): p is Product => p !== null);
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

  const { data: products, error } = await supabase
    .from('products')
    .select(`
      *,
      category:categories(name, slug),
      images:product_images(*),
      details:product_details(*),
      care:product_care(*)
    `)
    .eq('is_active', true)
    .eq('is_new', true)
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Error fetching new arrivals:', error);
    return [];
  }

  const productIds = (products ?? []).map((p) => p.id);
  if (productIds.length === 0) return [];

  const [sizeResult, colourResult, variantResult] = await Promise.all([
    supabase
      .from('product_sizes')
      .select('product_id, id, name, display_order')
      .in('product_id', productIds)
      .order('display_order', { ascending: true }),
    supabase
      .from('product_colors')
      .select('product_id, id, name, hex, display_order')
      .in('product_id', productIds)
      .order('display_order', { ascending: true }),
    supabase
      .from('product_variants')
      .select('*')
      .in('product_id', productIds)
  ]);

  const sizeSelections = (sizeResult.data ?? []) as unknown as DbSize[];
  const colourSelections = (colourResult.data ?? []) as unknown as DbColour[];
  const variants = (variantResult.data ?? []) as DbVariant[];

  const sizesByProduct = new Map<string, DbSize[]>();
  const coloursByProduct = new Map<string, DbColour[]>();
  const variantsByProduct = new Map<string, DbVariant[]>();

  for (const s of sizeSelections) {
    const list = sizesByProduct.get(s.product_id) ?? [];
    list.push(s);
    sizesByProduct.set(s.product_id, list);
  }
  for (const c of colourSelections) {
    const list = coloursByProduct.get(c.product_id) ?? [];
    list.push(c);
    coloursByProduct.set(c.product_id, list);
  }
  for (const v of variants) {
    const list = variantsByProduct.get(v.product_id) ?? [];
    list.push(v);
    variantsByProduct.set(v.product_id, list);
  }

  return (products ?? [])
    .map((p) => {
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
    .filter((p): p is Product => p !== null);
}

export async function getFeaturedProducts(): Promise<Product[]> {
  const supabase = createSupabaseServerClient();

  const { data: products, error } = await supabase
    .from('products')
    .select(`
      *,
      category:categories(name, slug),
      images:product_images(*),
      details:product_details(*),
      care:product_care(*)
    `)
    .eq('is_active', true)
    .eq('is_featured', true)
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Error fetching featured products:', error);
    return [];
  }

  const productIds = (products ?? []).map((p) => p.id);
  if (productIds.length === 0) return [];

  const [sizeResult, colourResult, variantResult] = await Promise.all([
    supabase
      .from('product_sizes')
      .select('product_id, id, name, display_order')
      .in('product_id', productIds)
      .order('display_order', { ascending: true }),
    supabase
      .from('product_colors')
      .select('product_id, id, name, hex, display_order')
      .in('product_id', productIds)
      .order('display_order', { ascending: true }),
    supabase
      .from('product_variants')
      .select('*')
      .in('product_id', productIds)
  ]);

  const sizeSelections = (sizeResult.data ?? []) as unknown as DbSize[];
  const colourSelections = (colourResult.data ?? []) as unknown as DbColour[];
  const variants = (variantResult.data ?? []) as DbVariant[];

  const sizesByProduct = new Map<string, DbSize[]>();
  const coloursByProduct = new Map<string, DbColour[]>();
  const variantsByProduct = new Map<string, DbVariant[]>();

  for (const s of sizeSelections) {
    const list = sizesByProduct.get(s.product_id) ?? [];
    list.push(s);
    sizesByProduct.set(s.product_id, list);
  }
  for (const c of colourSelections) {
    const list = coloursByProduct.get(c.product_id) ?? [];
    list.push(c);
    coloursByProduct.set(c.product_id, list);
  }
  for (const v of variants) {
    const list = variantsByProduct.get(v.product_id) ?? [];
    list.push(v);
    variantsByProduct.set(v.product_id, list);
  }

  return (products ?? [])
    .map((p) => {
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
    .filter((p): p is Product => p !== null);
}

export async function getCategories(): Promise<string[]> {
  const supabase = createSupabaseServerClient();

  const { data, error } = await supabase
    .from('categories')
    .select('name')
    .order('display_order', { ascending: true });

  if (error) {
    console.error('Error fetching categories:', error);
    return [];
  }

  return (data ?? []).map((c) => c.name);
}
