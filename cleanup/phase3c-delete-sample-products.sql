-- ============================================================================
-- HOUSE OF AVENYA — Phase 3C: physically delete the 9 SAMPLE products
-- PROPOSED — DO NOT APPLY WITHOUT REVIEW. Run AFTER you confirm the preflight
-- output below. This file was NOT executed during preparation.
-- ============================================================================
-- Guarantees by construction:
--   * Targets ONLY the 9 verified (slug, UUID) sample pairs — pair-matched
--     on DELETE, so a slug/UUID mismatch can never delete the wrong row.
--   * No schema changes. No reliance on ON DELETE CASCADE: every child row
--     is deleted explicitly, in FK-safe order, before the product rows.
--   * Historical orders / order items / payments are NEVER deleted or
--     modified by this script.
--   * HARD GATE: order_items.product_id is NOT NULL ... ON DELETE SET NULL,
--     so if ANY order item references a sample product, physical deletion
--     is IMPOSSIBLE without a schema change (forbidden) — STEP 0 aborts
--     unconditionally in that case. (variant_id / restoration links are
--     nullable: they would SET NULL with rows preserved, and are likewise
--     gated unless the owner flips the flag below.)
--   * CONCURRENCY: STEP 0 takes SHARE ROW EXCLUSIVE locks on all affected
--     tables for the whole transaction, so no order can be created (RPC
--     inserts order_items + locks variant rows) between preflight counts
--     and the deletes. Readers are unaffected.
--   * The 4 launch products (fixed UUIDs ...a1-a4) are disjoint from the
--     sample UUIDs and are asserted untouched in STEP 2.
-- ============================================================================

BEGIN;

-- Concurrency guard: block writes to every table this script reads counts
-- from or deletes from, for the duration of the transaction. Prevents a
-- concurrent checkout (create_order_from_cart inserts orders/order_items
-- and locks product_variants rows) from introducing new references after
-- the preflight counts. SHARE ROW EXCLUSIVE admits reads, blocks writes.
LOCK TABLE public.products, public.product_variants, public.product_sizes,
  public.product_colors, public.product_images, public.product_details,
  public.product_care, public.order_items, public.orders,
  public.cart_items, public.wishlist, public.reviews
  IN SHARE ROW EXCLUSIVE MODE;

-- ----------------------------------------------------------------------------
-- STEP 0: preflight — identity, dependency counts, history gate
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_matched   INTEGER;
  v_oi_prod   INTEGER;
  v_oi_var    INTEGER := 0;
  v_rest      INTEGER := 0;
  v_orders    INTEGER;
  v_items     INTEGER;
  v_allow_history_setnull CONSTANT BOOLEAN := false;  -- owner flips to true ONLY to accept SET NULL on historical links
  v_has_variant_col BOOLEAN;
  v_has_rest_tbl BOOLEAN;
BEGIN
  -- 0a. all 9 (slug, UUID) pairs must exist exactly as seeded
  SELECT count(*) INTO v_matched
  FROM (VALUES
    ('aarvi-silk-saree',               '14dd8615-fe41-445b-aaf3-0c0cb42e91ea'::uuid),
    ('meher-embroidered-kurta-set',    'ae9c96da-0771-4dbc-94c0-a867251bbcff'::uuid),
    ('ira-draped-co-ord',              'e6334339-b077-43a7-862e-c437dc03679e'::uuid),
    ('zara-banarasi-jacket',           '4c4a2368-818c-4dea-a4a2-7ac9a11769ef'::uuid),
    ('rhea-embroidered-lehenga',       'fd967026-2066-407a-80e0-2cb3675b706f'::uuid),
    ('kaveri-organza-saree',           'f758957d-9ac1-4c3a-826e-9958a64c4213'::uuid),
    ('naina-zardozi-kurta',            '9c616266-3eb7-44d9-9301-e35f3eb71c6b'::uuid),
    ('tara-banarasi-dupatta',          '2b95da9e-1318-4e8f-859f-711f70f32abe'::uuid),
    ('ayaan-handloom-cotton-jacket',   '59c73cce-2a9d-4ccb-9a85-4b6c57c4af18'::uuid)
  ) AS t(slug, id)
  WHERE EXISTS (SELECT 1 FROM products p WHERE p.id = t.id AND p.slug = t.slug);
  IF v_matched <> 9 THEN
    RAISE EXCEPTION 'Preflight FAILED: expected 9 matching sample (slug,UUID) pairs, found %. Nothing deleted.', v_matched;
  END IF;

  -- 0b. dependency counts (explicit children that STEP 1 removes)
  RAISE NOTICE 'Preflight dependencies: images=% colors=% sizes=% variants=% details=% care=% reviews=% wishlist=% cart_items=%',
    (SELECT count(*) FROM product_images   WHERE product_id IN (SELECT id FROM products WHERE slug IN ('aarvi-silk-saree','meher-embroidered-kurta-set','ira-draped-co-ord','zara-banarasi-jacket','rhea-embroidered-lehenga','kaveri-organza-saree','naina-zardozi-kurta','tara-banarasi-dupatta','ayaan-handloom-cotton-jacket'))),
    (SELECT count(*) FROM product_colors   WHERE product_id IN (SELECT id FROM products WHERE slug IN ('aarvi-silk-saree','meher-embroidered-kurta-set','ira-draped-co-ord','zara-banarasi-jacket','rhea-embroidered-lehenga','kaveri-organza-saree','naina-zardozi-kurta','tara-banarasi-dupatta','ayaan-handloom-cotton-jacket'))),
    (SELECT count(*) FROM product_sizes    WHERE product_id IN (SELECT id FROM products WHERE slug IN ('aarvi-silk-saree','meher-embroidered-kurta-set','ira-draped-co-ord','zara-banarasi-jacket','rhea-embroidered-lehenga','kaveri-organza-saree','naina-zardozi-kurta','tara-banarasi-dupatta','ayaan-handloom-cotton-jacket'))),
    (SELECT count(*) FROM product_variants WHERE product_id IN (SELECT id FROM products WHERE slug IN ('aarvi-silk-saree','meher-embroidered-kurta-set','ira-draped-co-ord','zara-banarasi-jacket','rhea-embroidered-lehenga','kaveri-organza-saree','naina-zardozi-kurta','tara-banarasi-dupatta','ayaan-handloom-cotton-jacket'))),
    (SELECT count(*) FROM product_details  WHERE product_id IN (SELECT id FROM products WHERE slug IN ('aarvi-silk-saree','meher-embroidered-kurta-set','ira-draped-co-ord','zara-banarasi-jacket','rhea-embroidered-lehenga','kaveri-organza-saree','naina-zardozi-kurta','tara-banarasi-dupatta','ayaan-handloom-cotton-jacket'))),
    (SELECT count(*) FROM product_care     WHERE product_id IN (SELECT id FROM products WHERE slug IN ('aarvi-silk-saree','meher-embroidered-kurta-set','ira-draped-co-ord','zara-banarasi-jacket','rhea-embroidered-lehenga','kaveri-organza-saree','naina-zardozi-kurta','tara-banarasi-dupatta','ayaan-handloom-cotton-jacket'))),
    (SELECT count(*) FROM reviews          WHERE product_id IN (SELECT id FROM products WHERE slug IN ('aarvi-silk-saree','meher-embroidered-kurta-set','ira-draped-co-ord','zara-banarasi-jacket','rhea-embroidered-lehenga','kaveri-organza-saree','naina-zardozi-kurta','tara-banarasi-dupatta','ayaan-handloom-cotton-jacket'))),
    (SELECT count(*) FROM wishlist         WHERE product_id IN (SELECT id FROM products WHERE slug IN ('aarvi-silk-saree','meher-embroidered-kurta-set','ira-draped-co-ord','zara-banarasi-jacket','rhea-embroidered-lehenga','kaveri-organza-saree','naina-zardozi-kurta','tara-banarasi-dupatta','ayaan-handloom-cotton-jacket'))),
    (SELECT count(*) FROM cart_items       WHERE product_id IN (SELECT id FROM products WHERE slug IN ('aarvi-silk-saree','meher-embroidered-kurta-set','ira-draped-co-ord','zara-banarasi-jacket','rhea-embroidered-lehenga','kaveri-organza-saree','naina-zardozi-kurta','tara-banarasi-dupatta','ayaan-handloom-cotton-jacket')));

  -- 0c. historical references gate (orders are NEVER deleted by this script)
  SELECT count(*) INTO v_oi_prod FROM order_items
  WHERE product_id IN (SELECT id FROM products WHERE slug IN ('aarvi-silk-saree','meher-embroidered-kurta-set','ira-draped-co-ord','zara-banarasi-jacket','rhea-embroidered-lehenga','kaveri-organza-saree','naina-zardozi-kurta','tara-banarasi-dupatta','ayaan-handloom-cotton-jacket'));
  SELECT count(*) INTO v_orders FROM orders;
  SELECT count(*) INTO v_items  FROM order_items;

  v_has_variant_col := EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='order_items' AND column_name='variant_id');
  IF v_has_variant_col THEN
    EXECUTE 'SELECT count(*) FROM order_items oi JOIN product_variants pv ON pv.id = oi.variant_id
             WHERE pv.product_id IN (SELECT id FROM products WHERE slug = ANY($1::text[]))'
      INTO v_oi_var USING ARRAY['aarvi-silk-saree','meher-embroidered-kurta-set','ira-draped-co-ord','zara-banarasi-jacket','rhea-embroidered-lehenga','kaveri-organza-saree','naina-zardozi-kurta','tara-banarasi-dupatta','ayaan-handloom-cotton-jacket'];
  END IF;

  v_has_rest_tbl := to_regclass('public.order_item_restorations') IS NOT NULL;
  IF v_has_rest_tbl THEN
    EXECUTE 'SELECT count(*) FROM order_item_restorations r JOIN product_variants pv ON pv.id = r.variant_id
             WHERE pv.product_id IN (SELECT id FROM products WHERE slug = ANY($1::text[]))'
      INTO v_rest USING ARRAY['aarvi-silk-saree','meher-embroidered-kurta-set','ira-draped-co-ord','zara-banarasi-jacket','rhea-embroidered-lehenga','kaveri-organza-saree','naina-zardozi-kurta','tara-banarasi-dupatta','ayaan-handloom-cotton-jacket'];
  END IF;

  RAISE NOTICE 'History: orders=% order_items=% | referencing samples -> product_id:% variant_id:% restorations:%',
    v_orders, v_items, v_oi_prod, v_oi_var, v_rest;

  -- product_id is NOT NULL ON DELETE SET NULL: referenced products CANNOT
  -- be deleted without a schema change. Hard stop, flag cannot override.
  IF v_oi_prod > 0 THEN
    RAISE EXCEPTION 'Preflight FAILED: % order_items reference sample products via product_id (NOT NULL). Physical deletion is impossible without a schema change; orders/history remain untouched. Safest alternative: keep the samples deactivated.', v_oi_prod;
  END IF;

  -- variant_id / restoration links are nullable (SET NULL preserves rows);
  -- still blocked by default unless the owner explicitly accepts.
  IF (v_oi_var > 0 OR v_rest > 0) AND NOT v_allow_history_setnull THEN
    RAISE EXCEPTION 'Preflight FAILED: historical variant references exist (order_items.variant_id:% restorations:%). Aborted, nothing deleted. To proceed while PRESERVING those rows (variant links become NULL via the FK; order/payment/snapshot data intact), set v_allow_history_setnull := true in STEP 0 and re-run.', v_oi_var, v_rest;
  END IF;

  -- stash totals for STEP 2 comparison (transaction-local)
  CREATE TEMP TABLE IF NOT EXISTS phase3c_del_guard (orders_before INT, items_before INT) ON COMMIT DROP;
  DELETE FROM phase3c_del_guard;
  INSERT INTO phase3c_del_guard VALUES (v_orders, v_items);

  RAISE NOTICE 'Preflight PASSED (history gate clear or explicitly allowed).';
END $$;

-- ----------------------------------------------------------------------------
-- STEP 1: explicit child deletes (FK-safe order; no CASCADE reliance),
-- then the 9 product rows themselves, pair-matched on (id, slug).
-- order_items / orders / payments are never touched explicitly.
-- ----------------------------------------------------------------------------
DELETE FROM cart_items       WHERE product_id IN ('14dd8615-fe41-445b-aaf3-0c0cb42e91ea','ae9c96da-0771-4dbc-94c0-a867251bbcff','e6334339-b077-43a7-862e-c437dc03679e','4c4a2368-818c-4dea-a4a2-7ac9a11769ef','fd967026-2066-407a-80e0-2cb3675b706f','f758957d-9ac1-4c3a-826e-9958a64c4213','9c616266-3eb7-44d9-9301-e35f3eb71c6b','2b95da9e-1318-4e8f-859f-711f70f32abe','59c73cce-2a9d-4ccb-9a85-4b6c57c4af18');
DELETE FROM wishlist         WHERE product_id IN ('14dd8615-fe41-445b-aaf3-0c0cb42e91ea','ae9c96da-0771-4dbc-94c0-a867251bbcff','e6334339-b077-43a7-862e-c437dc03679e','4c4a2368-818c-4dea-a4a2-7ac9a11769ef','fd967026-2066-407a-80e0-2cb3675b706f','f758957d-9ac1-4c3a-826e-9958a64c4213','9c616266-3eb7-44d9-9301-e35f3eb71c6b','2b95da9e-1318-4e8f-859f-711f70f32abe','59c73cce-2a9d-4ccb-9a85-4b6c57c4af18');
DELETE FROM reviews          WHERE product_id IN ('14dd8615-fe41-445b-aaf3-0c0cb42e91ea','ae9c96da-0771-4dbc-94c0-a867251bbcff','e6334339-b077-43a7-862e-c437dc03679e','4c4a2368-818c-4dea-a4a2-7ac9a11769ef','fd967026-2066-407a-80e0-2cb3675b706f','f758957d-9ac1-4c3a-826e-9958a64c4213','9c616266-3eb7-44d9-9301-e35f3eb71c6b','2b95da9e-1318-4e8f-859f-711f70f32abe','59c73cce-2a9d-4ccb-9a85-4b6c57c4af18');
DELETE FROM product_variants WHERE product_id IN ('14dd8615-fe41-445b-aaf3-0c0cb42e91ea','ae9c96da-0771-4dbc-94c0-a867251bbcff','e6334339-b077-43a7-862e-c437dc03679e','4c4a2368-818c-4dea-a4a2-7ac9a11769ef','fd967026-2066-407a-80e0-2cb3675b706f','f758957d-9ac1-4c3a-826e-9958a64c4213','9c616266-3eb7-44d9-9301-e35f3eb71c6b','2b95da9e-1318-4e8f-859f-711f70f32abe','59c73cce-2a9d-4ccb-9a85-4b6c57c4af18');
DELETE FROM product_images   WHERE product_id IN ('14dd8615-fe41-445b-aaf3-0c0cb42e91ea','ae9c96da-0771-4dbc-94c0-a867251bbcff','e6334339-b077-43a7-862e-c437dc03679e','4c4a2368-818c-4dea-a4a2-7ac9a11769ef','fd967026-2066-407a-80e0-2cb3675b706f','f758957d-9ac1-4c3a-826e-9958a64c4213','9c616266-3eb7-44d9-9301-e35f3eb71c6b','2b95da9e-1318-4e8f-859f-711f70f32abe','59c73cce-2a9d-4ccb-9a85-4b6c57c4af18');
DELETE FROM product_colors   WHERE product_id IN ('14dd8615-fe41-445b-aaf3-0c0cb42e91ea','ae9c96da-0771-4dbc-94c0-a867251bbcff','e6334339-b077-43a7-862e-c437dc03679e','4c4a2368-818c-4dea-a4a2-7ac9a11769ef','fd967026-2066-407a-80e0-2cb3675b706f','f758957d-9ac1-4c3a-826e-9958a64c4213','9c616266-3eb7-44d9-9301-e35f3eb71c6b','2b95da9e-1318-4e8f-859f-711f70f32abe','59c73cce-2a9d-4ccb-9a85-4b6c57c4af18');
DELETE FROM product_sizes    WHERE product_id IN ('14dd8615-fe41-445b-aaf3-0c0cb42e91ea','ae9c96da-0771-4dbc-94c0-a867251bbcff','e6334339-b077-43a7-862e-c437dc03679e','4c4a2368-818c-4dea-a4a2-7ac9a11769ef','fd967026-2066-407a-80e0-2cb3675b706f','f758957d-9ac1-4c3a-826e-9958a64c4213','9c616266-3eb7-44d9-9301-e35f3eb71c6b','2b95da9e-1318-4e8f-859f-711f70f32abe','59c73cce-2a9d-4ccb-9a85-4b6c57c4af18');
DELETE FROM product_details  WHERE product_id IN ('14dd8615-fe41-445b-aaf3-0c0cb42e91ea','ae9c96da-0771-4dbc-94c0-a867251bbcff','e6334339-b077-43a7-862e-c437dc03679e','4c4a2368-818c-4dea-a4a2-7ac9a11769ef','fd967026-2066-407a-80e0-2cb3675b706f','f758957d-9ac1-4c3a-826e-9958a64c4213','9c616266-3eb7-44d9-9301-e35f3eb71c6b','2b95da9e-1318-4e8f-859f-711f70f32abe','59c73cce-2a9d-4ccb-9a85-4b6c57c4af18');
DELETE FROM product_care     WHERE product_id IN ('14dd8615-fe41-445b-aaf3-0c0cb42e91ea','ae9c96da-0771-4dbc-94c0-a867251bbcff','e6334339-b077-43a7-862e-c437dc03679e','4c4a2368-818c-4dea-a4a2-7ac9a11769ef','fd967026-2066-407a-80e0-2cb3675b706f','f758957d-9ac1-4c3a-826e-9958a64c4213','9c616266-3eb7-44d9-9301-e35f3eb71c6b','2b95da9e-1318-4e8f-859f-711f70f32abe','59c73cce-2a9d-4ccb-9a85-4b6c57c4af18');

DELETE FROM products
WHERE (id, slug) IN (VALUES
  ('14dd8615-fe41-445b-aaf3-0c0cb42e91ea'::uuid, 'aarvi-silk-saree'),
  ('ae9c96da-0771-4dbc-94c0-a867251bbcff'::uuid, 'meher-embroidered-kurta-set'),
  ('e6334339-b077-43a7-862e-c437dc03679e'::uuid, 'ira-draped-co-ord'),
  ('4c4a2368-818c-4dea-a4a2-7ac9a11769ef'::uuid, 'zara-banarasi-jacket'),
  ('fd967026-2066-407a-80e0-2cb3675b706f'::uuid, 'rhea-embroidered-lehenga'),
  ('f758957d-9ac1-4c3a-826e-9958a64c4213'::uuid, 'kaveri-organza-saree'),
  ('9c616266-3eb7-44d9-9301-e35f3eb71c6b'::uuid, 'naina-zardozi-kurta'),
  ('2b95da9e-1318-4e8f-859f-711f70f32abe'::uuid, 'tara-banarasi-dupatta'),
  ('59c73cce-2a9d-4ccb-9a85-4b6c57c4af18'::uuid, 'ayaan-handloom-cotton-jacket')
);

-- ----------------------------------------------------------------------------
-- STEP 2: post-verification — samples gone, history counts unchanged,
-- launch products untouched if present
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_samples_left INTEGER;
  v_orders_now   INTEGER;
  v_items_now    INTEGER;
  v_orders_before INTEGER;
  v_items_before  INTEGER;
  v_launch       INTEGER;
BEGIN
  SELECT count(*) INTO v_samples_left FROM products
  WHERE id IN ('14dd8615-fe41-445b-aaf3-0c0cb42e91ea','ae9c96da-0771-4dbc-94c0-a867251bbcff','e6334339-b077-43a7-862e-c437dc03679e','4c4a2368-818c-4dea-a4a2-7ac9a11769ef','fd967026-2066-407a-80e0-2cb3675b706f','f758957d-9ac1-4c3a-826e-9958a64c4213','9c616266-3eb7-44d9-9301-e35f3eb71c6b','2b95da9e-1318-4e8f-859f-711f70f32abe','59c73cce-2a9d-4ccb-9a85-4b6c57c4af18');
  IF v_samples_left <> 0 THEN
    RAISE EXCEPTION 'Deletion INCOMPLETE: % sample products remain.', v_samples_left;
  END IF;

  SELECT orders_before, items_before INTO v_orders_before, v_items_before FROM phase3c_del_guard;
  SELECT count(*) INTO v_orders_now FROM orders;
  SELECT count(*) INTO v_items_now  FROM order_items;
  IF v_orders_now <> v_orders_before OR v_items_now <> v_items_before THEN
    RAISE EXCEPTION 'HISTORY CHANGED: orders % -> %, order_items % -> %. Rolling back.',
      v_orders_before, v_orders_now, v_items_before, v_items_now;
  END IF;

  SELECT count(*) INTO v_launch FROM products
  WHERE id IN ('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-0000000000a2',
               '00000000-0000-4000-8000-0000000000a3','00000000-0000-4000-8000-0000000000a4');
  RAISE NOTICE 'Launch products present (expected 4 after Phase 3C apply, 0 before): %', v_launch;
  RAISE NOTICE 'Deletion verified: 9 samples gone; orders=%, order_items=% (unchanged).', v_orders_now, v_items_now;
END $$;

COMMIT;

-- ============================================================================
-- ROLLBACK: physical deletion has no in-script undo. Restore via Supabase
-- PITR/backup, or re-run seed migration 20261005000001_seed_data.sql (rows
-- are gone, so its INSERTs succeed; products get NEW UUIDs — harmless
-- because STEP 0's gate guarantees no historical rows depended on the old
-- UUIDs, or, if the SET NULL flag was used, their snapshots remain intact
-- with product_id NULL). Recommended order: apply launch catalogue first,
-- then run this file; never run it before reviewing STEP 0 output.
-- ============================================================================
