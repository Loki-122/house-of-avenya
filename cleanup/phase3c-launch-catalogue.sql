-- ============================================================================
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
  FROM unnest(ARRAY['aarvi-silk-saree', 'meher-embroidered-kurta-set', 'ira-draped-co-ord', 'zara-banarasi-jacket', 'rhea-embroidered-lehenga', 'kaveri-organza-saree', 'naina-zardozi-kurta', 'tara-banarasi-dupatta', 'ayaan-handloom-cotton-jacket']) AS s
  WHERE NOT EXISTS (SELECT 1 FROM products p WHERE p.slug = s);
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'Preflight failed: expected sample products missing: %', v_missing;
  END IF;

  -- launch slugs / fixed UUIDs must not conflict with unrelated records
  SELECT string_agg(t.v_slug || ' <-> ' || t.v_id::text, ', ') INTO v_conflict
  FROM (VALUES ('pari-anarkali', '00000000-0000-4000-8000-0000000000a1'::uuid), ('suvarna-emerald-green-sharara', '00000000-0000-4000-8000-0000000000a2'::uuid), ('sitara-royal-blue-kurti', '00000000-0000-4000-8000-0000000000a3'::uuid), ('vannam-black-georgette-kurti', '00000000-0000-4000-8000-0000000000a4'::uuid)) AS t(v_slug, v_id)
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
WHERE slug IN ('aarvi-silk-saree', 'meher-embroidered-kurta-set', 'ira-draped-co-ord', 'zara-banarasi-jacket', 'rhea-embroidered-lehenga', 'kaveri-organza-saree', 'naina-zardozi-kurta', 'tara-banarasi-dupatta', 'ayaan-handloom-cotton-jacket');


-- ----------------------------------------------------------------------------
-- STEP 3: PARI — Aqua Green Anarkali (pari-anarkali)
-- ----------------------------------------------------------------------------
INSERT INTO products (id, slug, name, category_id, description, price, compare_at_price, material, is_featured, is_new, is_active)
VALUES (
  '00000000-0000-4000-8000-0000000000a1', 'pari-anarkali', 'PARI — Aqua Green Anarkali',
  (SELECT id FROM categories WHERE slug = 'anarkali-sets'),
  'Graceful, flowy and effortlessly elegant — the PARI Anarkali in aqua green and pink is perfect for every special occasion. Crafted in soft, flowy Georgette with delicate single-sequence embellishments on the Anarkali kurta and soft Georgette material for the dupatta. Features elegant back-knot detailing with beautiful tassels. Soft and comfortable lining for a smooth finish. Bottom not included (as per our store terms and conditions). Models wearing XS & XL.', 2399, NULL, 'Soft, flowy Georgette with delicate single-sequence embellishments (Anarkali); soft Georgette (dupatta)', TRUE, TRUE, TRUE
)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name, category_id = EXCLUDED.category_id, description = EXCLUDED.description,
  price = EXCLUDED.price, compare_at_price = EXCLUDED.compare_at_price, material = EXCLUDED.material,
  is_featured = TRUE, is_new = TRUE, is_active = TRUE;

-- clear previous child rows for this product (idempotent re-runs)
DELETE FROM product_variants   WHERE product_id = (SELECT id FROM products WHERE slug = 'pari-anarkali');
DELETE FROM product_images     WHERE product_id = (SELECT id FROM products WHERE slug = 'pari-anarkali');
DELETE FROM product_colors     WHERE product_id = (SELECT id FROM products WHERE slug = 'pari-anarkali');
DELETE FROM product_sizes      WHERE product_id = (SELECT id FROM products WHERE slug = 'pari-anarkali');
DELETE FROM product_details    WHERE product_id = (SELECT id FROM products WHERE slug = 'pari-anarkali');
DELETE FROM product_care       WHERE product_id = (SELECT id FROM products WHERE slug = 'pari-anarkali');

INSERT INTO product_sizes (product_id, name, display_order) VALUES
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), 'S', 0),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), 'M', 1),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), 'L', 2),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), 'XL', 3);

INSERT INTO product_colors (product_id, name, hex, display_order) VALUES
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), 'Aqua Green', '#5db8b8', 0),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), 'Pink', '#e8a8b8', 1);

-- variants: stock = 0 placeholder (set real stock in /admin Inventory after apply)
INSERT INTO product_variants (product_id, size_id, color_id, stock, sku)
SELECT p.id, ps.id, pc.id, 0, 'AVN-PARI-AQ-S' FROM products p
  JOIN product_sizes ps ON ps.product_id = p.id AND ps.name = 'S'
  JOIN product_colors pc ON pc.product_id = p.id AND pc.name = 'Aqua Green'
  WHERE p.slug = 'pari-anarkali';
INSERT INTO product_variants (product_id, size_id, color_id, stock, sku)
SELECT p.id, ps.id, pc.id, 0, 'AVN-PARI-AQ-M' FROM products p
  JOIN product_sizes ps ON ps.product_id = p.id AND ps.name = 'M'
  JOIN product_colors pc ON pc.product_id = p.id AND pc.name = 'Aqua Green'
  WHERE p.slug = 'pari-anarkali';
INSERT INTO product_variants (product_id, size_id, color_id, stock, sku)
SELECT p.id, ps.id, pc.id, 0, 'AVN-PARI-AQ-L' FROM products p
  JOIN product_sizes ps ON ps.product_id = p.id AND ps.name = 'L'
  JOIN product_colors pc ON pc.product_id = p.id AND pc.name = 'Aqua Green'
  WHERE p.slug = 'pari-anarkali';
INSERT INTO product_variants (product_id, size_id, color_id, stock, sku)
SELECT p.id, ps.id, pc.id, 0, 'AVN-PARI-AQ-XL' FROM products p
  JOIN product_sizes ps ON ps.product_id = p.id AND ps.name = 'XL'
  JOIN product_colors pc ON pc.product_id = p.id AND pc.name = 'Aqua Green'
  WHERE p.slug = 'pari-anarkali';
INSERT INTO product_variants (product_id, size_id, color_id, stock, sku)
SELECT p.id, ps.id, pc.id, 0, 'AVN-PARI-PK-S' FROM products p
  JOIN product_sizes ps ON ps.product_id = p.id AND ps.name = 'S'
  JOIN product_colors pc ON pc.product_id = p.id AND pc.name = 'Pink'
  WHERE p.slug = 'pari-anarkali';
INSERT INTO product_variants (product_id, size_id, color_id, stock, sku)
SELECT p.id, ps.id, pc.id, 0, 'AVN-PARI-PK-M' FROM products p
  JOIN product_sizes ps ON ps.product_id = p.id AND ps.name = 'M'
  JOIN product_colors pc ON pc.product_id = p.id AND pc.name = 'Pink'
  WHERE p.slug = 'pari-anarkali';
INSERT INTO product_variants (product_id, size_id, color_id, stock, sku)
SELECT p.id, ps.id, pc.id, 0, 'AVN-PARI-PK-L' FROM products p
  JOIN product_sizes ps ON ps.product_id = p.id AND ps.name = 'L'
  JOIN product_colors pc ON pc.product_id = p.id AND pc.name = 'Pink'
  WHERE p.slug = 'pari-anarkali';
INSERT INTO product_variants (product_id, size_id, color_id, stock, sku)
SELECT p.id, ps.id, pc.id, 0, 'AVN-PARI-PK-XL' FROM products p
  JOIN product_sizes ps ON ps.product_id = p.id AND ps.name = 'XL'
  JOIN product_colors pc ON pc.product_id = p.id AND pc.name = 'Pink'
  WHERE p.slug = 'pari-anarkali';

INSERT INTO product_images (product_id, src, alt, display_order) VALUES
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1293-full.webp', '_TSS1293.jpg — House of Avenya product view 1', 0),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1299-full.webp', '_TSS1299.jpg — House of Avenya product view 2', 1),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1301-full.webp', '_TSS1301.jpg — House of Avenya product view 3', 2),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1304-full.webp', '_TSS1304.jpg — House of Avenya product view 4', 3),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1308-full.webp', '_TSS1308.jpg — House of Avenya product view 5', 4),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1309-full.webp', '_TSS1309.jpg — House of Avenya product view 6', 5),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1352-full.webp', '_TSS1352.jpg — House of Avenya product view 7', 6),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1370-full.webp', '_TSS1370.jpg — House of Avenya product view 8', 7),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1400-full.webp', '_TSS1400.jpg — House of Avenya product view 9', 8),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1413-full.webp', '_TSS1413.jpg — House of Avenya product view 10', 9),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1414-full.webp', '_TSS1414.jpg — House of Avenya product view 11', 10),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1471-full.webp', '_TSS1471.jpg — House of Avenya product view 12', 11),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1475-full.webp', '_TSS1475.jpg — House of Avenya product view 13', 12),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1495-full.webp', '_TSS1495.jpg — House of Avenya product view 14', 13),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1497-full.webp', '_TSS1497.jpg — House of Avenya product view 15', 14),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1507-full.webp', '_TSS1507.jpg — House of Avenya product view 16', 15),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1508-full.webp', '_TSS1508.jpg — House of Avenya product view 17', 16),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1517-full.webp', '_TSS1517.jpg — House of Avenya product view 18', 17),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1563-full.webp', '_TSS1563.jpg — House of Avenya product view 19', 18),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1564-full.webp', '_TSS1564.jpg — House of Avenya product view 20', 19),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1565-full.webp', '_TSS1565.jpg — House of Avenya product view 21', 20),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1601-full.webp', '_TSS1601.jpg — House of Avenya product view 22', 21),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1622-full.webp', '_TSS1622.jpg — House of Avenya product view 23', 22),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1642-full.webp', '_TSS1642.jpg — House of Avenya product view 24', 23),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1665-full.webp', '_TSS1665.jpg — House of Avenya product view 25', 24),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), '/images/client-shoot/shoot3/_TSS1736-full.webp', '_TSS1736.jpg — House of Avenya product view 26', 25);

INSERT INTO product_details (product_id, label, value, display_order) VALUES
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), 'Set Contains', 'Anarkali Kurta with Matching Dupatta', 0),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), 'Fabric', 'Soft, flowy Georgette with delicate single-sequence embellishments', 1),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), 'Lining', 'Soft and comfortable lining for a smooth finish', 2),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), 'Back Detail', 'Elegant back-knot detailing with beautiful tassels', 3),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), 'Bottom', 'Not included (as per store terms and conditions)', 4),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), 'Models Wearing', 'XS & XL', 5),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), 'Sizes Available', 'S, M, L, XL', 6),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), 'Estimated Dispatch', '4 to 7 working days', 7);

INSERT INTO product_care (product_id, instruction, display_order) VALUES
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), 'Steam iron only', 0),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), 'Machine wash', 1),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), 'Dry in shady places', 2),
  ((SELECT id FROM products WHERE slug = 'pari-anarkali'), 'Do not use hard/ground/hot water/bleaching agents', 3);

-- ----------------------------------------------------------------------------
-- STEP 3: SUVARNA — Emerald Green Sharara Set (suvarna-emerald-green-sharara)
-- ----------------------------------------------------------------------------
INSERT INTO products (id, slug, name, category_id, description, price, compare_at_price, material, is_featured, is_new, is_active)
VALUES (
  '00000000-0000-4000-8000-0000000000a2', 'suvarna-emerald-green-sharara', 'SUVARNA — Emerald Green Sharara Set',
  (SELECT id FROM categories WHERE slug = 'sharara-sets'),
  'Make a graceful statement with SUVARNA, an elegant emerald green sharara set crafted in snow foil tissue. The fabric''s subtle metallic sheen lends the outfit a rich festive look, while the kurta''s flowing silhouette and front slit detail add movement and charm. Paired with a matching sharara bottom, this ensemble brings together traditional elegance and contemporary style. Perfect for festive gatherings, celebrations, family functions and special occasions. Style it with statement earrings and traditional footwear to complete the look. Model wearing XL size.', 3249, NULL, 'Snow Foil Tissue', TRUE, TRUE, TRUE
)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name, category_id = EXCLUDED.category_id, description = EXCLUDED.description,
  price = EXCLUDED.price, compare_at_price = EXCLUDED.compare_at_price, material = EXCLUDED.material,
  is_featured = TRUE, is_new = TRUE, is_active = TRUE;

-- clear previous child rows for this product (idempotent re-runs)
DELETE FROM product_variants   WHERE product_id = (SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara');
DELETE FROM product_images     WHERE product_id = (SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara');
DELETE FROM product_colors     WHERE product_id = (SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara');
DELETE FROM product_sizes      WHERE product_id = (SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara');
DELETE FROM product_details    WHERE product_id = (SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara');
DELETE FROM product_care       WHERE product_id = (SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara');

INSERT INTO product_sizes (product_id, name, display_order) VALUES
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), 'S', 0),
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), 'M', 1),
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), 'L', 2),
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), 'XL', 3);

INSERT INTO product_colors (product_id, name, hex, display_order) VALUES
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), 'Emerald Green', '#2f5d50', 0);

-- variants: stock = 0 placeholder (set real stock in /admin Inventory after apply)
INSERT INTO product_variants (product_id, size_id, color_id, stock, sku)
SELECT p.id, ps.id, pc.id, 0, 'AVN-SUV-EM-S' FROM products p
  JOIN product_sizes ps ON ps.product_id = p.id AND ps.name = 'S'
  JOIN product_colors pc ON pc.product_id = p.id AND pc.name = 'Emerald Green'
  WHERE p.slug = 'suvarna-emerald-green-sharara';
INSERT INTO product_variants (product_id, size_id, color_id, stock, sku)
SELECT p.id, ps.id, pc.id, 0, 'AVN-SUV-EM-M' FROM products p
  JOIN product_sizes ps ON ps.product_id = p.id AND ps.name = 'M'
  JOIN product_colors pc ON pc.product_id = p.id AND pc.name = 'Emerald Green'
  WHERE p.slug = 'suvarna-emerald-green-sharara';
INSERT INTO product_variants (product_id, size_id, color_id, stock, sku)
SELECT p.id, ps.id, pc.id, 0, 'AVN-SUV-EM-L' FROM products p
  JOIN product_sizes ps ON ps.product_id = p.id AND ps.name = 'L'
  JOIN product_colors pc ON pc.product_id = p.id AND pc.name = 'Emerald Green'
  WHERE p.slug = 'suvarna-emerald-green-sharara';
INSERT INTO product_variants (product_id, size_id, color_id, stock, sku)
SELECT p.id, ps.id, pc.id, 0, 'AVN-SUV-EM-XL' FROM products p
  JOIN product_sizes ps ON ps.product_id = p.id AND ps.name = 'XL'
  JOIN product_colors pc ON pc.product_id = p.id AND pc.name = 'Emerald Green'
  WHERE p.slug = 'suvarna-emerald-green-sharara';

INSERT INTO product_images (product_id, src, alt, display_order) VALUES
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), '/images/client-shoot/shoot2/_TSS2237-full.webp', '_TSS2237.jpg — House of Avenya product view 1', 0),
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), '/images/client-shoot/shoot2/_TSS2249-full.webp', '_TSS2249.jpg — House of Avenya product view 2', 1),
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), '/images/client-shoot/shoot2/_TSS2276-full.webp', '_TSS2276.jpg — House of Avenya product view 3', 2),
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), '/images/client-shoot/shoot2/_TSS2284-full.webp', '_TSS2284.jpg — House of Avenya product view 4', 3),
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), '/images/client-shoot/shoot2/_TSS2313-full.webp', '_TSS2313.jpg — House of Avenya product view 5', 4),
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), '/images/client-shoot/shoot2/_TSS2315-full.webp', '_TSS2315.jpg — House of Avenya product view 6', 5),
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), '/images/client-shoot/shoot2/_TSS2323-full.webp', '_TSS2323.jpg — House of Avenya product view 7', 6),
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), '/images/client-shoot/shoot2/_TSS2324-full.webp', '_TSS2324.jpg — House of Avenya product view 8', 7),
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), '/images/client-shoot/shoot2/_TSS2332-full.webp', '_TSS2332.jpg — House of Avenya product view 9', 8);

INSERT INTO product_details (product_id, label, value, display_order) VALUES
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), 'Product Name', 'Suvarna', 0),
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), 'Style', 'Sharara Set', 1),
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), 'Colour', 'Emerald Green', 2),
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), 'Fabric', 'Snow Foil Tissue', 3),
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), 'Set Contains', 'Kurta and matching sharara bottom', 4),
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), 'Kurta Design', 'Elegant flowing silhouette with a front slit detail', 5),
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), 'Sleeves', 'Short sleeves', 6),
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), 'Finish', 'Subtle metallic sheen of snow foil tissue', 7),
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), 'Available Sizes', 'S, M, L, XL', 8),
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), 'Model Wearing', 'XL size', 9),
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), 'Estimated Dispatch', 'To be confirmed', 10);

INSERT INTO product_care (product_id, instruction, display_order) VALUES
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), 'Dry clean recommended to help preserve the foil finish', 0),
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), 'Do not bleach', 1),
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), 'Avoid harsh rubbing or wringing', 2),
  ((SELECT id FROM products WHERE slug = 'suvarna-emerald-green-sharara'), 'Store carefully, preferably folded with a soft fabric layer', 3);

-- ----------------------------------------------------------------------------
-- STEP 3: SITARA — Royal Blue Short Kurti (sitara-royal-blue-kurti)
-- ----------------------------------------------------------------------------
INSERT INTO products (id, slug, name, category_id, description, price, compare_at_price, material, is_featured, is_new, is_active)
VALUES (
  '00000000-0000-4000-8000-0000000000a3', 'sitara-royal-blue-kurti', 'SITARA — Royal Blue Short Kurti',
  (SELECT id FROM categories WHERE slug = 'short-kurtis'),
  'An elegant short kurti crafted in soft, flowy georgette, featuring delicate scattered embellishments that add a subtle shimmer. Designed with a classic boat neckline and stylish full-length bell sleeves finished with beautiful flared cuffs. Its relaxed silhouette and graceful drape make it a lovely choice for effortless everyday elegance and casual outings. Pair it with denim, straight pants or leggings for a chic Indo-western look. Models wearing XS & XL.', 849, NULL, 'Soft, flowy Georgette with delicate scattered embellishments', TRUE, TRUE, TRUE
)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name, category_id = EXCLUDED.category_id, description = EXCLUDED.description,
  price = EXCLUDED.price, compare_at_price = EXCLUDED.compare_at_price, material = EXCLUDED.material,
  is_featured = TRUE, is_new = TRUE, is_active = TRUE;

-- clear previous child rows for this product (idempotent re-runs)
DELETE FROM product_variants   WHERE product_id = (SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti');
DELETE FROM product_images     WHERE product_id = (SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti');
DELETE FROM product_colors     WHERE product_id = (SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti');
DELETE FROM product_sizes      WHERE product_id = (SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti');
DELETE FROM product_details    WHERE product_id = (SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti');
DELETE FROM product_care       WHERE product_id = (SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti');

INSERT INTO product_sizes (product_id, name, display_order) VALUES
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), 'S', 0),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), 'M', 1),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), 'L', 2),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), 'XL', 3);

INSERT INTO product_colors (product_id, name, hex, display_order) VALUES
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), 'Royal Blue', '#2b3a67', 0);

-- variants: stock = 0 placeholder (set real stock in /admin Inventory after apply)
INSERT INTO product_variants (product_id, size_id, color_id, stock, sku)
SELECT p.id, ps.id, pc.id, 0, 'AVN-SIT-RB-S' FROM products p
  JOIN product_sizes ps ON ps.product_id = p.id AND ps.name = 'S'
  JOIN product_colors pc ON pc.product_id = p.id AND pc.name = 'Royal Blue'
  WHERE p.slug = 'sitara-royal-blue-kurti';
INSERT INTO product_variants (product_id, size_id, color_id, stock, sku)
SELECT p.id, ps.id, pc.id, 0, 'AVN-SIT-RB-M' FROM products p
  JOIN product_sizes ps ON ps.product_id = p.id AND ps.name = 'M'
  JOIN product_colors pc ON pc.product_id = p.id AND pc.name = 'Royal Blue'
  WHERE p.slug = 'sitara-royal-blue-kurti';
INSERT INTO product_variants (product_id, size_id, color_id, stock, sku)
SELECT p.id, ps.id, pc.id, 0, 'AVN-SIT-RB-L' FROM products p
  JOIN product_sizes ps ON ps.product_id = p.id AND ps.name = 'L'
  JOIN product_colors pc ON pc.product_id = p.id AND pc.name = 'Royal Blue'
  WHERE p.slug = 'sitara-royal-blue-kurti';
INSERT INTO product_variants (product_id, size_id, color_id, stock, sku)
SELECT p.id, ps.id, pc.id, 0, 'AVN-SIT-RB-XL' FROM products p
  JOIN product_sizes ps ON ps.product_id = p.id AND ps.name = 'XL'
  JOIN product_colors pc ON pc.product_id = p.id AND pc.name = 'Royal Blue'
  WHERE p.slug = 'sitara-royal-blue-kurti';

INSERT INTO product_images (product_id, src, alt, display_order) VALUES
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot1/_TSS1853-full.webp', '_TSS1853.jpg — House of Avenya product view 1', 0),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot1/_TSS1860-full.webp', '_TSS1860.jpg — House of Avenya product view 2', 1),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot1/_TSS1861-full.webp', '_TSS1861.jpg — House of Avenya product view 3', 2),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot1/_TSS1869-full.webp', '_TSS1869.jpg — House of Avenya product view 4', 3),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot1/_TSS1874-full.webp', '_TSS1874.jpg — House of Avenya product view 5', 4),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot1/_TSS1875-full.webp', '_TSS1875.jpg — House of Avenya product view 6', 5),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot1/_TSS1876-full.webp', '_TSS1876.jpg — House of Avenya product view 7', 6),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot1/_TSS1896-full.webp', '_TSS1896.jpg — House of Avenya product view 8', 7),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot1/_TSS1902-full.webp', '_TSS1902.jpg — House of Avenya product view 9', 8),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot1/_TSS1907-full.webp', '_TSS1907.jpg — House of Avenya product view 10', 9),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot1/_TSS1909-full.webp', '_TSS1909.jpg — House of Avenya product view 11', 10),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot1/_TSS1910-full.webp', '_TSS1910.jpg — House of Avenya product view 12', 11),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot1/_TSS1949-full.webp', '_TSS1949.jpg — House of Avenya product view 13', 12),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot1/_TSS1954-full.webp', '_TSS1954.jpg — House of Avenya product view 14', 13),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot1/_TSS1957-full.webp', '_TSS1957.jpg — House of Avenya product view 15', 14),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot1/_TSS1963-full.webp', '_TSS1963.jpg — House of Avenya product view 16', 15),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot3/_TSS1760-full.webp', '_TSS1760.jpg — House of Avenya product view 17', 16),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot3/_TSS1761-full.webp', '_TSS1761.jpg — House of Avenya product view 18', 17),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot3/_TSS1768-full.webp', '_TSS1768.jpg — House of Avenya product view 19', 18),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot3/_TSS1780-full.webp', '_TSS1780.jpg — House of Avenya product view 20', 19),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot3/_TSS1799-full.webp', '_TSS1799.jpg — House of Avenya product view 21', 20),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot3/_TSS1802-full.webp', '_TSS1802.jpg — House of Avenya product view 22', 21),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot3/_TSS1804-full.webp', '_TSS1804.jpg — House of Avenya product view 23', 22),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot3/_TSS1808-full.webp', '_TSS1808.jpg — House of Avenya product view 24', 23),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot3/_TSS1810-full.webp', '_TSS1810.jpg — House of Avenya product view 25', 24),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot3/_TSS1813-full.webp', '_TSS1813.jpg — House of Avenya product view 26', 25),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot3/_TSS1815-full.webp', '_TSS1815.jpg — House of Avenya product view 27', 26),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot3/_TSS1819-full.webp', '_TSS1819.jpg — House of Avenya product view 28', 27),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot3/_TSS1826-full.webp', '_TSS1826.jpg — House of Avenya product view 29', 28),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot3/_TSS1830-full.webp', '_TSS1830.jpg — House of Avenya product view 30', 29),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot3/_TSS1844-full.webp', '_TSS1844.jpg — House of Avenya product view 31', 30),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot3/_TSS1845-full.webp', '_TSS1845.jpg — House of Avenya product view 32', 31),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot3/_TSS1851-full.webp', '_TSS1851.jpg — House of Avenya product view 33', 32),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), '/images/client-shoot/shoot3/_TSS1852-full.webp', '_TSS1852.jpg — House of Avenya product view 34', 33);

INSERT INTO product_details (product_id, label, value, display_order) VALUES
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), 'Product Name', 'Sitara - Short Kurti', 0),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), 'Colour', 'Royal Blue', 1),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), 'Fabric', 'Soft, flowy Georgette', 2),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), 'Work', 'Delicate scattered embellishments', 3),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), 'Neckline', 'Boat Neck', 4),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), 'Sleeves', 'Bell sleeves Full-length', 5),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), 'Fit', 'Relaxed silhouette', 6),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), 'Set Contains', '1 Short Kurti', 7),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), 'Bottom', 'Not included. Jeans shown in photographs are for styling purposes only.', 8),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), 'Available Sizes', 'S, M, L, XL', 9),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), 'Models Wearing', 'XS & XL', 10),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), 'Estimated Dispatch', '5-7 working Days', 11);

INSERT INTO product_care (product_id, instruction, display_order) VALUES
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), 'Gentle hand wash / Machine Wash', 0),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), 'Do not bleach', 1),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), 'Dry in shade', 2),
  ((SELECT id FROM products WHERE slug = 'sitara-royal-blue-kurti'), 'Steam iron on low heat, avoiding direct contact with embellishments', 3);

-- ----------------------------------------------------------------------------
-- STEP 3: VANNAM — Black Georgette Short Kurti (vannam-black-georgette-kurti)
-- ----------------------------------------------------------------------------
INSERT INTO products (id, slug, name, category_id, description, price, compare_at_price, material, is_featured, is_new, is_active)
VALUES (
  '00000000-0000-4000-8000-0000000000a4', 'vannam-black-georgette-kurti', 'VANNAM — Black Georgette Short Kurti',
  (SELECT id FROM categories WHERE slug = 'short-kurtis'),
  'Bring a touch of colour to your everyday style with VANNAM, a chic black georgette short kurti designed with playful Madras-check accents. The distinctive Peter Pan collar, matching sleeve cuffs and front button placket add a charming contrast to the classic black base. Lightweight georgette and an easy, relaxed silhouette make it a comfortable and stylish choice for casual outings and everyday wear. Pair it with denim, straight-fit trousers or leggings for an effortless Indo-western look. Models wearing XS & XL.', 749, NULL, 'Georgette with Madras-check detailing', TRUE, TRUE, TRUE
)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name, category_id = EXCLUDED.category_id, description = EXCLUDED.description,
  price = EXCLUDED.price, compare_at_price = EXCLUDED.compare_at_price, material = EXCLUDED.material,
  is_featured = TRUE, is_new = TRUE, is_active = TRUE;

-- clear previous child rows for this product (idempotent re-runs)
DELETE FROM product_variants   WHERE product_id = (SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti');
DELETE FROM product_images     WHERE product_id = (SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti');
DELETE FROM product_colors     WHERE product_id = (SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti');
DELETE FROM product_sizes      WHERE product_id = (SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti');
DELETE FROM product_details    WHERE product_id = (SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti');
DELETE FROM product_care       WHERE product_id = (SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti');

INSERT INTO product_sizes (product_id, name, display_order) VALUES
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), 'S', 0),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), 'M', 1),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), 'L', 2),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), 'XL', 3);

INSERT INTO product_colors (product_id, name, hex, display_order) VALUES
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), 'Black', '#1a1a1a', 0);

-- variants: stock = 0 placeholder (set real stock in /admin Inventory after apply)
INSERT INTO product_variants (product_id, size_id, color_id, stock, sku)
SELECT p.id, ps.id, pc.id, 0, 'AVN-VAN-BK-S' FROM products p
  JOIN product_sizes ps ON ps.product_id = p.id AND ps.name = 'S'
  JOIN product_colors pc ON pc.product_id = p.id AND pc.name = 'Black'
  WHERE p.slug = 'vannam-black-georgette-kurti';
INSERT INTO product_variants (product_id, size_id, color_id, stock, sku)
SELECT p.id, ps.id, pc.id, 0, 'AVN-VAN-BK-M' FROM products p
  JOIN product_sizes ps ON ps.product_id = p.id AND ps.name = 'M'
  JOIN product_colors pc ON pc.product_id = p.id AND pc.name = 'Black'
  WHERE p.slug = 'vannam-black-georgette-kurti';
INSERT INTO product_variants (product_id, size_id, color_id, stock, sku)
SELECT p.id, ps.id, pc.id, 0, 'AVN-VAN-BK-L' FROM products p
  JOIN product_sizes ps ON ps.product_id = p.id AND ps.name = 'L'
  JOIN product_colors pc ON pc.product_id = p.id AND pc.name = 'Black'
  WHERE p.slug = 'vannam-black-georgette-kurti';
INSERT INTO product_variants (product_id, size_id, color_id, stock, sku)
SELECT p.id, ps.id, pc.id, 0, 'AVN-VAN-BK-XL' FROM products p
  JOIN product_sizes ps ON ps.product_id = p.id AND ps.name = 'XL'
  JOIN product_colors pc ON pc.product_id = p.id AND pc.name = 'Black'
  WHERE p.slug = 'vannam-black-georgette-kurti';

INSERT INTO product_images (product_id, src, alt, display_order) VALUES
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot1/_TSS1970-full.webp', '_TSS1970.jpg — House of Avenya product view 1', 0),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot1/_TSS1974-full.webp', '_TSS1974.jpg — House of Avenya product view 2', 1),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot1/_TSS1979-full.webp', '_TSS1979.jpg — House of Avenya product view 3', 2),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot1/_TSS2011-full.webp', '_TSS2011.jpg — House of Avenya product view 4', 3),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot1/_TSS2015-full.webp', '_TSS2015.jpg — House of Avenya product view 5', 4),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot1/_TSS2017-full.webp', '_TSS2017.jpg — House of Avenya product view 6', 5),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot1/_TSS2018-full.webp', '_TSS2018.jpg — House of Avenya product view 7', 6),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot1/_TSS2023-full.webp', '_TSS2023.jpg — House of Avenya product view 8', 7),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot1/_TSS2026-full.webp', '_TSS2026.jpg — House of Avenya product view 9', 8),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot1/_TSS2030-full.webp', '_TSS2030.jpg — House of Avenya product view 10', 9),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot1/_TSS2034-full.webp', '_TSS2034.jpg — House of Avenya product view 11', 10),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot1/_TSS2054-full.webp', '_TSS2054.jpg — House of Avenya product view 12', 11),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot2/_TSS2062-full.webp', '_TSS2062.jpg — House of Avenya product view 13', 12),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot2/_TSS2073-full.webp', '_TSS2073.jpg — House of Avenya product view 14', 13),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot2/_TSS2074-full.webp', '_TSS2074.jpg — House of Avenya product view 15', 14),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot2/_TSS2075-full.webp', '_TSS2075.jpg — House of Avenya product view 16', 15),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot2/_TSS2077-full.webp', '_TSS2077.jpg — House of Avenya product view 17', 16),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot2/_TSS2078-full.webp', '_TSS2078.jpg — House of Avenya product view 18', 17),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot2/_TSS2081-full.webp', '_TSS2081.jpg — House of Avenya product view 19', 18),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot2/_TSS2103-full.webp', '_TSS2103.jpg — House of Avenya product view 20', 19),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot2/_TSS2108-full.webp', '_TSS2108.jpg — House of Avenya product view 21', 20),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot2/_TSS2109-full.webp', '_TSS2109.jpg — House of Avenya product view 22', 21),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot2/_TSS2114-full.webp', '_TSS2114.jpg — House of Avenya product view 23', 22),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot2/_TSS2116-full.webp', '_TSS2116.jpg — House of Avenya product view 24', 23),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot2/_TSS2129-full.webp', '_TSS2129.jpg — House of Avenya product view 25', 24),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot2/_TSS2157-full.webp', '_TSS2157.jpg — House of Avenya product view 26', 25),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), '/images/client-shoot/shoot2/_TSS2158-full.webp', '_TSS2158.jpg — House of Avenya product view 27', 26);

INSERT INTO product_details (product_id, label, value, display_order) VALUES
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), 'Product Name', 'Vannam – short kurti', 0),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), 'Colour', 'Black with colourful Madras-check accents', 1),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), 'Fabric', 'Georgette', 2),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), 'Neckline', 'Peter Pan collar', 3),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), 'Design Details', 'Madras-check detailing on the collar, sleeve cuffs and front button placket', 4),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), 'Sleeves', 'Short sleeves with Madras-check cuffs', 5),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), 'Front Detail', 'Button detailing on the front placket', 6),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), 'Set Contains', '1 Short Kurti', 7),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), 'Bottom', 'Not included. Jeans shown in the photograph are for styling purposes only.', 8),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), 'Available Sizes', 'S, M, L, XL', 9),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), 'Models Wearing', 'XS & XL', 10),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), 'Estimated Dispatch', 'To be confirmed', 11);

INSERT INTO product_care (product_id, instruction, display_order) VALUES
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), 'Gentle hand wash recommended', 0),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), 'Wash separately with mild detergent', 1),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), 'Do not bleach', 2),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), 'Dry in shade', 3),
  ((SELECT id FROM products WHERE slug = 'vannam-black-georgette-kurti'), 'Steam iron on low heat', 4);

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
  WHERE p.slug IN ('pari-anarkali', 'suvarna-emerald-green-sharara', 'sitara-royal-blue-kurti', 'vannam-black-georgette-kurti');

  SELECT string_agg(slug, ', ') INTO v_bad FROM products
  WHERE is_active = TRUE AND slug NOT IN ('pari-anarkali', 'suvarna-emerald-green-sharara', 'sitara-royal-blue-kurti', 'vannam-black-georgette-kurti');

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
