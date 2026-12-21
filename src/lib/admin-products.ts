'use server';

/**
 * Server actions for admin product management.
 *
 * Every mutation in this file:
 *  1. Validates the signed admin cookie and its fixed eight-hour expiry.
 *  2. Verifies the access token with Supabase Auth and checks the role under RLS.
 *  3. Uses the user's own JWT in the Authorization header so
 *      PostgREST evaluates the request as `authenticated` and
 *      the admin RLS policies apply.
 *
 * The service-role key is never used in the application,
 * so RLS is the authoritative gate for every write.
 *
 * Authorization is delegated to the canonical requireAdminToken()
 * in ./admin-auth — see that file for the shared implementation.
 */

import { revalidatePath } from 'next/cache';
import { requireAdminToken } from './admin-auth';
import { invalidateCatalogueCache } from './catalog';
import { validateBulkStockRows, validateStockValue, validateVariantId, type BulkStockRow } from './stock-validation';

import { getSupabasePublicConfig } from './supabase-env';

const { url: supabaseUrl, anonKey: supabaseAnonKey } = getSupabasePublicConfig();

function revalidateCataloguePaths(productSlug?: string): void {
  revalidatePath('/');
  revalidatePath('/women');
  revalidatePath('/collections');
  revalidatePath('/new-arrivals');
  if (productSlug) {
    revalidatePath(`/products/${productSlug}`, 'page');
  }
}

function revalidateCataloguePathsBestEffort(productSlug?: string): void {
  try {
    revalidateCataloguePaths(productSlug);
  } catch (error) {
    console.error('Failed to revalidate storefront routes after a successful catalogue mutation:', error);
  }
}

/* ------------------------------------------------------------------ */
/* Low-level authenticated fetch helper                               */
/* ------------------------------------------------------------------ */

async function getAccessToken(): Promise<string> {
  return requireAdminToken();
}

async function adminApi<T = unknown>(
  path: string,
  init: RequestInit = {},
): Promise<{ data: T; error: { message?: string } | null }> {
  const accessToken = await getAccessToken();

  const headers: HeadersInit = {
    apikey: supabaseAnonKey!,
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
    ...init.headers,
  };

  const response = await fetch(`${supabaseUrl}${path}`, {
    ...init,
    headers,
    cache: 'no-store',
  });

  // Read the body once so we can handle empty / non-JSON responses
  // without throwing "Unexpected end of JSON input".
  const rawText = await response.text();

  let error: { message?: string } | null = null;
  let data: T = undefined as T;

  if (response.ok) {
    if (response.status !== 204 && rawText.trim().length > 0) {
      try {
        data = JSON.parse(rawText) as T;
      } catch {
        error = { message: `Unexpected response body from ${path}` };
      }
    }
  } else {
    if (rawText.trim().length > 0) {
      try {
        const err = JSON.parse(rawText) as {
          message?: string;
          hint?: string;
          details?: string;
          code?: string;
        };
        error = {
          message:
            err.message ??
            err.hint ??
            err.details ??
            (err.code ? `PostgREST error ${err.code}` : undefined) ??
            `Request failed (${response.status})`,
        };
      } catch {
        error = { message: rawText.trim() };
      }
    } else {
      error = { message: `Request failed (${response.status})` };
    }
  }

  return { data, error };
}

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export type AdminProduct = {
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
  created_at: string;
  updated_at: string;
  category: { name: string; slug: string } | null;
  images: { id: string; src: string; alt: string; display_order: number }[];
  colors: { id: string; name: string; hex: string; display_order: number }[];
  sizes: { id: string; name: string; display_order: number }[];
  variants: {
    id: string;
    size_id: string | null;
    color_id: string | null;
    stock: number;
    sku: string | null;
  }[];
  details: { id: string; label: string; value: string; display_order: number }[];
  care: { id: string; instruction: string; display_order: number }[];
};

export type AdminCategory = {
  id: string;
  name: string;
  slug: string;
};

export type ProductVariantInput = {
  variantId?: string;
  size: string;
  color: string;
  stock: number;
  sku?: string;
};

export type ProductDetailInput = { label: string; value: string };
export type ProductCareInput = { instruction: string };
export type ProductImageInput = { src: string; alt: string };

/* ------------------------------------------------------------------ */
/* Read operations                                                     */
/* ------------------------------------------------------------------ */

export async function getAdminProducts(): Promise<AdminProduct[]> {
  const token = await requireAdminToken();

  const { data, error } = await adminApi<AdminProduct[]>(
    `/rest/v1/products?select=*,category:categories(name,slug),images:product_images(*),colors:product_colors(*),sizes:product_sizes(*),variants:product_variants(*),details:product_details(*),care:product_care(*)&order=created_at.desc`,
    { headers: { Authorization: `Bearer ${token}` } },
  );

  if (error) throw new Error(error.message ?? 'Failed to fetch products');
  return data ?? [];
}

export async function getAdminCategories(): Promise<AdminCategory[]> {
  const token = await requireAdminToken();

  const { data, error } = await adminApi<AdminCategory[]>(
    `/rest/v1/categories?select=id,name,slug&order=display_order.asc,name.asc`,
    { headers: { Authorization: `Bearer ${token}` } },
  );

  if (error) throw new Error(error.message ?? 'Failed to fetch categories');
  return data ?? [];
}

export async function getAdminProductById(id: string): Promise<AdminProduct | null> {
  const token = await requireAdminToken();

  const { data, error } = await adminApi<AdminProduct[]>(
    `/rest/v1/products?select=*,category:categories(name,slug),images:product_images(*),colors:product_colors(*),sizes:product_sizes(*),variants:product_variants(*),details:product_details(*),care:product_care(*)&id=eq.${encodeURIComponent(id)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );

  if (error) return null;
  return data?.[0] ?? null;
}

/* ------------------------------------------------------------------ */
/* Write operations                                                    */
/* ------------------------------------------------------------------ */

async function deleteRelated(token: string, productId: string, table: string) {
  const { error } = await adminApi(`/rest/v1/${table}?product_id=eq.${productId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (error) throw new Error(error.message ?? `Failed to delete ${table}`);
}

export async function createProduct(form: FormData): Promise<{ id: string }> {
  const token = await requireAdminToken();

  const name = String(form.get('name') ?? '').trim();
  const slug = String(form.get('slug') ?? '').trim();
  const category_id = String(form.get('category_id') ?? '') || null;
  const description = String(form.get('description') ?? '').trim();
  const price = Math.round(parseFloat(String(form.get('price') ?? '0')) || 0);
  const compare_at_price = form.get('compare_at_price')
    ? Math.round(parseFloat(String(form.get('compare_at_price'))) || 0)
    : null;
  const material = String(form.get('material') ?? '').trim() || null;
  const is_featured = form.get('is_featured') === 'on';
  const is_new = form.get('is_new') === 'on';
  const is_active = form.get('is_active') !== 'off';

  if (!name) throw new Error('Product name is required');
  if (!slug) throw new Error('Slug is required');
  if (!description) throw new Error('Description is required');
  if (price <= 0) throw new Error('Price must be greater than 0');

  const variants = JSON.parse(String(form.get('variants') ?? '[]')) as ProductVariantInput[];
  for (const variant of variants) {
    const validated = validateStockValue(variant.stock);
    if (!validated.ok) {
      throw new Error(`Invalid stock for variant ${variant.size ?? ''} ${variant.color ?? ''}: ${validated.error}`);
    }
    variant.stock = validated.stock;
  }

  let productId: string;
  let firstWriteSucceeded = false;

  // 1. Create product
  const { data: product, error: productError } = await adminApi<
    { id: string }[]
  >(`/rest/v1/products`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Prefer: 'return=representation',
    },
    body: JSON.stringify({
      name,
      slug,
      category_id,
      description,
      price,
      compare_at_price,
      material,
      is_featured,
      is_new,
      is_active,
    }),
  });

  if (productError) throw new Error(productError.message ?? 'Failed to create product');
  try {
    const inserted = Array.isArray(product) ? product[0] : product;
    productId = inserted?.id ?? '';
    if (!productId) {
      throw new Error('Product was created but no id was returned by the server.');
    }
    firstWriteSucceeded = true;

    // 2. Create sizes
    const sizes = JSON.parse(String(form.get('sizes') ?? '[]')) as { name: string }[];
    if (sizes.length > 0) {
      const { error: sizesError } = await adminApi(
        `/rest/v1/product_sizes`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify(
            sizes.map((s, i) => ({ product_id: productId, name: s.name, display_order: i })),
          ),
        },
      );
      if (sizesError) throw new Error(sizesError.message ?? 'Failed to create sizes');
    }

    // 3. Create colors
    const colors = JSON.parse(String(form.get('colors') ?? '[]')) as { name: string; hex: string }[];
    if (colors.length > 0) {
      const { error: colorsError } = await adminApi(
        `/rest/v1/product_colors`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify(
            colors.map((c, i) => ({ product_id: productId, name: c.name, hex: c.hex, display_order: i })),
          ),
        },
      );
      if (colorsError) throw new Error(colorsError.message ?? 'Failed to create colors');
    }

    // 4. Create variants
    if (variants.length > 0) {
      const { data: allSizes, error: sizesFetchError } = await adminApi<{ id: string; name: string }[]>(
        `/rest/v1/product_sizes?select=id,name&product_id=eq.${productId}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (sizesFetchError) throw new Error(sizesFetchError.message ?? 'Failed to load sizes');

      const { data: allColors, error: colorsFetchError } = await adminApi<{ id: string; name: string }[]>(
        `/rest/v1/product_colors?select=id,name&product_id=eq.${productId}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (colorsFetchError) throw new Error(colorsFetchError.message ?? 'Failed to load colors');

      const sizeMap = new Map((allSizes ?? []).map(s => [s.name, s.id]));
      const colorMap = new Map((allColors ?? []).map(c => [c.name, c.id]));

      const variantRows = variants
        .map(v => ({
          product_id: productId,
          size_id: sizeMap.get(v.size) ?? null,
          color_id: colorMap.get(v.color) ?? null,
          stock: v.stock,
          sku: v.sku || null,
        }))
        .filter(v => v.size_id || v.color_id);

      if (variantRows.length > 0) {
        const { error: variantsError } = await adminApi(`/rest/v1/product_variants`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify(variantRows),
        });
        if (variantsError) throw new Error(variantsError.message ?? 'Failed to create variants');
      }
    }

    // 5. Create details
    const details = JSON.parse(String(form.get('details') ?? '[]')) as ProductDetailInput[];
    if (details.length > 0) {
      const { error: detailsError } = await adminApi(
        `/rest/v1/product_details`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify(
            details.map((d, i) => ({ product_id: productId, label: d.label, value: d.value, display_order: i })),
          ),
        },
      );
      if (detailsError) throw new Error(detailsError.message ?? 'Failed to create details');
    }

    // 6. Create care instructions
    const care = JSON.parse(String(form.get('care') ?? '[]')) as ProductCareInput[];
    if (care.length > 0) {
      const { error: careError } = await adminApi(
        `/rest/v1/product_care`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify(
            care.map((c, i) => ({ product_id: productId, instruction: c.instruction, display_order: i })),
          ),
        },
      );
      if (careError) throw new Error(careError.message ?? 'Failed to create care instructions');
    }

    // 7. Create images
    const images = JSON.parse(String(form.get('images') ?? '[]')) as ProductImageInput[];
    if (images.length > 0) {
      const { error: imagesError } = await adminApi(
        `/rest/v1/product_images`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify(
            images.map((img, i) => ({ product_id: productId, src: img.src, alt: img.alt || name, display_order: i })),
          ),
        },
      );
      if (imagesError) throw new Error(imagesError.message ?? 'Failed to create images');
    }
  } catch (error) {
    if (firstWriteSucceeded) {
      invalidateCatalogueCache();
      revalidateCataloguePathsBestEffort(slug);
    }
    throw error;
  }

  invalidateCatalogueCache();
  revalidateCataloguePathsBestEffort(slug);
  return { id: productId };
}

export async function updateProduct(id: string, form: FormData): Promise<void> {
  const token = await requireAdminToken();

  const name = String(form.get('name') ?? '').trim();
  const slug = String(form.get('slug') ?? '').trim();
  const category_id = String(form.get('category_id') ?? '') || null;
  const description = String(form.get('description') ?? '').trim();
  const price = Math.round(parseFloat(String(form.get('price') ?? '0')) || 0);
  const compare_at_price = form.get('compare_at_price')
    ? Math.round(parseFloat(String(form.get('compare_at_price'))) || 0)
    : null;
  const material = String(form.get('material') ?? '').trim() || null;
  const is_featured = form.get('is_featured') === 'on';
  const is_new = form.get('is_new') === 'on';
  const is_active = form.get('is_active') !== 'off';

  if (!name) throw new Error('Product name is required');
  if (!slug) throw new Error('Slug is required');
  if (!description) throw new Error('Description is required');
  if (price <= 0) throw new Error('Price must be greater than 0');

  const variants = JSON.parse(String(form.get('variants') ?? '[]')) as ProductVariantInput[];
  for (const variant of variants) {
    const validated = validateStockValue(variant.stock);
    if (!validated.ok) {
      throw new Error(`Invalid stock for variant ${variant.size ?? ''} ${variant.color ?? ''}: ${validated.error}`);
    }
    variant.stock = validated.stock;
  }

  // 1. Update product
  const { error: updateError } = await adminApi(`/rest/v1/products?id=eq.${id}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      name,
      slug,
      category_id,
      description,
      price,
      compare_at_price,
      material,
      is_featured,
      is_new,
      is_active,
    }),
  });
  if (updateError) throw new Error(updateError.message ?? 'Failed to update product');

  const productUpdated = true;

  try {
    // Fetch existing sizes, colors and variants BEFORE they are deleted/recreated,
    // so we can map old size_id/color_id UUIDs to names for variant syncing.
    const { data: oldSizes } = await adminApi<{ id: string; name: string }[]>(
      `/rest/v1/product_sizes?select=id,name&product_id=eq.${encodeURIComponent(id)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    const { data: oldColors } = await adminApi<{ id: string; name: string }[]>(
      `/rest/v1/product_colors?select=id,name&product_id=eq.${encodeURIComponent(id)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    const { data: existingVariants } = await adminApi<{ id: string; size_id: string | null; color_id: string | null; stock: number; sku: string | null }[]>(
      `/rest/v1/product_variants?select=id,size_id,color_id,stock,sku&product_id=eq.${encodeURIComponent(id)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );

    const sizeIdToOldName = new Map((oldSizes ?? []).map(s => [s.id, s.name]));
    const colorIdToOldName = new Map((oldColors ?? []).map(c => [c.id, c.name]));

    // Index existing variants by (size_name, color_name) key
    const existingByKey = new Map<string, { id: string; stock: number; sku: string | null; size_id: string | null; color_id: string | null }>();
    for (const v of existingVariants ?? []) {
      const key = `${sizeIdToOldName.get(v.size_id ?? '') ?? ''}|${colorIdToOldName.get(v.color_id ?? '') ?? ''}`;
      existingByKey.set(key, { id: v.id, stock: v.stock, sku: v.sku, size_id: v.size_id, color_id: v.color_id });
    }

    // 2. Replace sizes
    await deleteRelated(token, id, 'product_sizes');
    const sizes = JSON.parse(String(form.get('sizes') ?? '[]')) as { name: string }[];
    if (sizes.length > 0) {
      const { error: sizesError } = await adminApi(
        `/rest/v1/product_sizes`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify(
            sizes.map((s, i) => ({ product_id: id, name: s.name, display_order: i })),
          ),
        },
      );
      if (sizesError) throw new Error(sizesError.message ?? 'Failed to update sizes');
    }

    // 3. Replace colors
    await deleteRelated(token, id, 'product_colors');
    const colors = JSON.parse(String(form.get('colors') ?? '[]')) as { name: string; hex: string }[];
    if (colors.length > 0) {
      const { error: colorsError } = await adminApi(
        `/rest/v1/product_colors`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify(
            colors.map((c, i) => ({ product_id: id, name: c.name, hex: c.hex, display_order: i })),
          ),
        },
      );
      if (colorsError) throw new Error(colorsError.message ?? 'Failed to update colors');
    }

    // 4. Sync variants non-destructively
    // Match existing variants by (size_name, color_name) since sizes/colors
    // were just recreated with new IDs. Only delete variants that are no
    // longer present in the form (explicit removal by the user).
    const { data: allSizes } = await adminApi<{ id: string; name: string }[]>(
      `/rest/v1/product_sizes?select=id,name&product_id=eq.${encodeURIComponent(id)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (allSizes === undefined) throw new Error('Failed to load sizes');

    const { data: allColors } = await adminApi<{ id: string; name: string }[]>(
      `/rest/v1/product_colors?select=id,name&product_id=eq.${encodeURIComponent(id)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (allColors === undefined) throw new Error('Failed to load colors');

    const sizeNameToId = new Map((allSizes ?? []).map(s => [s.name, s.id]));
    const colorNameToId = new Map((allColors ?? []).map(c => [c.name, c.id]));

    // Build a set of form variant keys
    const formVariantKeys = new Set<string>();
    for (const v of variants) {
      if (!v.size && !v.color) continue;
      formVariantKeys.add(`${v.size}|${v.color}`);
    }

    // Delete existing variants not in the form (user explicitly removed them)
    for (const existing of existingByKey.values()) {
      if (!formVariantKeys.has(`${sizeIdToOldName.get(existing.size_id ?? '') ?? ''}|${colorIdToOldName.get(existing.color_id ?? '') ?? ''}`)) {
        const { error: deleteError } = await adminApi(
          `/rest/v1/product_variants?id=eq.${encodeURIComponent(existing.id)}`,
          { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } },
        );
        if (deleteError) throw new Error(deleteError.message ?? 'Failed to delete removed variant');
      }
    }

    // Update existing variants and create new ones from the form
    for (const v of variants) {
      if (!v.size && !v.color) continue;
      const sizeId = sizeNameToId.get(v.size) ?? null;
      const colorId = colorNameToId.get(v.color) ?? null;
      if (!sizeId && !colorId) continue;

      const key = `${v.size}|${v.color}`;
      const existing = existingByKey.get(key);

      if (existing) {
        // Update existing variant only if fields changed
        const updates: Record<string, unknown> = {};
        if (sizeId !== existing.size_id) updates.size_id = sizeId;
        if (colorId !== existing.color_id) updates.color_id = colorId;
        if (v.stock !== existing.stock) updates.stock = v.stock;
        if ((v.sku ?? null) !== existing.sku) updates.sku = v.sku ?? null;
        if (Object.keys(updates).length > 0) {
          const { error: updateError } = await adminApi(
            `/rest/v1/product_variants?id=eq.${encodeURIComponent(existing.id)}`,
            {
              method: 'PATCH',
              headers: { Authorization: `Bearer ${token}`, Prefer: 'return=representation' },
              body: JSON.stringify(updates),
            },
          );
          if (updateError) throw new Error(updateError.message ?? 'Failed to update variant');
        }
      } else {
        // Create new variant
        const { error: createError } = await adminApi(`/rest/v1/product_variants`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            product_id: id,
            size_id: sizeId,
            color_id: colorId,
            stock: v.stock,
            sku: v.sku || null,
          }),
        });
        if (createError) throw new Error(createError.message ?? 'Failed to create variant');
      }
    }

    // 5. Replace details
    await deleteRelated(token, id, 'product_details');
    const details = JSON.parse(String(form.get('details') ?? '[]')) as ProductDetailInput[];
    if (details.length > 0) {
      const { error: detailsError } = await adminApi(
        `/rest/v1/product_details`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify(
            details.map((d, i) => ({ product_id: id, label: d.label, value: d.value, display_order: i })),
          ),
        },
      );
      if (detailsError) throw new Error(detailsError.message ?? 'Failed to update details');
    }

    // 6. Replace care instructions
    await deleteRelated(token, id, 'product_care');
    const care = JSON.parse(String(form.get('care') ?? '[]')) as ProductCareInput[];
    if (care.length > 0) {
      const { error: careError } = await adminApi(
        `/rest/v1/product_care`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify(
            care.map((c, i) => ({ product_id: id, instruction: c.instruction, display_order: i })),
          ),
        },
      );
      if (careError) throw new Error(careError.message ?? 'Failed to update care instructions');
    }

    // 7. Replace images
    await deleteRelated(token, id, 'product_images');
    const images = JSON.parse(String(form.get('images') ?? '[]')) as ProductImageInput[];
    if (images.length > 0) {
      const { error: imagesError } = await adminApi(
        `/rest/v1/product_images`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify(
            images.map((img, i) => ({ product_id: id, src: img.src, alt: img.alt || name, display_order: i })),
          ),
        },
      );
      if (imagesError) throw new Error(imagesError.message ?? 'Failed to update images');
    }
  } catch (error) {
    if (productUpdated) {
      invalidateCatalogueCache();
      revalidateCataloguePathsBestEffort(slug);
    }
    throw error;
  }

  invalidateCatalogueCache();
  revalidateCataloguePathsBestEffort(slug);
}

/**
 * Generate missing inventory variants for a product based on its configured
 * size and colour combinations. Creates one product_variants row per unique
 * (size, colour) pair that does not already exist. All new variants are
 * created with zero stock and a generated SKU. Existing variants and their
 * stock quantities are never overwritten.
 *
 * Requires explicit confirmation — this is a write operation that creates
 * new database records.
 */
export async function generateVariants(productId: string): Promise<{ created: number; skipped: number }> {
  const token = await requireAdminToken();

  // Fetch the product for its slug (used in SKU generation)
  const { data: product, error: productError } = await adminApi<{ id: string; slug: string }[]>(
    `/rest/v1/products?select=id,slug&id=eq.${encodeURIComponent(productId)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (productError) throw new Error(productError.message ?? 'Failed to load product');
  const productRow = product?.[0];
  if (!productRow) throw new Error('Product not found');

  // Fetch existing sizes and colours
  const { data: sizes, error: sizesError } = await adminApi<{ id: string; name: string }[]>(
    `/rest/v1/product_sizes?select=id,name&product_id=eq.${encodeURIComponent(productId)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (sizesError) throw new Error(sizesError.message ?? 'Failed to load sizes');

  const { data: colors, error: colorsError } = await adminApi<{ id: string; name: string }[]>(
    `/rest/v1/product_colors?select=id,name&product_id=eq.${encodeURIComponent(productId)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (colorsError) throw new Error(colorsError.message ?? 'Failed to load colors');

  if (!sizes || sizes.length === 0 || !colors || colors.length === 0) {
    return { created: 0, skipped: 0 };
  }

  // Fetch existing variants to avoid duplicates
  const { data: existingVariants, error: variantsError } = await adminApi<{ size_id: string | null; color_id: string | null }[]>(
    `/rest/v1/product_variants?select=size_id,color_id&product_id=eq.${encodeURIComponent(productId)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (variantsError) throw new Error(variantsError.message ?? 'Failed to load existing variants');

  const existingKeys = new Set<string>();
  for (const v of existingVariants ?? []) {
    existingKeys.add(`${v.size_id ?? 'null'}|${v.color_id ?? 'null'}`);
  }

  // Build the slug prefix for SKU generation
  const slugPrefix = productRow.slug
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');

  const variantRows: Array<{ product_id: string; size_id: string; color_id: string; stock: number; sku: string }> = [];
  let created = 0;
  let skipped = 0;

  for (const size of sizes) {
    for (const color of colors) {
      const key = `${size.id}|${color.id}`;
      if (existingKeys.has(key)) {
        skipped += 1;
        continue;
      }
      const sku = `${slugPrefix}-${size.name.toUpperCase()}-${color.name.toUpperCase()}`.replace(/\s+/g, '');
      variantRows.push({
        product_id: productId,
        size_id: size.id,
        color_id: color.id,
        stock: 0,
        sku,
      });
      created += 1;
    }
  }

  if (variantRows.length > 0) {
    const { error: insertError } = await adminApi(`/rest/v1/product_variants`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(variantRows),
    });
    if (insertError) throw new Error(insertError.message ?? 'Failed to create variants');
  }

  invalidateCatalogueCache();
  revalidateCataloguePathsBestEffort();
  return { created, skipped };
}

export async function archiveProduct(id: string): Promise<void> {
  const token = await requireAdminToken();
  const { error } = await adminApi(`/rest/v1/products?id=eq.${id}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ is_active: false }),
  });
  if (error) throw new Error(error.message ?? 'Failed to archive product');
  invalidateCatalogueCache();
  revalidateCataloguePathsBestEffort();
}

export async function unarchiveProduct(id: string): Promise<void> {
  const token = await requireAdminToken();
  const { error } = await adminApi(`/rest/v1/products?id=eq.${id}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ is_active: true }),
  });
  if (error) throw new Error(error.message ?? 'Failed to unarchive product');
  invalidateCatalogueCache();
  revalidateCataloguePathsBestEffort();
}

export async function deleteProduct(id: string): Promise<void> {
  const token = await requireAdminToken();
  const { error } = await adminApi(`/rest/v1/products?id=eq.${id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (error) throw new Error(error.message ?? 'Failed to delete product');
  invalidateCatalogueCache();
  revalidateCataloguePathsBestEffort();
}

/**
 * Duplicate a product. Copies product details and image references, but
 * does NOT copy variants, stock quantities, or SKUs. The duplicated
 * product is created inactive (is_active = false) so the admin must
 * configure actual stock and activate it before it appears in the
 * storefront. A unique slug is generated to avoid collisions.
 */
export async function duplicateProduct(id: string): Promise<{ id: string }> {
  const token = await requireAdminToken();

  // 1. Fetch the original product with its images.
  const { data: original, error: fetchError } = await adminApi<AdminProduct[]>(
    `/rest/v1/products?select=*,images:product_images(*)&id=eq.${encodeURIComponent(id)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (fetchError) throw new Error(fetchError.message ?? 'Failed to fetch product');
  const source = original?.[0];
  if (!source) throw new Error('Product not found');

  // 2. Generate a unique slug.
  const baseSlug = `${source.slug}-copy`;
  let candidateSlug = baseSlug;
  let attempt = 1;
  while (true) {
    const { data: existing } = await adminApi<{ id: string }[]>(
      `/rest/v1/products?select=id&slug=eq.${encodeURIComponent(candidateSlug)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!existing || existing.length === 0) break;
    candidateSlug = `${baseSlug}-${attempt}`;
    attempt += 1;
    if (attempt > 100) throw new Error('Unable to generate a unique slug');
  }

  // 3. Create the duplicated product (inactive until stock is configured).
  const { data: created, error: createError } = await adminApi<{ id: string }[]>(
    `/rest/v1/products`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Prefer: 'return=representation',
      },
      body: JSON.stringify({
        name: `${source.name} (Copy)`,
        slug: candidateSlug,
        category_id: source.category_id,
        description: source.description,
        price: source.price,
        compare_at_price: source.compare_at_price,
        material: source.material,
        is_featured: false,
        is_new: false,
        is_active: false,
      }),
    },
  );
  if (createError) throw new Error(createError.message ?? 'Failed to duplicate product');
  const inserted = Array.isArray(created) ? created[0] : created;
  const newProductId = inserted?.id;
  if (!newProductId) {
    throw new Error('Product was duplicated but no id was returned.');
  }

  // 4. Copy image references (same src URLs, new product_id).
  const images = (source.images ?? []).map((img, i) => ({
    product_id: newProductId,
    src: img.src,
    alt: img.alt,
    display_order: i,
  }));
  if (images.length > 0) {
    const { error: imagesError } = await adminApi(
      `/rest/v1/product_images`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify(images),
      },
    );
    if (imagesError) {
      // Best-effort cleanup: remove the product if image copy failed.
      await adminApi(`/rest/v1/products?id=eq.${newProductId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      throw new Error(imagesError.message ?? 'Failed to copy product images');
    }
  }

  invalidateCatalogueCache();
  revalidateCataloguePathsBestEffort();
  return { id: newProductId };
}

/* ------------------------------------------------------------------ */
/* Inventory — read + write                                            */
/* ------------------------------------------------------------------ */

export type AdminInventoryVariant = {
  id: string;
  product_id: string;
  product_name: string;
  product_slug: string;
  product_is_active: boolean;
  product_image: string | null;
  size_id: string | null;
  size_name: string | null;
  color_id: string | null;
  color_name: string | null;
  color_hex: string | null;
  stock: number;
  sku: string | null;
  updated_at: string | null;
};

type AdminInventoryImage = {
  src: string | null;
  display_order: number | null;
};

type AdminInventoryVariantRow = {
  id: string;
  product_id: string;
  size_id: string | null;
  color_id: string | null;
  stock: number;
  sku: string | null;
  updated_at: string | null;
  product: {
    name: string;
    slug: string;
    is_active: boolean;
    images: AdminInventoryImage[] | null;
  } | null;
  size: { id: string; name: string } | null;
  color: { id: string; name: string; hex: string } | null;
};

function isSupportedProductImageUrl(src: string): boolean {
  if (src.startsWith('/') && !src.startsWith('//')) return true;

  try {
    const url = new URL(src);
    const supabaseHostname = supabaseUrl ? new URL(supabaseUrl).hostname : null;
    return url.protocol === 'https:' && (
      url.hostname === supabaseHostname ||
      url.hostname === 'cdn.shopify.com' ||
      url.hostname === 'houseofavenya.com'
    );
  } catch {
    return false;
  }
}

function getPrimaryProductImage(images: AdminInventoryImage[] | null): string | null {
  const primary = images
    ?.filter(
      (image): image is AdminInventoryImage & { display_order: number } =>
        typeof image.display_order === 'number' && Number.isFinite(image.display_order),
    )
    .reduce((lowest, image) =>
      image.display_order < lowest.display_order ? image : lowest,
    );
  const src = primary?.src?.trim();
  return src && isSupportedProductImageUrl(src) ? src : null;
}

/**
 * Every variant across the catalogue, joined to its product and its
 * size/colour labels.
 */
export async function getAdminInventory(): Promise<AdminInventoryVariant[]> {
  const token = await requireAdminToken();

  const { data, error } = await adminApi<AdminInventoryVariantRow[]>(
    `/rest/v1/product_variants?select=id,product_id,size_id,color_id,stock,sku,updated_at,product:products(id,name,slug,is_active,images:product_images(src,display_order)),size:product_sizes(id,name),color:product_colors(id,name,hex)`,
    { headers: { Authorization: `Bearer ${token}` } },
  );

  if (error) throw new Error(error.message ?? 'Failed to load inventory');
  return (data ?? []).map((row) => {
    if (!row.product) {
      throw new Error(`Inventory variant ${row.id} is missing its product relation`);
    }

    return {
      id: row.id,
      product_id: row.product_id,
      product_name: row.product.name,
      product_slug: row.product.slug,
      product_is_active: row.product.is_active,
      product_image: getPrimaryProductImage(row.product.images),
      size_id: row.size_id,
      size_name: row.size?.name ?? null,
      color_id: row.color_id,
      color_name: row.color?.name ?? null,
      color_hex: row.color?.hex ?? null,
      stock: row.stock,
      sku: row.sku,
      updated_at: row.updated_at,
    };
  });
}

/** Update a single variant's stock level. */
export async function updateVariantStock(
  variantId: string,
  stock: number,
): Promise<void> {
  const token = await requireAdminToken();
  const validatedId = validateVariantId(variantId);
  if (!validatedId) throw new Error('A variant id is required');
  const validatedStock = validateStockValue(stock);
  if (!validatedStock.ok) throw new Error(validatedStock.error);

  const { data, error } = await adminApi<{ id: string; stock: number }[]>(
    `/rest/v1/product_variants?id=eq.${encodeURIComponent(validatedId)}`,
    {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, Prefer: 'return=representation' },
      body: JSON.stringify({ stock: validatedStock.stock }),
    },
  );
  if (error) throw new Error(error.message ?? 'Failed to update stock');
  if (!Array.isArray(data) || data.length !== 1 || data[0].id !== validatedId) {
    throw new Error('Variant not found');
  }
  invalidateCatalogueCache();
  revalidateCataloguePathsBestEffort();
}

/** Update stock for many variants in one call. */
export async function bulkUpdateVariantStock(
  rows: { id: string; stock: number }[],
): Promise<void> {
  const token = await requireAdminToken();
  const validated = validateBulkStockRows(rows);
  if (!validated.ok) throw new Error(validated.error);
  const normalizedRows = validated.rows;

  const originals = new Map<string, number>();
  {
    const ids = normalizedRows.map((row) => row.id).join(',');
    const { data, error } = await adminApi<{ id: string; stock: number }[]>(
      `/rest/v1/product_variants?select=id,stock&id=in.(${encodeURIComponent(ids)})`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (error) throw new Error(error.message ?? 'Failed to load current stock');
    for (const row of data ?? []) {
      originals.set(row.id, row.stock);
    }
    const missing = normalizedRows.filter((row) => !originals.has(row.id));
    if (missing.length > 0) {
      throw new Error(`Variant not found: ${missing.map((row) => row.id).join(', ')}`);
    }
  }

  const succeeded: BulkStockRow[] = [];
  let firstError: string | null = null;
  for (const row of normalizedRows) {
    const { data, error } = await adminApi<{ id: string; stock: number }[]>(
      `/rest/v1/product_variants?id=eq.${encodeURIComponent(row.id)}`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, Prefer: 'return=representation' },
        body: JSON.stringify({ stock: row.stock }),
      },
    );
    if (error) {
      firstError = error.message ?? 'Failed to update stock';
      break;
    }
    if (!Array.isArray(data) || data.length !== 1 || data[0].id !== row.id) {
      firstError = `Variant not found: ${row.id}`;
      break;
    }
    succeeded.push(row);
  }

  if (firstError) {
    const rollbackFailures: string[] = [];
    for (const row of succeeded) {
      const original = originals.get(row.id);
      if (original === undefined) continue;
      const { error: rollbackError } = await adminApi(
        `/rest/v1/product_variants?id=eq.${encodeURIComponent(row.id)}`,
        {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify({ stock: original }),
        },
      );
      if (rollbackError) {
        rollbackFailures.push(row.id);
      }
    }
    if (succeeded.length > 0) {
      invalidateCatalogueCache();
      revalidateCataloguePathsBestEffort();
    }
    throw new Error(
      rollbackFailures.length > 0
        ? `${firstError}. Some changes could not be rolled back for variants: ${rollbackFailures.join(', ')}`
        : firstError,
    );
  }

  invalidateCatalogueCache();
  revalidateCataloguePathsBestEffort();
}
