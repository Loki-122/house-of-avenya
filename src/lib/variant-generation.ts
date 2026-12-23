/**
 * Pure helpers for global catalogue variant planning and colour canonicalisation.
 *
 * These are intentionally free of I/O so the rules (selected combinations only,
 * zero stock for generated variants, SKU collision avoidance, duplicate
 * detection, and explicit colour-hex conflict reporting) are unit-testable.
 */

export type SelectableOption = { id: string; name: string };

export type PlannedVariant = {
  product_id: string;
  size_id: string;
  color_id: string;
  stock: number;
  sku: string;
  is_active: boolean;
};

export type PlanMissingVariantsInput = {
  productId: string;
  /** Sizes selected for this product (already active). */
  sizes: SelectableOption[];
  /** Colours selected for this product (already active). */
  colours: SelectableOption[];
  /** Existing "sizeId::colourId" keys for the product. */
  existingKeys: Iterable<string>;
  /** SKUs already present for the product (for collision avoidance). */
  existingSkus?: Iterable<string>;
  /** Pre-formatted product slug prefix (e.g. "PariAnarkali"). */
  slugPrefix: string;
};

export type PlanMissingVariantsResult = {
  rows: PlannedVariant[];
  created: number;
  skipped: number;
};

/**
 * Plan missing variants for the product's SELECTED size × colour combinations.
 *
 * - Only the supplied `sizes`/`colours` (i.e. the product's selections) are used.
 * - Existing combinations are skipped and never modified.
 * - New variants start with stock 0 and is_active true.
 * - SKUs are made unique within the plan by appending -2, -3, … on collision.
 */
export function planMissingVariants(input: PlanMissingVariantsInput): PlanMissingVariantsResult {
  const existingKeys = new Set(input.existingKeys);
  const usedSkus = new Set(input.existingSkus ?? []);

  // De-duplicate selections by id (junction tables are unique, but be safe).
  const sizes = Array.from(new Map(input.sizes.map((s) => [s.id, s])).values());
  const colours = Array.from(new Map(input.colours.map((c) => [c.id, c])).values());

  const rows: PlannedVariant[] = [];
  let created = 0;
  let skipped = 0;

  const uniqueSku = (base: string): string => {
    let candidate = base;
    let suffix = 2;
    while (usedSkus.has(candidate)) {
      candidate = `${base}-${suffix}`;
      suffix += 1;
    }
    usedSkus.add(candidate);
    return candidate;
  };

  for (const size of sizes) {
    for (const colour of colours) {
      const key = `${size.id}::${colour.id}`;
      if (existingKeys.has(key)) {
        skipped += 1;
        continue;
      }
      const base = `${input.slugPrefix}-${size.name.toUpperCase()}-${colour.name.toUpperCase()}`.replace(/\s+/g, '');
      rows.push({
        product_id: input.productId,
        size_id: size.id,
        color_id: colour.id,
        stock: 0,
        sku: uniqueSku(base),
        is_active: true,
      });
      created += 1;
    }
  }

  return { rows, created, skipped };
}

export type CanonicalHexResult = { hex: string | null; conflicting: boolean };

/**
 * Canonical hex rule for consolidating duplicate colour names.
 * - All hexes equal (case-insensitive) → that hex.
 * - More than one distinct hex → conflicting: report, do NOT choose.
 */
export function resolveCanonicalHex(hexes: string[]): CanonicalHexResult {
  const distinct = Array.from(new Set(hexes.map((h) => h.trim().toLowerCase())));
  if (distinct.length === 0) return { hex: null, conflicting: false };
  if (distinct.length > 1) return { hex: null, conflicting: true };
  return { hex: distinct[0], conflicting: false };
}