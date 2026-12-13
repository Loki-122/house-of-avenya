-- ============================================================================
-- HOUSE OF AVENYA — Phase 3C rollback (PROPOSED — pair for
-- cleanup/phase3c-launch-catalogue.sql)
-- ============================================================================
-- Effect: restores the pre-3C live catalogue by flag flips ONLY.
--   * The 4 launch products are DEACTIVATED (is_active=false) — NOT deleted.
--     Product records, child rows and any order_items references are
--     preserved; the products simply stop being visible to the storefront
--     (public RLS requires is_active=true) while remaining in /admin.
--   * The 9 sample products are REACTIVATED (is_active=true).
--
-- Notes:
--   * The 3 launch categories are left in place (harmless; they have no
--     active products after rollback). Remove manually only if desired.
--   * If the optional hard-delete migration
--     (20261212172307_cleanup_sample_products.sql) has ALSO been applied,
--     samples no longer exist to reactivate — use Supabase PITR/backup
--     restore instead, then re-run this file's verification block.
--   * To fully remove launch products later, delete them via /admin after
--     confirming no orders reference them (order_items.product_id -> SET NULL
--     preserves order history rows either way).
-- ============================================================================

BEGIN;

-- 1. Deactivate the 4 launch products (records preserved, hidden from storefront)
UPDATE products SET is_active = false
WHERE slug IN (
  'pari-anarkali',
  'suvarna-emerald-green-sharara',
  'sitara-royal-blue-kurti',
  'vannam-black-georgette-kurti'
);

-- 2. Reactivate the 9 sample products
UPDATE products SET is_active = true
WHERE slug IN (
  'aarvi-silk-saree',
  'meher-embroidered-kurta-set',
  'ira-draped-co-ord',
  'zara-banarasi-jacket',
  'rhea-embroidered-lehenga',
  'kaveri-organza-saree',
  'naina-zardozi-kurta',
  'tara-banarasi-dupatta',
  'ayaan-handloom-cotton-jacket'
);

-- 3. Verify: exactly the 9 samples active, launch products present but inactive
DO $$
DECLARE
  v_active INTEGER;
  v_launch_active INTEGER;
  v_bad TEXT;
BEGIN
  SELECT count(*) INTO v_active FROM products WHERE is_active = TRUE;
  SELECT count(*) INTO v_launch_active FROM products
  WHERE is_active = TRUE AND slug IN (
    'pari-anarkali', 'suvarna-emerald-green-sharara',
    'sitara-royal-blue-kurti', 'vannam-black-georgette-kurti'
  );
  SELECT string_agg(slug, ', ') INTO v_bad FROM products
  WHERE is_active = TRUE AND slug NOT IN (
    'aarvi-silk-saree', 'meher-embroidered-kurta-set', 'ira-draped-co-ord',
    'zara-banarasi-jacket', 'rhea-embroidered-lehenga', 'kaveri-organza-saree',
    'naina-zardozi-kurta', 'tara-banarasi-dupatta', 'ayaan-handloom-cotton-jacket'
  );

  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'Rollback incomplete: unexpected active products: %', v_bad;
  END IF;
  IF v_active <> 9 THEN
    RAISE EXCEPTION 'Rollback incomplete: expected 9 active products, found %', v_active;
  END IF;
  IF v_launch_active <> 0 THEN
    RAISE EXCEPTION 'Rollback incomplete: % launch products still active', v_launch_active;
  END IF;

  RAISE NOTICE 'Phase 3C rollback verified: 9 samples active, 4 launch products deactivated (preserved).';
END $$;

COMMIT;
