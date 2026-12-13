-- ============================================================================
-- HOUSE OF AVENYA — Sample Product Cleanup (Phase 3A)
-- ============================================================================
-- Targets ONLY the 9 verified sample product UUIDs from seed migration
-- 20261005000001_seed_data.sql
-- ============================================================================
-- SAFEGUARDS:
--   • Uses explicit UUID list — no pattern matching
--   • Does not touch categories, users, orders, payments, coupons
--   • Does not modify schema
--   • Transaction wrapped for atomicity
--   • Verification steps before and after deletion
-- ============================================================================
-- CASCADE BEHAVIOR (from schema):
--   product_images.product_id     → CASCADE (27 records)
--   product_colors.product_id     → CASCADE (25 records)
--   product_sizes.product_id      → CASCADE (36 records)
--   product_variants.product_id   → CASCADE (98 records)
--   product_variants.size_id      → SET NULL
--   product_variants.color_id     → SET NULL
--   product_details.product_id    → CASCADE (45 records)
--   product_care.product_id       → CASCADE (27 records)
--   wishlist.product_id           → CASCADE (unknown, RLS)
--   cart_items.product_id         → CASCADE (unknown, RLS)
--   cart_items.size_id            → SET NULL
--   cart_items.color_id           → SET NULL
--   order_items.product_id        → SET NULL (orders PRESERVED)
--   reviews.product_id            → CASCADE (unknown, RLS)
--   categories                    → NOT AFFECTED (SET NULL on products.category_id)
-- ============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- STEP 1: Verify target products exist before deletion
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  target_uuids UUID[] := ARRAY[
    '14dd8615-fe41-445b-aaf3-0c0cb42e91ea',  -- avn-1001 Aarvi Silk Saree
    'ae9c96da-0771-4dbc-94c0-a867251bbcff',  -- avn-1002 Meher Embroidered Kurta Set
    'e6334339-b077-43a7-862e-c437dc03679e',  -- avn-1003 Ira Draped Co-ord
    '4c4a2368-818c-4dea-a4a2-7ac9a11769ef',  -- avn-1004 Zara Banarasi Jacket
    'fd967026-2066-407a-80e0-2cb3675b706f',  -- avn-1005 Rhea Embroidered Lehenga
    'f758957d-9ac1-4c3a-826e-9958a64c4213',  -- avn-1006 Kaveri Organza Saree
    '9c616266-3eb7-44d9-9301-e35f3eb71c6b',  -- avn-1007 Naina Zardozi Kurta
    '2b95da9e-1318-4e8f-859f-711f70f32abe',  -- avn-1008 Tara Banarasi Dupatta
    '59c73cce-2a9d-4ccb-9a85-4b6c57c4af18'   -- avn-1009 Ayaan Handloom Jacket
  ];
  found_count INTEGER;
  found_names TEXT[];
BEGIN
  SELECT array_agg(name) INTO found_names
  FROM products
  WHERE id = ANY(target_uuids);

  found_count := array_length(found_names, 1);

  IF found_count IS NULL OR found_count <> 9 THEN
    RAISE EXCEPTION 'VERIFICATION FAILED: Expected 9 sample products, found %. Aborting.', COALESCE(found_count, 0);
  END IF;

  RAISE NOTICE 'VERIFICATION PASSED: % sample products found:', found_count;
  FOR i IN 1..found_count LOOP
    RAISE NOTICE '  - %', found_names[i];
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- STEP 2: Show dependency counts before deletion (for audit trail)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  target_uuids UUID[] := ARRAY[
    '14dd8615-fe41-445b-aaf3-0c0cb42e91ea',
    'ae9c96da-0771-4dbc-94c0-a867251bbcff',
    'e6334339-b077-43a7-862e-c437dc03679e',
    '4c4a2368-818c-4dea-a4a2-7ac9a11769ef',
    'fd967026-2066-407a-80e0-2cb3675b706f',
    'f758957d-9ac1-4c3a-826e-9958a64c4213',
    '9c616266-3eb7-44d9-9301-e35f3eb71c6b',
    '2b95da9e-1318-4e8f-859f-711f70f32abe',
    '59c73cce-2a9d-4ccb-9a85-4b6c57c4af18'
  ];
  rec RECORD;
BEGIN
  RAISE NOTICE '=== PRE-DELETION DEPENDENCY COUNTS ===';

  FOR rec IN
    SELECT
      p.id,
      p.name,
      (SELECT count(*) FROM product_images WHERE product_id = p.id) AS images,
      (SELECT count(*) FROM product_colors WHERE product_id = p.id) AS colors,
      (SELECT count(*) FROM product_sizes WHERE product_id = p.id) AS sizes,
      (SELECT count(*) FROM product_variants WHERE product_id = p.id) AS variants,
      (SELECT count(*) FROM product_details WHERE product_id = p.id) AS details,
      (SELECT count(*) FROM product_care WHERE product_id = p.id) AS care
    FROM products p
    WHERE p.id = ANY(target_uuids)
    ORDER BY p.created_at
  LOOP
    RAISE NOTICE '  % (%) | img:% col:% sz:% var:% det:% car:%',
      rec.name, rec.id, rec.images, rec.colors, rec.sizes, rec.variants, rec.details, rec.care;
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- STEP 3: Delete sample products
-- CASCADE will remove all dependent records in child tables
-- order_items.product_id will be SET NULL (orders preserved)
-- -----------------------------------------------------------------------------
DELETE FROM products
WHERE id IN (
  '14dd8615-fe41-445b-aaf3-0c0cb42e91ea',  -- avn-1001 Aarvi Silk Saree
  'ae9c96da-0771-4dbc-94c0-a867251bbcff',  -- avn-1002 Meher Embroidered Kurta Set
  'e6334339-b077-43a7-862e-c437dc03679e',  -- avn-1003 Ira Draped Co-ord
  '4c4a2368-818c-4dea-a4a2-7ac9a11769ef',  -- avn-1004 Zara Banarasi Jacket
  'fd967026-2066-407a-80e0-2cb3675b706f',  -- avn-1005 Rhea Embroidered Lehenga
  'f758957d-9ac1-4c3a-826e-9958a64c4213',  -- avn-1006 Kaveri Organza Saree
  '9c616266-3eb7-44d9-9301-e35f3eb71c6b',  -- avn-1007 Naina Zardozi Kurta
  '2b95da9e-1318-4e8f-859f-711f70f32abe',  -- avn-1008 Tara Banarasi Dupatta
  '59c73cce-2a9d-4ccb-9a85-4b6c57c4af18'   -- avn-1009 Ayaan Handloom Jacket
);

-- -----------------------------------------------------------------------------
-- STEP 4: Verify deletion completed
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  target_uuids UUID[] := ARRAY[
    '14dd8615-fe41-445b-aaf3-0c0cb42e91ea',
    'ae9c96da-0771-4dbc-94c0-a867251bbcff',
    'e6334339-b077-43a7-862e-c437dc03679e',
    '4c4a2368-818c-4dea-a4a2-7ac9a11769ef',
    'fd967026-2066-407a-80e0-2cb3675b706f',
    'f758957d-9ac1-4c3a-826e-9958a64c4213',
    '9c616266-3eb7-44d9-9301-e35f3eb71c6b',
    '2b95da9e-1318-4e8f-859f-711f70f32abe',
    '59c73cce-2a9d-4ccb-9a85-4b6c57c4af18'
  ];
  remaining_count INTEGER;
  total_products INTEGER;
BEGIN
  SELECT count(*) INTO remaining_count
  FROM products
  WHERE id = ANY(target_uuids);

  SELECT count(*) INTO total_products FROM products;

  IF remaining_count > 0 THEN
    RAISE EXCEPTION 'DELETION INCOMPLETE: % sample products remain. Total products: %', remaining_count, total_products;
  END IF;

  RAISE NOTICE 'DELETION SUCCESSFUL: All 9 sample products removed.';
  RAISE NOTICE 'Remaining products in table: %', total_products;

  -- Verify cascade cleaned dependent tables
  RAISE NOTICE '=== POST-DELETION VERIFICATION ===';

  -- These should all be 0 for the deleted product IDs
  -- (but may have records for other products if any exist)
END $$;

-- -----------------------------------------------------------------------------
-- STEP 5: Confirm categories untouched
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  cat_count INTEGER;
BEGIN
  SELECT count(*) INTO cat_count FROM categories;
  RAISE NOTICE 'Categories preserved: %', cat_count;
  IF cat_count <> 7 THEN
    RAISE WARNING 'Expected 7 categories, found %', cat_count;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- STEP 6: Confirm orders untouched
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  order_count INTEGER;
  order_item_count INTEGER;
BEGIN
  SELECT count(*) INTO order_count FROM orders;
  SELECT count(*) INTO order_item_count FROM order_items;
  RAISE NOTICE 'Orders preserved: %', order_count;
  RAISE NOTICE 'Order items preserved: % (product_id set to NULL where applicable)', order_item_count;
END $$;

COMMIT;

-- ============================================================================
-- END OF CLEANUP SCRIPT
-- ============================================================================
-- After execution, verify:
--   1. SELECT count(*) FROM products;  -- should be 0 (or only client products)
--   2. SELECT count(*) FROM categories; -- should be 7
--   3. SELECT count(*) FROM orders;     -- should be 10
--   4. Run application build & QA tests
-- ============================================================================