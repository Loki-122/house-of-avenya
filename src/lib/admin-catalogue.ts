'use server';

/**
 * Server actions for global catalogue size & colour management.
 *
 * Follows the same security pattern as admin-products.ts:
 *  1. Validates the signed admin cookie and its fixed eight-hour expiry.
 *  2. Verifies the access token with Supabase Auth and checks the role under RLS.
 *  3. Uses the user's own JWT so PostgREST evaluates the request as
 *     `authenticated` and the admin RLS policies apply.
 *
 * All functions assume the corrective migrations
 * `20261221000002_global_sizes_colours_corrective.sql` and
 * `20261221000003_global_sizes_colours_corrective_rpcs.sql` have been applied
 * (sizes, colours, product_size_selection, product_colour_selection,
 * product_variants.is_active).
 */

import { revalidatePath } from 'next/cache';
import { requireAdminToken } from './admin-auth';
import { invalidateCatalogueCache } from './catalog';
import { planMissingVariants } from './variant-generation';

import { getSupabasePublicConfig } from './supabase-env';

const { url: supabaseUrl, anonKey: supabaseAnonKey } = getSupabasePublicConfig();

export type AdminSize = {
  id: string;
  name: string;
  is_active: boolean;
  display_order: number;
  created_at: string;
};

export type AdminColour = {
  id: string;
  name: string;
  hex: string;
  is_active: boolean;
  display_order: number;
  created_at: string;
};

export type ProductVariantAdmin = {
  id: string;
  size_id: string | null;
  color_id: string | null;
  size_name: string | null;
  color_name: string | null;
  stock: number;
  sku: string | null;
  is_active: boolean;
};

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

function revalidateCatalogueAndProductPaths(): void {
  revalidatePath('/');
  revalidatePath('/women');
  revalidatePath('/collections');
  revalidatePath('/new-arrivals');
  revalidatePath('/admin/products');
  revalidatePath('/admin/catalogue');
}

async function assertNotReferenced(
  kind: 'size' | 'colour',
  id: string,
): Promise<void> {
  const token = await getAccessToken();
  const selectionTable =
    kind === 'size' ? 'product_size_selection' : 'product_colour_selection';
  const selectionIdColumn = kind === 'size' ? 'size_id' : 'colour_id';
  const variantIdColumn = kind === 'size' ? 'size_id' : 'color_id';

  const [selectionResult, variantResult] = await Promise.all([
    adminApi<{ id: string }[]>(
      `/rest/v1/${selectionTable}?select=id&${selectionIdColumn}=eq.${encodeURIComponent(id)}&limit=1`,
      { headers: { Authorization: `Bearer ${token}` } },
    ),
    adminApi<{ id: string }[]>(
      `/rest/v1/product_variants?select=id&${variantIdColumn}=eq.${encodeURIComponent(id)}&limit=1`,
      { headers: { Authorization: `Bearer ${token}` } },
    ),
  ]);

  if (selectionResult.error) {
    throw new Error(
      selectionResult.error.message ?? `Failed to check ${kind} usage`,
    );
  }
  if (variantResult.error) {
    throw new Error(variantResult.error.message ?? 'Failed to check variant usage');
  }

  if ((selectionResult.data?.length ?? 0) > 0 || (variantResult.data?.length ?? 0) > 0) {
    throw new Error(
      `This ${kind} is still used by products or variants. Remove it from those products first, or disable it instead of deleting it.`,
    );
  }
}

/* ------------------------------------------------------------------ */
/* Sizes                                                              */
/* ------------------------------------------------------------------ */

export async function getAdminSizes(): Promise<AdminSize[]> {
  const { data, error } = await adminApi<AdminSize[]>(
    '/rest/v1/sizes?select=id,name,is_active,display_order,created_at&order=display_order.asc,name.asc',
    { headers: { Authorization: `Bearer ${await getAccessToken()}` } },
  );
  if (error) {
    // The global `sizes` table requires pending migrations that have not
    // been applied. Treat as unavailable rather than throwing.
    return [];
  }
  return data ?? [];
}

export async function createSize(name: string): Promise<AdminSize> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Size name is required');

  const { data, error } = await adminApi<AdminSize>(
    '/rest/v1/sizes',
    {
      method: 'POST',
      body: JSON.stringify({ name: trimmed, is_active: true, display_order: 0 }),
    },
  );
  if (error) {
    if (error.message?.includes('duplicate') || error.message?.includes('unique')) {
      throw new Error(`A size named "${trimmed}" already exists.`);
    }
    throw new Error(error.message ?? 'Failed to create size');
  }
  return data;
}

export async function updateSize(
  id: string,
  patch: { name?: string; is_active?: boolean; display_order?: number },
): Promise<void> {
  const body: Record<string, unknown> = {};
  if (patch.name !== undefined) {
    const trimmed = patch.name.trim();
    if (!trimmed) throw new Error('Size name is required');
    body.name = trimmed;
  }
  if (patch.is_active !== undefined) body.is_active = patch.is_active;
  if (patch.display_order !== undefined) body.display_order = patch.display_order;

  const { error } = await adminApi(
    `/rest/v1/sizes?id=eq.${encodeURIComponent(id)}`,
    { method: 'PATCH', body: JSON.stringify(body) },
  );
  if (error) {
    if (error.message?.includes('duplicate') || error.message?.includes('unique')) {
      throw new Error(`A size named "${patch.name}" already exists.`);
    }
    throw new Error(error.message ?? 'Failed to update size');
  }
}

export async function deleteSize(id: string): Promise<void> {
  await assertNotReferenced('size', id);
  const { error } = await adminApi(
    `/rest/v1/sizes?id=eq.${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );
  if (error) throw new Error(error.message ?? 'Failed to delete size');
}

/* ------------------------------------------------------------------ */
/* Colours                                                            */
/* ------------------------------------------------------------------ */

export async function getAdminColours(): Promise<AdminColour[]> {
  const { data, error } = await adminApi<AdminColour[]>(
    '/rest/v1/colours?select=id,name,hex,is_active,display_order,created_at&order=display_order.asc,name.asc',
    { headers: { Authorization: `Bearer ${await getAccessToken()}` } },
  );
  if (error) {
    // The global `colours` table requires pending migrations that have not
    // been applied. Treat as unavailable rather than throwing.
    return [];
  }
  return data ?? [];
}

export async function createColour(name: string, hex: string): Promise<AdminColour> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Colour name is required');
  if (!/^#[0-9A-Fa-f]{6}$/.test(hex)) {
    throw new Error('Hex colour must be a valid 6-digit hex code (e.g. #2f5d50)');
  }

  const { data, error } = await adminApi<AdminColour>(
    '/rest/v1/colours',
    {
      method: 'POST',
      body: JSON.stringify({ name: trimmed, hex, is_active: true, display_order: 0 }),
    },
  );
  if (error) {
    if (error.message?.includes('duplicate') || error.message?.includes('unique')) {
      throw new Error(`A colour named "${trimmed}" already exists.`);
    }
    throw new Error(error.message ?? 'Failed to create colour');
  }
  return data;
}

export async function updateColour(
  id: string,
  patch: { name?: string; hex?: string; is_active?: boolean; display_order?: number },
): Promise<void> {
  const body: Record<string, unknown> = {};
  if (patch.name !== undefined) {
    const trimmed = patch.name.trim();
    if (!trimmed) throw new Error('Colour name is required');
    body.name = trimmed;
  }
  if (patch.hex !== undefined) {
    if (!/^#[0-9A-Fa-f]{6}$/.test(patch.hex)) {
      throw new Error('Hex colour must be a valid 6-digit hex code (e.g. #2f5d50)');
    }
    body.hex = patch.hex;
  }
  if (patch.is_active !== undefined) body.is_active = patch.is_active;
  if (patch.display_order !== undefined) body.display_order = patch.display_order;

  const { error } = await adminApi(
    `/rest/v1/colours?id=eq.${encodeURIComponent(id)}`,
    { method: 'PATCH', body: JSON.stringify(body) },
  );
  if (error) {
    if (error.message?.includes('duplicate') || error.message?.includes('unique')) {
      throw new Error(`A colour named "${patch.name}" already exists.`);
    }
    throw new Error(error.message ?? 'Failed to update colour');
  }
}

export async function deleteColour(id: string): Promise<void> {
  await assertNotReferenced('colour', id);
  const { error } = await adminApi(
    `/rest/v1/colours?id=eq.${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );
  if (error) throw new Error(error.message ?? 'Failed to delete colour');
}

/* ------------------------------------------------------------------ */
/* Product size / colour selection                                    */
/* ------------------------------------------------------------------ */

export type ProductSelection = {
  sizeIds: string[];
  colourIds: string[];
};

export async function getProductSelection(
  productId: string,
): Promise<ProductSelection> {
  const [sizeResult, colourResult] = await Promise.all([
    adminApi<{ size_id: string }[]>(
      `/rest/v1/product_size_selection?select=size_id&product_id=eq.${encodeURIComponent(productId)}&order=size_id.asc`,
      { headers: { Authorization: `Bearer ${await getAccessToken()}` } },
    ),
    adminApi<{ colour_id: string }[]>(
      `/rest/v1/product_colour_selection?select=colour_id&product_id=eq.${encodeURIComponent(productId)}&order=colour_id.asc`,
      { headers: { Authorization: `Bearer ${await getAccessToken()}` } },
    ),
  ]);

  if (sizeResult.error) throw new Error(sizeResult.error.message ?? 'Failed to fetch product sizes');
  if (colourResult.error) throw new Error(colourResult.error.message ?? 'Failed to fetch product colours');

  return {
    sizeIds: (sizeResult.data ?? []).map((row) => row.size_id),
    colourIds: (colourResult.data ?? []).map((row) => row.colour_id),
  };
}

export async function setProductSizeSelection(
  productId: string,
  sizeIds: string[],
): Promise<void> {
  // Delete existing selections
  const { error: delError } = await adminApi(
    `/rest/v1/product_size_selection?product_id=eq.${encodeURIComponent(productId)}`,
    { method: 'DELETE' },
  );
  if (delError) throw new Error(delError.message ?? 'Failed to reset product sizes');

  if (sizeIds.length > 0) {
    const { error: insError } = await adminApi(
      '/rest/v1/product_size_selection',
      {
        method: 'POST',
        body: JSON.stringify(
          sizeIds.map((sizeId) => ({ product_id: productId, size_id: sizeId })),
        ),
      },
    );
    if (insError) throw new Error(insError.message ?? 'Failed to set product sizes');
  }

  invalidateCatalogueCache();
  revalidateCatalogueAndProductPaths();
}

export async function setProductColourSelection(
  productId: string,
  colourIds: string[],
): Promise<void> {
  const { error: delError } = await adminApi(
    `/rest/v1/product_colour_selection?product_id=eq.${encodeURIComponent(productId)}`,
    { method: 'DELETE' },
  );
  if (delError) throw new Error(delError.message ?? 'Failed to reset product colours');

  if (colourIds.length > 0) {
    const { error: insError } = await adminApi(
      '/rest/v1/product_colour_selection',
      {
        method: 'POST',
        body: JSON.stringify(
          colourIds.map((colourId) => ({ product_id: productId, colour_id: colourId })),
        ),
      },
    );
    if (insError) throw new Error(insError.message ?? 'Failed to set product colours');
  }

  invalidateCatalogueCache();
  revalidateCatalogueAndProductPaths();
}

/* ------------------------------------------------------------------ */
/* Variant management                                                 */
/* ------------------------------------------------------------------ */

export async function getProductVariantsAdmin(
  productId: string,
): Promise<ProductVariantAdmin[]> {
  type VariantRow = ProductVariantAdmin & {
    sizes?: [{ name: string }];
    colours?: [{ name: string }];
  };
  const { data, error } = await adminApi<VariantRow[]>(
    `/rest/v1/product_variants?select=id,size_id,color_id,stock,sku,is_active,sizes(name),colours(name)&product_id=eq.${encodeURIComponent(productId)}&order=size_id.asc,color_id.asc`,
    { headers: { Authorization: `Bearer ${await getAccessToken()}` } },
  );
  if (error) throw new Error(error.message ?? 'Failed to fetch variants');
  return (data ?? []).map((v) => ({
    id: v.id,
    size_id: v.size_id,
    color_id: v.color_id,
    size_name: v.sizes?.[0]?.name ?? null,
    color_name: v.colours?.[0]?.name ?? null,
    stock: v.stock,
    sku: v.sku,
    is_active: v.is_active,
  }));
}

export async function generateMissingVariants(productId: string): Promise<{
  generated: number;
  skipped: number;
}> {
  // Fetch the product slug (for SKU generation) and the product's SELECTED
  // active sizes/colours from the junction tables (single source of truth).
  const token = await getAccessToken();
  const [productResult, sizesResult, coloursResult, variantsResult] = await Promise.all([
    adminApi<{ id: string; slug: string }[]>(
      `/rest/v1/products?select=id,slug&id=eq.${encodeURIComponent(productId)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    ),
    adminApi<Array<{ sizes: { id: string; name: string; is_active: boolean } | { id: string; name: string; is_active: boolean }[] | null }>>(
      `/rest/v1/product_size_selection?select=size_id,sizes(id,name,is_active)&product_id=eq.${encodeURIComponent(productId)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    ),
    adminApi<Array<{ colours: { id: string; name: string; hex: string; is_active: boolean } | { id: string; name: string; hex: string; is_active: boolean }[] | null }>>(
      `/rest/v1/product_colour_selection?select=colour_id,colours(id,name,hex,is_active)&product_id=eq.${encodeURIComponent(productId)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    ),
    adminApi<{ id: string; size_id: string | null; color_id: string | null; sku: string | null }[]>(
      `/rest/v1/product_variants?select=id,size_id,color_id,sku&product_id=eq.${encodeURIComponent(productId)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    ),
  ]);

  if (productResult.error) throw new Error(productResult.error.message ?? 'Failed to fetch product');
  if (sizesResult.error) throw new Error(sizesResult.error.message ?? 'Failed to fetch sizes');
  if (coloursResult.error) throw new Error(coloursResult.error.message ?? 'Failed to fetch colours');
  if (variantsResult.error) throw new Error(variantsResult.error.message ?? 'Failed to fetch variants');

  const productRow = productResult.data?.[0];
  if (!productRow) throw new Error('Product not found');

  const pick = <T extends { id: string; is_active: boolean }>(v: T | T[] | null): T | null => {
    if (!v) return null;
    const item = Array.isArray(v) ? v[0] : v;
    return item && item.is_active ? item : null;
  };

  const activeSizes = (sizesResult.data ?? [])
    .map((r) => pick(r.sizes))
    .filter((s): s is { id: string; name: string; is_active: boolean } => s !== null);
  const activeColours = (coloursResult.data ?? [])
    .map((r) => pick(r.colours))
    .filter((c): c is { id: string; name: string; hex: string; is_active: boolean } => c !== null);

  const existingKeys = new Set(
    (variantsResult.data ?? []).map(
      (v) => `${v.size_id ?? 'null'}::${v.color_id ?? 'null'}`,
    ),
  );

  const slugPrefix = productRow.slug
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');

  const plan = planMissingVariants({
    productId,
    sizes: activeSizes,
    colours: activeColours,
    existingKeys,
    existingSkus: (variantsResult.data ?? []).map((v) => v.sku).filter((s): s is string => !!s),
    slugPrefix,
  });

  if (plan.rows.length > 0) {
    const { error: insError } = await adminApi(
      '/rest/v1/product_variants',
      { method: 'POST', body: JSON.stringify(plan.rows) },
    );
    if (insError) throw new Error(insError.message ?? 'Failed to generate variants');
  }

  invalidateCatalogueCache();
  revalidateCatalogueAndProductPaths();

  return { generated: plan.created, skipped: plan.skipped };
}

export async function updateVariant(
  id: string,
  patch: { is_active?: boolean; stock?: number; sku?: string },
): Promise<void> {
  const body: Record<string, unknown> = {};
  if (patch.is_active !== undefined) body.is_active = patch.is_active;
  if (patch.stock !== undefined) body.stock = patch.stock;
  if (patch.sku !== undefined) body.sku = patch.sku;

  const { error } = await adminApi(
    `/rest/v1/product_variants?id=eq.${encodeURIComponent(id)}`,
    { method: 'PATCH', body: JSON.stringify(body) },
  );
  if (error) throw new Error(error.message ?? 'Failed to update variant');
}

/* ------------------------------------------------------------------ */
/* Default sizes seeding                                              */
/* ------------------------------------------------------------------ */

const DEFAULT_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'];

export async function ensureDefaultSizes(): Promise<{ created: number }> {
  const { data: existing } = await adminApi<AdminSize[]>(
    '/rest/v1/sizes?select=name',
    { headers: { Authorization: `Bearer ${await getAccessToken()}` } },
  );
  if (existing == null) throw new Error('Failed to fetch existing sizes');

  const existingNames = new Set((existing as AdminSize[]).map((s) => s.name));
  const toCreate = DEFAULT_SIZES.filter((n) => !existingNames.has(n));

  if (toCreate.length > 0) {
    const { error } = await adminApi(
      '/rest/v1/sizes',
      {
        method: 'POST',
        body: JSON.stringify(
          toCreate.map((name, i) => ({ name, is_active: true, display_order: i })),
        ),
      },
    );
    if (error) throw new Error(error.message ?? 'Failed to create default sizes');
  }

  return { created: toCreate.length };
}
