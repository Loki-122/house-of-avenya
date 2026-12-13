// Phase 3C — generates cleanup/phase3c-launch-catalogue.sql from src/lib/products.ts
// Image rows are derived programmatically from the photo arrays in products.ts
// so the SQL can never drift from the static catalogue. Metadata is transcribed
// from products.ts (verified by scripts/phase3c-verify-sql.mjs against products.ts).
// Usage: node scripts/phase3c-generate-sql.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const src = readFileSync('src/lib/products.ts', 'utf8');

function extractArray(name) {
  const m = src.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\];`));
  if (!m) throw new Error(`array ${name} not found`);
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}

function extractSet(name) {
  const m = src.match(new RegExp(`const ${name} = new Set\\(\\[([\\s\\S]*?)\\]\\);`));
  if (!m) throw new Error(`set ${name} not found`);
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}

const shoot1 = new Set(extractSet('shoot1Photos'));
const shoot2 = new Set(extractSet('shoot2Photos'));

function shootFor(filename) {
  if (shoot1.has(filename)) return 'shoot1';
  if (shoot2.has(filename)) return 'shoot2';
  return 'shoot3';
}

const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

const PRODUCTS = [
  {
    uuid: '00000000-0000-4000-8000-0000000000a1',
    slug: 'pari-anarkali',
    name: 'PARI — Aqua Green Anarkali',
    categorySlug: 'anarkali-sets',
    price: 2399,
    material: 'Soft, flowy Georgette with delicate single-sequence embellishments (Anarkali); soft Georgette (dupatta)',
    description:
      'Graceful, flowy and effortlessly elegant — the PARI Anarkali in aqua green and pink is perfect for every special occasion. Crafted in soft, flowy Georgette with delicate single-sequence embellishments on the Anarkali kurta and soft Georgette material for the dupatta. Features elegant back-knot detailing with beautiful tassels. Soft and comfortable lining for a smooth finish. Bottom not included (as per our store terms and conditions). Models wearing XS & XL.',
    colors: [
      { name: 'Aqua Green', hex: '#5db8b8', code: 'AQ' },
      { name: 'Pink', hex: '#e8a8b8', code: 'PK' },
    ],
    sizes: ['S', 'M', 'L', 'XL'],
    skuTag: 'PARI',
    care: ['Steam iron only', 'Machine wash', 'Dry in shady places', 'Do not use hard/ground/hot water/bleaching agents'],
    details: [
      ['Set Contains', 'Anarkali Kurta with Matching Dupatta'],
      ['Fabric', 'Soft, flowy Georgette with delicate single-sequence embellishments'],
      ['Lining', 'Soft and comfortable lining for a smooth finish'],
      ['Back Detail', 'Elegant back-knot detailing with beautiful tassels'],
      ['Bottom', 'Not included (as per store terms and conditions)'],
      ['Models Wearing', 'XS & XL'],
      ['Sizes Available', 'S, M, L, XL'],
      ['Estimated Dispatch', '4 to 7 working days'],
    ],
    photosVar: 'pariPhotos',
  },
  {
    uuid: '00000000-0000-4000-8000-0000000000a2',
    slug: 'suvarna-emerald-green-sharara',
    name: 'SUVARNA — Emerald Green Sharara Set',
    categorySlug: 'sharara-sets',
    price: 3249,
    material: 'Snow Foil Tissue',
    description:
      "Make a graceful statement with SUVARNA, an elegant emerald green sharara set crafted in snow foil tissue. The fabric's subtle metallic sheen lends the outfit a rich festive look, while the kurta's flowing silhouette and front slit detail add movement and charm. Paired with a matching sharara bottom, this ensemble brings together traditional elegance and contemporary style. Perfect for festive gatherings, celebrations, family functions and special occasions. Style it with statement earrings and traditional footwear to complete the look. Model wearing XL size.",
    colors: [{ name: 'Emerald Green', hex: '#2f5d50', code: 'EM' }],
    sizes: ['S', 'M', 'L', 'XL'],
    skuTag: 'SUV',
    care: [
      'Dry clean recommended to help preserve the foil finish',
      'Do not bleach',
      'Avoid harsh rubbing or wringing',
      'Store carefully, preferably folded with a soft fabric layer',
    ],
    details: [
      ['Product Name', 'Suvarna'],
      ['Style', 'Sharara Set'],
      ['Colour', 'Emerald Green'],
      ['Fabric', 'Snow Foil Tissue'],
      ['Set Contains', 'Kurta and matching sharara bottom'],
      ['Kurta Design', 'Elegant flowing silhouette with a front slit detail'],
      ['Sleeves', 'Short sleeves'],
      ['Finish', 'Subtle metallic sheen of snow foil tissue'],
      ['Available Sizes', 'S, M, L, XL'],
      ['Model Wearing', 'XL size'],
      ['Estimated Dispatch', 'To be confirmed'],
    ],
    photosVar: 'suvarnaPhotos',
  },
  {
    uuid: '00000000-0000-4000-8000-0000000000a3',
    slug: 'sitara-royal-blue-kurti',
    name: 'SITARA — Royal Blue Short Kurti',
    categorySlug: 'short-kurtis',
    price: 849,
    material: 'Soft, flowy Georgette with delicate scattered embellishments',
    description:
      'An elegant short kurti crafted in soft, flowy georgette, featuring delicate scattered embellishments that add a subtle shimmer. Designed with a classic boat neckline and stylish full-length bell sleeves finished with beautiful flared cuffs. Its relaxed silhouette and graceful drape make it a lovely choice for effortless everyday elegance and casual outings. Pair it with denim, straight pants or leggings for a chic Indo-western look. Models wearing XS & XL.',
    colors: [{ name: 'Royal Blue', hex: '#2b3a67', code: 'RB' }],
    sizes: ['S', 'M', 'L', 'XL'],
    skuTag: 'SIT',
    care: [
      'Gentle hand wash / Machine Wash',
      'Do not bleach',
      'Dry in shade',
      'Steam iron on low heat, avoiding direct contact with embellishments',
    ],
    details: [
      ['Product Name', 'Sitara - Short Kurti'],
      ['Colour', 'Royal Blue'],
      ['Fabric', 'Soft, flowy Georgette'],
      ['Work', 'Delicate scattered embellishments'],
      ['Neckline', 'Boat Neck'],
      ['Sleeves', 'Bell sleeves Full-length'],
      ['Fit', 'Relaxed silhouette'],
      ['Set Contains', '1 Short Kurti'],
      ['Bottom', 'Not included. Jeans shown in photographs are for styling purposes only.'],
      ['Available Sizes', 'S, M, L, XL'],
      ['Models Wearing', 'XS & XL'],
      ['Estimated Dispatch', '5-7 working Days'],
    ],
    photosVar: 'sitaraPhotos',
  },
  {
    uuid: '00000000-0000-4000-8000-0000000000a4',
    slug: 'vannam-black-georgette-kurti',
    name: 'VANNAM — Black Georgette Short Kurti',
    categorySlug: 'short-kurtis',
    price: 749,
    material: 'Georgette with Madras-check detailing',
    description:
      'Bring a touch of colour to your everyday style with VANNAM, a chic black georgette short kurti designed with playful Madras-check accents. The distinctive Peter Pan collar, matching sleeve cuffs and front button placket add a charming contrast to the classic black base. Lightweight georgette and an easy, relaxed silhouette make it a comfortable and stylish choice for casual outings and everyday wear. Pair it with denim, straight-fit trousers or leggings for an effortless Indo-western look. Models wearing XS & XL.',
    colors: [{ name: 'Black', hex: '#1a1a1a', code: 'BK' }],
    sizes: ['S', 'M', 'L', 'XL'],
    skuTag: 'VAN',
    care: [
      'Gentle hand wash recommended',
      'Wash separately with mild detergent',
      'Do not bleach',
      'Dry in shade',
      'Steam iron on low heat',
    ],
    details: [
      ['Product Name', 'Vannam – short kurti'],
      ['Colour', 'Black with colourful Madras-check accents'],
      ['Fabric', 'Georgette'],
      ['Neckline', 'Peter Pan collar'],
      ['Design Details', 'Madras-check detailing on the collar, sleeve cuffs and front button placket'],
      ['Sleeves', 'Short sleeves with Madras-check cuffs'],
      ['Front Detail', 'Button detailing on the front placket'],
      ['Set Contains', '1 Short Kurti'],
      ['Bottom', 'Not included. Jeans shown in the photograph are for styling purposes only.'],
      ['Available Sizes', 'S, M, L, XL'],
      ['Models Wearing', 'XS & XL'],
      ['Estimated Dispatch', 'To be confirmed'],
    ],
    photosVar: 'vannamPhotos',
  },
];

const SAMPLE_SLUGS = [
  'aarvi-silk-saree',
  'meher-embroidered-kurta-set',
  'ira-draped-co-ord',
  'zara-banarasi-jacket',
  'rhea-embroidered-lehenga',
  'kaveri-organza-saree',
  'naina-zardozi-kurta',
  'tara-banarasi-dupatta',
  'ayaan-handloom-cotton-jacket',
];

const pid = (slug) => `(SELECT id FROM products WHERE slug = ${q(slug)})`;

const L = [];
L.push(`-- ============================================================================
-- HOUSE OF AVENYA — Phase 3C launch catalogue (PROPOSED — DO NOT APPLY WITHOUT REVIEW)
-- ============================================================================
-- Purpose: replace the 9 seeded SAMPLE products on the live storefront with
-- the 4 genuine launch products (mirrors src/lib/products.ts exactly).
--
-- Strategy (reversible first):
--   1. Upsert the 3 launch categories (old 7 sample categories are KEPT).
--   2. DEACTIVATE (is_active=false) the 9 sample products — no DELETE, so
--      order_items.product_id links and all child rows stay intact and the
--      change is fully reversible with the paired rollback script.
--      (Hard delete remains available later via
--      supabase/migrations/20261212172307_cleanup_sample_products.sql.)
--   3. Upsert the 4 launch products (fixed UUIDs below) + sizes, colours,
--      variants, details, care and images. Images use the local
--      /images/client-shoot/**-full.webp paths from products.ts.
--
-- STOCK: all variants are seeded with stock = 0 (visible but sold out).
--   Set real stock per variant in /admin (Inventory) after applying, OR
--   edit the stock literals below before applying. The verification block
--   at the end raises a WARNING while total launch stock is 0.
--
-- Safety: single transaction; no schema changes; no orders/users/payments
-- touched; idempotent for products/categories (child rows are deleted and
-- re-inserted per launch product, so re-running is safe).
-- Rollback: cleanup/phase3c-launch-catalogue.rollback.sql
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- STEP 0: preflight — abort the whole transaction before any mutation if
-- assumptions do not hold. Also guarantees the upserts/child deletes below
-- can only touch rows owned by the fixed launch (slug, UUID) pairs:
-- a slug already owned by a different UUID (or a UUID owned by a different
-- slug) raises here, so ON CONFLICT (slug) can never overwrite an
-- unrelated record, and child-row DELETEs (scoped by product_id of the
-- launch slugs) can only affect our own seeded rows.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_missing TEXT;
  v_conflict TEXT;
  v_cat_conflict TEXT;
BEGIN
  -- the 9 expected sample products must exist
  SELECT string_agg(s, ', ') INTO v_missing
  FROM unnest(ARRAY[${SAMPLE_SLUGS.map(q).join(', ')}]) AS s
  WHERE NOT EXISTS (SELECT 1 FROM products p WHERE p.slug = s);
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'Preflight failed: expected sample products missing: %', v_missing;
  END IF;

  -- launch slugs / fixed UUIDs must not conflict with unrelated records
  SELECT string_agg(t.v_slug || ' <-> ' || t.v_id::text, ', ') INTO v_conflict
  FROM (VALUES ${PRODUCTS.map((p) => `(${q(p.slug)}, ${q(p.uuid)}::uuid)`).join(', ')}) AS t(v_slug, v_id)
  WHERE EXISTS (SELECT 1 FROM products p WHERE p.slug = t.v_slug AND p.id <> t.v_id)
     OR EXISTS (SELECT 1 FROM products p WHERE p.id = t.v_id AND p.slug <> t.v_slug);
  IF v_conflict IS NOT NULL THEN
    RAISE EXCEPTION 'Preflight failed: launch slug/UUID conflict with unrelated record: %', v_conflict;
  END IF;

  -- launch category slugs must not be owned by a different category
  SELECT string_agg(t.cat_slug, ', ') INTO v_cat_conflict
  FROM (VALUES ('anarkali-sets', 'Anarkali Sets'), ('sharara-sets', 'Sharara Sets'), ('short-kurtis', 'Short Kurtis')) AS t(cat_slug, cat_name)
  WHERE EXISTS (SELECT 1 FROM categories c WHERE c.slug = t.cat_slug AND c.name <> t.cat_name);
  IF v_cat_conflict IS NOT NULL THEN
    RAISE EXCEPTION 'Preflight failed: category slug owned by a different category: %', v_cat_conflict;
  END IF;

  RAISE NOTICE 'Phase 3C preflight passed: 9 samples present, no slug/UUID/category conflicts.';
END $$;

-- ----------------------------------------------------------------------------
-- STEP 1: launch categories
-- ----------------------------------------------------------------------------
INSERT INTO categories (name, slug, description, display_order) VALUES
  ('Anarkali Sets', 'anarkali-sets', 'Anarkali kurta sets with dupatta', 8),
  ('Sharara Sets', 'sharara-sets', 'Sharara sets with kurta and matching bottom', 9),
  ('Short Kurtis', 'short-kurtis', 'Short kurtis for everyday wear', 10)
ON CONFLICT (slug) DO UPDATE
  SET name = EXCLUDED.name, description = EXCLUDED.description, display_order = EXCLUDED.display_order;

-- STEP 1b: every launch category must resolve to exactly one row
DO $$
DECLARE
  v_bad TEXT;
BEGIN
  SELECT string_agg(s, ', ') INTO v_bad
  FROM unnest(ARRAY['anarkali-sets', 'sharara-sets', 'short-kurtis']) AS s
  WHERE (SELECT count(*) FROM categories c WHERE c.slug = s) <> 1;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'Category resolution failed for: %', v_bad;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- STEP 2: deactivate the 9 sample products (reversible; orders untouched)
-- ----------------------------------------------------------------------------
UPDATE products SET is_active = false
WHERE slug IN (${SAMPLE_SLUGS.map(q).join(', ')});
`);

for (const p of PRODUCTS) {
  L.push(`
-- ----------------------------------------------------------------------------
-- STEP 3: ${p.name} (${p.slug})
-- ----------------------------------------------------------------------------
INSERT INTO products (id, slug, name, category_id, description, price, compare_at_price, material, is_featured, is_new, is_active)
VALUES (
  ${q(p.uuid)}, ${q(p.slug)}, ${q(p.name)},
  (SELECT id FROM categories WHERE slug = ${q(p.categorySlug)}),
  ${q(p.description)}, ${p.price}, NULL, ${q(p.material)}, TRUE, TRUE, TRUE
)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name, category_id = EXCLUDED.category_id, description = EXCLUDED.description,
  price = EXCLUDED.price, compare_at_price = EXCLUDED.compare_at_price, material = EXCLUDED.material,
  is_featured = TRUE, is_new = TRUE, is_active = TRUE;

-- clear previous child rows for this product (idempotent re-runs)
DELETE FROM product_variants   WHERE product_id = ${pid(p.slug)};
DELETE FROM product_images     WHERE product_id = ${pid(p.slug)};
DELETE FROM product_colors     WHERE product_id = ${pid(p.slug)};
DELETE FROM product_sizes      WHERE product_id = ${pid(p.slug)};
DELETE FROM product_details    WHERE product_id = ${pid(p.slug)};
DELETE FROM product_care       WHERE product_id = ${pid(p.slug)};

INSERT INTO product_sizes (product_id, name, display_order) VALUES
${p.sizes.map((s, i) => `  (${pid(p.slug)}, ${q(s)}, ${i})`).join(',\n')};

INSERT INTO product_colors (product_id, name, hex, display_order) VALUES
${p.colors.map((c, i) => `  (${pid(p.slug)}, ${q(c.name)}, ${q(c.hex)}, ${i})`).join(',\n')};

-- variants: stock = 0 placeholder (set real stock in /admin Inventory after apply)
${p.colors.flatMap((c) => p.sizes.map((s) => `INSERT INTO product_variants (product_id, size_id, color_id, stock, sku)
SELECT p.id, ps.id, pc.id, 0, ${q(`AVN-${p.skuTag}-${c.code}-${s}`)} FROM products p
  JOIN product_sizes ps ON ps.product_id = p.id AND ps.name = ${q(s)}
  JOIN product_colors pc ON pc.product_id = p.id AND pc.name = ${q(c.name)}
  WHERE p.slug = ${q(p.slug)};`)).join('\n')}`);

  const photos = extractArray(p.photosVar);
  const imgRows = photos.map((f, i) => {
    const base = f.replace(/\.jpg$/, '');
    const srcPath = `/images/client-shoot/${shootFor(f)}/${base}-full.webp`;
    const alt = `${f} — House of Avenya product view ${i + 1}`;
    return `  (${pid(p.slug)}, ${q(srcPath)}, ${q(alt)}, ${i})`;
  });
  L.push(`
INSERT INTO product_images (product_id, src, alt, display_order) VALUES
${imgRows.join(',\n')};

INSERT INTO product_details (product_id, label, value, display_order) VALUES
${p.details.map(([label, value], i) => `  (${pid(p.slug)}, ${q(label)}, ${q(value)}, ${i})`).join(',\n')};

INSERT INTO product_care (product_id, instruction, display_order) VALUES
${p.care.map((c, i) => `  (${pid(p.slug)}, ${q(c)}, ${i})`).join(',\n')};`);
}

L.push(`
-- ----------------------------------------------------------------------------
-- STEP 4: verification (fails loudly if the live catalogue is not exactly
-- the 4 launch products active + 9 samples inactive)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_active INTEGER;
  v_launch_stock INTEGER;
  v_bad TEXT;
BEGIN
  SELECT count(*) INTO v_active FROM products WHERE is_active = TRUE;
  SELECT COALESCE(SUM(pv.stock), 0) INTO v_launch_stock
  FROM product_variants pv JOIN products p ON p.id = pv.product_id
  WHERE p.slug IN (${PRODUCTS.map((p) => q(p.slug)).join(', ')});

  SELECT string_agg(slug, ', ') INTO v_bad FROM products
  WHERE is_active = TRUE AND slug NOT IN (${PRODUCTS.map((p) => q(p.slug)).join(', ')});

  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'Unexpected active products remain: %', v_bad;
  END IF;
  IF v_active <> 4 THEN
    RAISE EXCEPTION 'Expected exactly 4 active products, found %', v_active;
  END IF;

  RAISE NOTICE 'Phase 3C verified: 4 launch products active, samples inactive.';
  IF v_launch_stock = 0 THEN
    RAISE WARNING 'All launch variants have stock = 0. Set real stock in /admin Inventory before taking orders.';
  END IF;
END $$;

COMMIT;
`);

const out = L.join('\n');
writeFileSync('cleanup/phase3c-launch-catalogue.sql', out, 'utf8');
console.log(`wrote cleanup/phase3c-launch-catalogue.sql (${out.split('\n').length} lines, ${out.length} chars)`);
for (const p of PRODUCTS) console.log(`  ${p.slug}: ${extractArray(p.photosVar).length} images`);
