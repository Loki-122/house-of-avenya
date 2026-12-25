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
import { getCanonicalProductImages, type StoredProductImage } from './image-utils';
import { validateBulkStockRows, validateStockValue, validateVariantId, type BulkStockRow } from './stock-validation';

import { getSupabasePublicConfig } from './supabase-env';
import { planMissingVariants } from './variant-generation';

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
/* Global catalogue helpers (single source of truth)                   */
/* ------------------------------------------------------------------ */

type AdminSizeRow = { id: string; name: string };
type AdminColourRow = { id: string; name: string; hex: string };

type AdminProductWithSelections = AdminProduct & {
  size_selections?: {
    size_id: string;
    size: { id: string; name: string; display_order: number };
  }[];
  colour_selections?: {
    colour_id: string;
    colour: { id: string; name: string; hex: string; display_order: number };
  }[];
};

async function resolveGlobalSize(token: string, name: string): Promise<string> {
  const trimmed = name.trim();
  const { data: existing } = await adminApi<Array<{ id: string; name: string }>>(
    `/rest/v1/sizes?select=id,name&name=eq.${encodeURIComponent(trimmed)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (existing?.[0]?.id) return existing[0].id;
  const { data: inserted, error } = await adminApi<Array<{ id: string; name: string }>>(
    '/rest/v1/sizes',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Prefer: 'return=representation' },
      body: JSON.stringify([{ name: trimmed, display_order: 0 }]),
    },
  );
  if (error) throw new Error(error.message ?? 'Failed to create size');
  const id = inserted?.[0]?.id;
  if (!id) throw new Error('Failed to create size: no id returned');
  return id;
}

async function resolveGlobalColour(token: string, name: string, hex: string): Promise<string> {
  const trimmed = name.trim();
  const { data: existing } = await adminApi<Array<{ id: string; name: string }>>(
    `/rest/v1/colours?select=id,name&name=eq.${encodeURIComponent(trimmed)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (existing?.[0]?.id) return existing[0].id;
  const { data: inserted, error } = await adminApi<Array<{ id: string; name: string }>>(
    '/rest/v1/colours',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Prefer: 'return=representation' },
      body: JSON.stringify([{ name: trimmed, hex: hex || '#000000', display_order: 0 }]),
    },
  );
  if (error) throw new Error(error.message ?? 'Failed to create colour');
  const id = inserted?.[0]?.id;
  if (!id) throw new Error('Failed to create colour: no id returned');
  return id;
}

async function ensureProductSizeSelection(token: string, productId: string, sizeId: string): Promise<void> {
  const { error } = await adminApi(`/rest/v1/product_size_selection?on_conflict=product_id,size_id`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, Prefer: 'resolution=merge-duplicates' },
    body: JSON.stringify([{ product_id: productId, size_id: sizeId }]),
  });
  if (error) {
    // Idempotent: ignore only the exact product_size_selection unique constraint violation.
    const msg = String(error.message ?? error ?? '');
    if (msg.includes('product_size_selection_product_id_size_id_key')) {
      return;
    }
    throw new Error(error.message ?? 'Failed to create product size selection');
  }
}

async function ensureProductColourSelection(token: string, productId: string, colourId: string): Promise<void> {
  const { error } = await adminApi(`/rest/v1/product_colour_selection?on_conflict=product_id,colour_id`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, Prefer: 'resolution=merge-duplicates' },
    body: JSON.stringify([{ product_id: productId, colour_id: colourId }]),
  });
  if (error) {
    const msg = String(error.message ?? error ?? '');
    if (msg.includes('product_colour_selection_product_id_colour_id_key')) {
      return;
    }
    throw new Error(error.message ?? 'Failed to create product colour selection');
  }
}

/**
 * Map the global selection junction rows (joined to the global catalogue)
 * onto the AdminProduct shape. Legacy product_sizes/product_colors are no
 * longer used for Admin rendering — they remain a read-only reference only.
 */
function applyProductSelections(rows: AdminProductWithSelections[]): AdminProduct[] {
  return rows.map(({ size_selections, colour_selections, ...rest }) => ({
    ...rest,
    images: getCanonicalProductImages((rest.images ?? []) as StoredProductImage[]),
    sizes: (size_selections ?? []).map((s) => ({
      id: s.size.id,
      name: s.size.name,
      display_order: s.size.display_order,
    })),
    colors: (colour_selections ?? []).map((c) => ({
      id: c.colour.id,
      name: c.colour.name,
      hex: c.colour.hex,
      display_order: c.colour.display_order,
    })),
  })) as AdminProduct[];
}

/** Returns the set of variant SKUs currently stored (for collision checks). */
async function fetchExistingSkus(token: string, skus: string[]): Promise<Set<string>> {
  const unique = Array.from(new Set(skus.filter((s): s is string => !!s)));
  if (unique.length === 0) return new Set();
  const { data, error } = await adminApi<{ sku: string | null }[]>(
    `/rest/v1/product_variants?select=sku&sku=in.(${encodeURIComponent(unique.join(','))})`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (error) throw new Error(error.message ?? 'Failed to check SKU uniqueness');
  return new Set((data ?? []).map((r) => r.sku).filter((s): s is string => !!s));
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
export type ProductImageInput = {
  src: string;
  alt: string;
  /** When true, the image is a size chart and should render with
   * object-fit: contain to preserve its full aspect ratio. Persisted
   * via the `alt` field (set to "Size chart") since product_images
   * has no dedicated column. */
  isSizeChart?: boolean;
};

/* ------------------------------------------------------------------ */
/* Read operations                                                     */
/* ------------------------------------------------------------------ */

export async function getAdminProducts(): Promise<AdminProduct[]> {
  const token = await requireAdminToken();

  const { data, error } = await adminApi<AdminProductWithSelections[]>(
    `/rest/v1/products?select=*,category:categories(name,slug),images:product_images(*),size_selections:product_size_selection(size_id,size:sizes(id,name,display_order)),colour_selections:product_colour_selection(colour_id,colour:colours(id,name,hex,display_order)),variants:product_variants(*),details:product_details(*),care:product_care(*)&order=created_at.desc`,
    { headers: { Authorization: `Bearer ${token}` } },
  );

  if (error) throw new Error(error.message ?? 'Failed to fetch products');
  return applyProductSelections(data ?? []);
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

const { data, error } = await adminApi<AdminProductWithSelections[]>(
    `/rest/v1/products?select=*,category:categories(name,slug),images:product_images(*),size_selections:product_size_selection(size_id,size:sizes(id,name,display_order)),colour_selections:product_colour_selection(colour_id,colour:colours(id,name,hex,display_order)),variants:product_variants(*),details:product_details(*),care:product_care(*)&id=eq.${encodeURIComponent(id)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );

  if (error) return null;
  return applyProductSelections(data ?? [])[0] ?? null;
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

  let productId: string = '';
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

    // 2. Resolve global sizes/colours from the form's selections and from the
    //    submitted variants, then maintain product selection associations so
    //    they match the form. Global names are unique, so resolution by name
    //    is unambiguous and idempotent — no duplicate global records.
    const allSizeNames = new Set<string>();
    const allColourNames = new Set<string>();
    for (const s of (JSON.parse(String(form.get('sizes') ?? '[]')) as Array<{ name: string }>)) {
      if (s.name.trim()) allSizeNames.add(s.name.trim());
    }
    for (const c of (JSON.parse(String(form.get('colors') ?? '[]')) as Array<{ name: string }>)) {
      if (c.name.trim()) allColourNames.add(c.name.trim());
    }
    for (const v of variants) {
      if (!v.size && !v.color) continue;
      if (v.size) allSizeNames.add(v.size.trim());
      if (v.color) allColourNames.add(v.color.trim());
    }

    const sizeIdByName = new Map<string, string>();
    if (allSizeNames.size > 0) {
      for (const name of allSizeNames) {
        const id = await resolveGlobalSize(token, name);
        sizeIdByName.set(name, id);
        await ensureProductSizeSelection(token, productId, id);
      }
    }

    const colourIdByName = new Map<string, string>();
    if (allColourNames.size > 0) {
      for (const name of allColourNames) {
        const id = await resolveGlobalColour(token, name, '#000000');
        colourIdByName.set(name, id);
        await ensureProductColourSelection(token, productId, id);
      }
    }

    const variantRows: Array<{ product_id: string; size_id: string; color_id: string; stock: number; sku: string | null; is_active: boolean }> = [];
    const seenCombos = new Set<string>();
    const submittedSkus: string[] = [];

    for (const v of variants) {
      if (!v.size && !v.color) continue;
      const sizeId = sizeIdByName.get(v.size.trim()) ?? null;
      const colourId = colourIdByName.get(v.color.trim()) ?? null;
      if (!sizeId || !colourId) {
        throw new Error(`Variant "${v.size} / ${v.color}" does not have a matching size and colour`);
      }
      const key = `${sizeId}|${colourId}`;
      if (seenCombos.has(key)) throw new Error(`Duplicate variant: ${v.size} / ${v.color}`);
      seenCombos.add(key);
      if (v.sku) submittedSkus.push(v.sku);
      variantRows.push({
        product_id: productId,
        size_id: sizeId,
        color_id: colourId,
        stock: v.stock,
        sku: v.sku || null,
        is_active: true,
      });
    }

    if (variantRows.length === 0) {
      throw new Error('At least one variant is required');
    }

    // Prevent SKU collisions before inserting.
    const existingSkus = await fetchExistingSkus(token, submittedSkus);
    const skuCollisions = submittedSkus.filter((s) => existingSkus.has(s));
    if (skuCollisions.length > 0) {
      throw new Error(`Duplicate SKU(s): ${skuCollisions.join(', ')}`);
    }

    // 3. Create variants (new product: all rows are new and defined here).
    const { error: variantsError } = await adminApi('/rest/v1/product_variants', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(variantRows),
    });
    if (variantsError) throw new Error(variantsError.message ?? 'Failed to create variants');

    // 4. Create details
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

    // 5. Create care instructions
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

    // 6. Create images
    const images = JSON.parse(String(form.get('images') ?? '[]')) as ProductImageInput[];
    if (images.length > 0) {
      const { error: imagesError } = await adminApi(
        `/rest/v1/product_images`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify(
            images.map((img, i) => ({
              product_id: productId,
              src: img.src,
              alt: img.isSizeChart ? 'Size chart' : (img.alt || name),
              display_order: i,
            })),
          ),
        },
      );
      if (imagesError) throw new Error(imagesError.message ?? 'Failed to create images');
    }
  } catch (error) {
    if (firstWriteSucceeded) {
      // The product row already exists. Undo the partial create so a failed
      // save never leaves an active product with missing variants or relations.
      let cleanupError: string | null = null;
      try {
        const { error: deleteError } = await adminApi(
          `/rest/v1/products?id=eq.${productId}`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          },
        );
        if (deleteError) cleanupError = deleteError.message ?? 'Delete reported an error without a message';
      } catch (cleanupErr) {
        cleanupError =
          cleanupErr instanceof Error ? cleanupErr.message : 'Unknown cleanup error';
      }

      invalidateCatalogueCache();
      revalidateCataloguePathsBestEffort(slug);

      if (cleanupError) {
        const originalMessage =
          error instanceof Error ? error.message : String(error);
        throw new Error(
          `Product was created but could not be removed after the failure: ${cleanupError} (product id ${productId}). Remove it manually. Original error: ${originalMessage}`,
        );
      }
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

  // Capture the existing slug before any change, so we can purge the old
  // product URL from the Full Route Cache if the slug is edited.
  const existingProduct = await getAdminProductById(id);
  if (!existingProduct) {
    throw new Error('Product not found');
  }
  const oldSlug = existingProduct.slug;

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

  // ------------------------------------------------------------------
  // Resolve global sizes/colours and maintain product selection associations.
  // ------------------------------------------------------------------
  const formSizes = JSON.parse(String(form.get('sizes') ?? '[]')) as Array<{
    id: string;
    name: string;
  }>;
  const formColors = JSON.parse(String(form.get('colors') ?? '[]')) as Array<{
    id: string;
    name: string;
    hex: string;
  }>;

  const sizeIdByName = new Map<string, string>();
  for (const s of formSizes) {
    const name = s.name.trim();
    if (!name) continue;
    // Use a real global id directly; resolve placeholder/missing ids by name
    // (global names are unique, so this is unambiguous and idempotent).
    let gid = s.id && !String(s.id).startsWith('new-') ? String(s.id) : undefined;
    if (!gid) {
      gid = await resolveGlobalSize(token, name);
    }
    sizeIdByName.set(name, gid);
  }

  const colourIdByName = new Map<string, string>();
  for (const c of formColors) {
    const name = c.name.trim();
    if (!name) continue;
    let gid = c.id && !String(c.id).startsWith('new-') ? String(c.id) : undefined;
    if (!gid) {
      gid = await resolveGlobalColour(token, name, c.hex || '#000000');
    }
    colourIdByName.set(name, gid);
  }

  // Synchronize size selections to exactly match the form. Additions are
  // inserted idempotently; removals are deleted. Variants are never deleted.
  const { data: currentSizeSelections } = await adminApi<{ size_id: string }[]>(
    `/rest/v1/product_size_selection?select=size_id&product_id=eq.${encodeURIComponent(id)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const currentSizeIds = new Set((currentSizeSelections ?? []).map((r) => r.size_id));
  const targetSizeIds = new Set([...sizeIdByName.values()].filter(Boolean));
  const sizesToRemove = [...currentSizeIds].filter((sid) => !targetSizeIds.has(sid));
  const sizesToAdd = [...targetSizeIds].filter((sid) => !currentSizeIds.has(sid));

  if (sizesToRemove.length > 0) {
    const { error: delError } = await adminApi(
      `/rest/v1/product_size_selection?product_id=eq.${encodeURIComponent(id)}&size_id=in.(${encodeURIComponent(sizesToRemove.join(','))})`,
      { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } },
    );
    if (delError) throw new Error(delError.message ?? 'Failed to remove product size selections');
  }
  if (sizesToAdd.length > 0) {
    const { error: insError } = await adminApi(
      '/rest/v1/product_size_selection?on_conflict=product_id,size_id',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Prefer: 'resolution=merge-duplicates',
        },
        body: JSON.stringify(sizesToAdd.map((sid) => ({ product_id: id, size_id: sid }))),
      },
    );
    if (insError) throw new Error(insError.message ?? 'Failed to add product size selections');
  }

  // Synchronize colour selections to exactly match the form.
  const { data: currentColourSelections } = await adminApi<{ colour_id: string }[]>(
    `/rest/v1/product_colour_selection?select=colour_id&product_id=eq.${encodeURIComponent(id)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const currentColourIds = new Set((currentColourSelections ?? []).map((r) => r.colour_id));
  const targetColourIds = new Set([...colourIdByName.values()].filter(Boolean));
  const coloursToRemove = [...currentColourIds].filter((cid) => !targetColourIds.has(cid));
  const coloursToAdd = [...targetColourIds].filter((cid) => !currentColourIds.has(cid));

  if (coloursToRemove.length > 0) {
    const { error: delError } = await adminApi(
      `/rest/v1/product_colour_selection?product_id=eq.${encodeURIComponent(id)}&colour_id=in.(${encodeURIComponent(coloursToRemove.join(','))})`,
      { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } },
    );
    if (delError) throw new Error(delError.message ?? 'Failed to remove product colour selections');
  }
  if (coloursToAdd.length > 0) {
    const { error: insError } = await adminApi(
      '/rest/v1/product_colour_selection?on_conflict=product_id,colour_id',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Prefer: 'resolution=merge-duplicates',
        },
        body: JSON.stringify(coloursToAdd.map((cid) => ({ product_id: id, colour_id: cid }))),
      },
    );
    if (insError) throw new Error(insError.message ?? 'Failed to add product colour selections');
  }

  try {
    // 2. Load existing variants, keyed by global (size_id, color_id).
    type ExistingVariant = {
      id: string;
      stock: number;
      sku: string | null;
      size_id: string | null;
      color_id: string | null;
    };
    const { data: existingVariants } = await adminApi<ExistingVariant[]>(
      `/rest/v1/product_variants?select=id,size_id,color_id,stock,sku&product_id=eq.${encodeURIComponent(id)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );

    const existingByKey = new Map<string, ExistingVariant>();
    for (const v of existingVariants ?? []) {
      existingByKey.set(`${v.size_id ?? 'null'}::${v.color_id ?? 'null'}`, v);
    }

    const formKeys = new Set<string>();
    const toUpsert: Array<{
      existing: ExistingVariant | null;
      sizeId: string;
      colourId: string;
      stock: number;
      sku: string | null;
    }> = [];

    for (const v of variants) {
      if (!v.size && !v.color) continue;
      const sizeName = v.size.trim();
      const colorName = v.color.trim();
      if (!sizeName || !colorName) {
        throw new Error('Each variant must have both a size and a colour');
      }

      const sizeId = sizeIdByName.get(sizeName) ?? await resolveGlobalSize(token, sizeName);
      const colourId = colourIdByName.get(colorName) ?? await resolveGlobalColour(token, colorName, '#000000');
      if (!sizeId || !colourId) {
        // Should not happen: resolveGlobalSize/resolveGlobalColour always
        // return an id (creating the global record if needed). Defensively
        // skip so we never create a variant without a resolved option.
        continue;
      }

      const key = `${sizeId}::${colourId}`;
      if (formKeys.has(key)) throw new Error(`Duplicate variant: ${sizeName} / ${colorName}`);
      formKeys.add(key);
      toUpsert.push({
        existing: existingByKey.get(key) ?? null,
        sizeId,
        colourId,
        stock: v.stock,
        sku: v.sku || null,
      });
    }

    // SKU collision check: a submitted SKU must not already belong to a
    // different variant (SKU is globally unique). An unchanged variant keeps
    // its own SKU; a brand-new variant must not take an existing SKU.
    const skusToCheck = toUpsert.filter((o) => o.sku).map((o) => o.sku);
    if (skusToCheck.length > 0) {
      const uniqueSkus = Array.from(new Set(skusToCheck));
      const { data: skuRows } = await adminApi<Array<{ id: string; product_id: string; sku: string | null }>>(
        `/rest/v1/product_variants?select=id,product_id,sku&sku=in.(${encodeURIComponent(uniqueSkus.join(','))})`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      const bySku = new Map<string, Array<{ id: string; product_id: string; sku: string | null }>>();
      for (const r of skuRows ?? []) {
        const list = bySku.get(r.sku ?? '') ?? [];
        list.push(r);
        bySku.set(r.sku ?? '', list);
      }
      for (const op of toUpsert) {
        if (!op.sku) continue;
        const existingId = op.existing?.id ?? '';
        const collides = (bySku.get(op.sku) ?? []).some((m) => m.id !== existingId);
        if (collides) throw new Error(`Duplicate SKU: ${op.sku}`);
      }
    }

    // Variants are never deleted — removing a size/colour from the form only
    // removes the selection; existing variant rows (IDs, SKUs, stock) are
    // preserved so historical inventory and order references are never lost.
    // Auto-create missing size × colour combinations with stock zero.
    const autoCreateRows: Array<{
      product_id: string;
      size_id: string;
      color_id: string;
      stock: number;
      sku: null;
    }> = [];
    for (const s of formSizes) {
      const sName = s.name.trim();
      if (!sName) continue;
      const sizeId = sizeIdByName.get(sName);
      if (!sizeId) continue;
      for (const c of formColors) {
        const cName = c.name.trim();
        if (!cName) continue;
        const colourId = colourIdByName.get(cName);
        if (!colourId) continue;
        const key = `${sizeId}::${colourId}`;
        if (formKeys.has(key)) continue;
        formKeys.add(key);
        if (existingByKey.has(key)) continue; // variant already exists — preserve it
        autoCreateRows.push({ product_id: id, size_id: sizeId, color_id: colourId, stock: 0, sku: null });
      }
    }
    if (autoCreateRows.length > 0) {
      const { error: autoCreateError } = await adminApi('/rest/v1/product_variants', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify(autoCreateRows),
      });
      if (autoCreateError) throw new Error(autoCreateError.message ?? 'Failed to auto-create variants');
    }

    // Update existing variants (preserve ID/SKU/stock unless changed) or
    // create brand-new ones with the stock supplied by the admin.
    for (const op of toUpsert) {
      if (op.existing) {
        const updates: Record<string, unknown> = {};
        if (op.sizeId !== op.existing.size_id) updates.size_id = op.sizeId;
        if (op.colourId !== op.existing.color_id) updates.color_id = op.colourId;
        if (op.stock !== op.existing.stock) updates.stock = op.stock;
        if (op.sku !== op.existing.sku) updates.sku = op.sku;
        if (Object.keys(updates).length > 0) {
          const { error: updateError } = await adminApi(
            `/rest/v1/product_variants?id=eq.${encodeURIComponent(op.existing.id)}`,
            {
              method: 'PATCH',
              headers: {
                Authorization: `Bearer ${token}`,
                Prefer: 'return=representation',
              },
              body: JSON.stringify(updates),
            },
          );
          if (updateError) throw new Error(updateError.message ?? 'Failed to update variant');
        }
      } else {
        const { error: createError } = await adminApi('/rest/v1/product_variants', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            product_id: id,
            size_id: op.sizeId,
            color_id: op.colourId,
            stock: op.stock,
            sku: op.sku,
          }),
        });
        if (createError) throw new Error(createError.message ?? 'Failed to create variant');
      }
    }

    // 4. Replace details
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

    // 5. Replace care instructions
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

    // 6. Replace images
    await deleteRelated(token, id, 'product_images');
    const images = JSON.parse(String(form.get('images') ?? '[]')) as ProductImageInput[];
    if (images.length > 0) {
      const { error: imagesError } = await adminApi(
        `/rest/v1/product_images`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify(
            images.map((img, i) => ({ product_id: id, src: img.src, alt: img.isSizeChart ? 'Size chart' : (img.alt || name), display_order: i })),
          ),
        },
      );
      if (imagesError) throw new Error(imagesError.message ?? 'Failed to update images');
    }

  } catch (error) {
    if (productUpdated) {
      invalidateCatalogueCache();
      revalidateCataloguePathsBestEffort(slug);
      if (oldSlug && oldSlug !== slug) {
        revalidateCataloguePathsBestEffort(oldSlug);
      }
    }
    throw error;
  }

  invalidateCatalogueCache();
  revalidateCataloguePathsBestEffort(slug);
  if (oldSlug && oldSlug !== slug) {
    revalidateCataloguePathsBestEffort(oldSlug);
  }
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

  // Fetch the product's global sizes and colours via selection junctions.
  const { data: selectedSizeRows, error: selSizeError } = await adminApi<Array<{ size_id: string; size: { id: string; name: string } }>>(
    `/rest/v1/product_size_selection?select=size_id,size:sizes(id,name)&product_id=eq.${encodeURIComponent(productId)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (selSizeError) throw new Error(selSizeError.message ?? 'Failed to load product sizes');

  const { data: selectedColourRows, error: selColorError } = await adminApi<Array<{ colour_id: string; colour: { id: string; name: string } }>>(
    `/rest/v1/product_colour_selection?select=colour_id,colour:colours(id,name)&product_id=eq.${encodeURIComponent(productId)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (selColorError) throw new Error(selColorError.message ?? 'Failed to load product colours');

  const sizes = (selectedSizeRows ?? []).map((s) => ({ id: s.size.id, name: s.size.name }));
  const colors = (selectedColourRows ?? []).map((c) => ({ id: c.colour.id, name: c.colour.name }));

  if (sizes.length === 0 || colors.length === 0) {
    return { created: 0, skipped: 0 };
  }

  // Fetch existing variants (ids + SKUs) for this product.
  const { data: existingVariants, error: variantsError } = await adminApi<{ id: string; size_id: string | null; color_id: string | null; sku: string | null }[]>(
    `/rest/v1/product_variants?select=id,size_id,color_id,sku&product_id=eq.${encodeURIComponent(productId)}`,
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

  const plan = planMissingVariants({
    productId,
    sizes,
    colours: colors,
    existingKeys,
    existingSkus: (existingVariants ?? []).map((v) => v.sku).filter((s): s is string => !!s),
    slugPrefix,
  });

  if (plan.rows.length > 0) {
    const { error: insertError } = await adminApi('/rest/v1/product_variants', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(plan.rows),
    });
    if (insertError) throw new Error(insertError.message ?? 'Failed to create variants');
  }

  invalidateCatalogueCache();
  revalidateCataloguePathsBestEffort();
  return { created: plan.created, skipped: plan.skipped };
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

export async function productHasOrderHistory(id: string): Promise<boolean> {
  const token = await requireAdminToken();
  const { data, error } = await adminApi<{ id: string }[]>(
    `/rest/v1/order_items?product_id=eq.${encodeURIComponent(id)}&select=id&limit=1`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (error) throw new Error(error.message ?? 'Failed to check order history');
  return (data?.length ?? 0) > 0;
}

export async function variantHasOrderHistory(variant: AdminInventoryVariant): Promise<boolean> {
  const token = await requireAdminToken();
  // 1. Check by stable variant_id (newer orders — most reliable).
  const { data: byVariant, error: vErr } = await adminApi<{ id: string }[]>(
    `/rest/v1/order_items?variant_id=eq.${encodeURIComponent(variant.id)}&select=id&limit=1`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (vErr) throw new Error(vErr.message ?? 'Failed to check variant order history');
  if ((byVariant?.length ?? 0) > 0) return true;

  // 2. Fall back to legacy name matching for orders without variant_id.
  const params = [`product_id=eq.${encodeURIComponent(variant.product_id)}`, 'variant_id=is.null'];
  if (variant.size_name) {
    params.push(`size=eq.${encodeURIComponent(variant.size_name)}`);
  } else {
    params.push('size=is.null');
  }
  if (variant.color_name) {
    params.push(`color=eq.${encodeURIComponent(variant.color_name)}`);
  } else {
    params.push('color=is.null');
  }
  params.push('select=id&limit=1');
  const { data, error } = await adminApi<{ id: string }[]>(
    `/rest/v1/order_items?${params.join('&')}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (error) throw new Error(error.message ?? 'Failed to check variant order history');
  return (data?.length ?? 0) > 0;
}

export async function deleteVariant(variantId: string): Promise<void> {
  const token = await requireAdminToken();
  const validatedId = validateVariantId(variantId);
  if (!validatedId) throw new Error('A variant id is required');
  const { data, error } = await adminApi<{ id: string }[]>(
    `/rest/v1/product_variants?id=eq.${encodeURIComponent(validatedId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}`, Prefer: 'return=representation' },
    },
  );
  if (error) throw new Error(error.message ?? 'Failed to delete variant');
  if (!Array.isArray(data) || data.length !== 1) {
    throw new Error('Variant not found');
  }
  invalidateCatalogueCache();
  revalidateCataloguePathsBestEffort();
}

export async function archiveVariant(variantId: string): Promise<void> {
  const token = await requireAdminToken();
  const validatedId = validateVariantId(variantId);
  if (!validatedId) throw new Error('A variant id is required');
  const { data, error } = await adminApi<{ id: string }[]>(
    `/rest/v1/product_variants?id=eq.${encodeURIComponent(validatedId)}`,
    {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, Prefer: 'return=representation' },
      body: JSON.stringify({ is_active: false }),
    },
  );
  if (error) throw new Error(error.message ?? 'Failed to archive variant');
  if (!Array.isArray(data) || data.length !== 1) {
    throw new Error('Variant not found');
  }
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
    alt: img.alt.toLowerCase().includes('size chart') ? 'Size chart' : img.alt,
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
    `/rest/v1/product_variants?select=id,product_id,size_id,color_id,stock,sku,updated_at,product:products(id,name,slug,is_active,images:product_images(src,display_order)),size:sizes(id,name),color:colours(id,name,hex)`,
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
  productSlug?: string,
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
  revalidateCataloguePathsBestEffort(productSlug);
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
  const slugsByVariant = new Map<string, string>();
  {
    const ids = normalizedRows.map((row) => row.id).join(',');
    const { data, error } = await adminApi<{ id: string; stock: number; product: { slug: string } | null }[]>(
      `/rest/v1/product_variants?select=id,stock,product:products(slug)&id=in.(${encodeURIComponent(ids)})`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (error) throw new Error(error.message ?? 'Failed to load current stock');
    for (const row of data ?? []) {
      originals.set(row.id, row.stock);
      if (row.product?.slug) slugsByVariant.set(row.id, row.product.slug);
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
      if (rollbackFailures.length > 0) {
        const failedSlugs = new Set(
          rollbackFailures
            .map((id) => slugsByVariant.get(id))
            .filter(Boolean) as string[],
        );
        for (const slug of failedSlugs) {
          revalidateCataloguePathsBestEffort(slug);
        }
      }
    }
    throw new Error(
      rollbackFailures.length > 0
        ? `${firstError}. Some changes could not be rolled back for variants: ${rollbackFailures.join(', ')}`
        : firstError,
    );
  }

  invalidateCatalogueCache();
  const uniqueSlugs = new Set(succeeded.map((row) => slugsByVariant.get(row.id)).filter(Boolean) as string[]);
  for (const slug of uniqueSlugs) {
    revalidateCataloguePathsBestEffort(slug);
  }
}
