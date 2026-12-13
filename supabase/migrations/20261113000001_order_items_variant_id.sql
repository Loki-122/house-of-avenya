-- House of Avenya — order_items.variant_id (stable variant link for stock restoration)
-- Created: 2026-11-13
-- Phase 1A — NEW corrective migration. Does not modify any prior migration.
-- Idempotent: safe to re-run.
--
-- Why: order_items currently stores only denormalised size/color NAMES
-- (initial_schema 20261005000000 L184-197). Stock restoration re-resolves
-- variants by name, which breaks on rename/delete and aborts whole orders.
-- A nullable variant_id gives a stable pointer for new orders and for
-- uniquely-resolvable legacy orders.
--
-- ON DELETE SET NULL (chosen deliberately):
--   * order_items is financial history and must never be deleted.
--   * product_variants may be removed by catalogue management.
--   * SET NULL keeps the order item + its size/color snapshot and only clears
--     the pointer, so history is preserved and restoration can still fall back
--     to name matching. CASCADE would delete order history (unacceptable);
--     RESTRICT would block catalogue deletion (unacceptable).
--
-- Backfill rule (deterministic):
--   * Resolve a size/color ONLY when exactly one product_sizes/product_colors
--     row matches (product_id + name). Duplicate names are AMBIGUOUS and are
--     left NULL and reported — never resolved with LIMIT 1.
--   * Resolve a variant ONLY when exactly one product_variants row matches.
--   * Non-null names that do not resolve are UNRESOLVED (never mapped to NULL).

-- ---------------------------------------------------------------------------
-- 1. Column
-- ---------------------------------------------------------------------------
ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS variant_id UUID;

-- ---------------------------------------------------------------------------
-- 2. Foreign key
-- ---------------------------------------------------------------------------
ALTER TABLE public.order_items
  DROP CONSTRAINT IF EXISTS order_items_variant_id_fkey;
ALTER TABLE public.order_items
  ADD CONSTRAINT order_items_variant_id_fkey
  FOREIGN KEY (variant_id) REFERENCES public.product_variants(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_order_items_variant_id
  ON public.order_items (variant_id);

-- ---------------------------------------------------------------------------
-- 3. Backfill — only when exactly one size name, one color name, and one
--    variant match. Idempotent: only touches rows where variant_id IS NULL.
-- ---------------------------------------------------------------------------
WITH resolved AS (
  SELECT
    oi.id AS order_item_id,
    oi.product_id,
    (oi.size IS NULL)  AS size_null,
    (oi.color IS NULL) AS color_null,
    (SELECT ps.id FROM public.product_sizes ps
       WHERE ps.product_id = oi.product_id AND ps.name = oi.size
       ORDER BY ps.id LIMIT 1) AS size_id_any,
    (SELECT count(*)::int FROM public.product_sizes ps
       WHERE ps.product_id = oi.product_id AND ps.name = oi.size) AS size_name_count,
    (SELECT pc.id FROM public.product_colors pc
       WHERE pc.product_id = oi.product_id AND pc.name = oi.color
       ORDER BY pc.id LIMIT 1) AS color_id_any,
    (SELECT count(*)::int FROM public.product_colors pc
       WHERE pc.product_id = oi.product_id AND pc.name = oi.color) AS color_name_count
  FROM public.order_items oi
  WHERE oi.variant_id IS NULL
),
resolved2 AS (
  SELECT
    r.*,
    (r.size_null  OR r.size_name_count  = 1) AS size_ok,
    (r.color_null OR r.color_name_count = 1) AS color_ok,
    CASE WHEN r.size_null  THEN NULL
         WHEN r.size_name_count  = 1 THEN r.size_id_any  END AS size_id,
    CASE WHEN r.color_null THEN NULL
         WHEN r.color_name_count = 1 THEN r.color_id_any END AS color_id
  FROM resolved r
),
match_count AS (
  SELECT r.order_item_id, count(pv.id)::int AS n
  FROM resolved2 r
  LEFT JOIN public.product_variants pv
    ON r.size_ok AND r.color_ok
   AND pv.product_id = r.product_id
   AND pv.size_id  IS NOT DISTINCT FROM r.size_id
   AND pv.color_id IS NOT DISTINCT FROM r.color_id
  GROUP BY r.order_item_id
)
UPDATE public.order_items oi
SET variant_id = pv.id
FROM resolved2 r
JOIN public.product_variants pv
  ON r.size_ok AND r.color_ok
 AND pv.product_id = r.product_id
 AND pv.size_id  IS NOT DISTINCT FROM r.size_id
 AND pv.color_id IS NOT DISTINCT FROM r.color_id
JOIN match_count mc ON mc.order_item_id = r.order_item_id
WHERE oi.id = r.order_item_id
  AND mc.n = 1;

-- ---------------------------------------------------------------------------
-- 4. Discrepancy report — legacy items that cannot be matched uniquely.
--    Read-only view. Grant to service_role (RLS-bypassing) for ops queries.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.order_items_variant_backfill_report AS
WITH resolved AS (
  SELECT
    oi.id AS order_item_id,
    oi.order_id,
    oi.product_id,
    oi.product_name,
    oi.size,
    oi.color,
    (oi.size IS NULL)  AS size_null,
    (oi.color IS NULL) AS color_null,
    (SELECT ps.id FROM public.product_sizes ps
       WHERE ps.product_id = oi.product_id AND ps.name = oi.size
       ORDER BY ps.id LIMIT 1) AS size_id_any,
    (SELECT count(*)::int FROM public.product_sizes ps
       WHERE ps.product_id = oi.product_id AND ps.name = oi.size) AS size_name_count,
    (SELECT pc.id FROM public.product_colors pc
       WHERE pc.product_id = oi.product_id AND pc.name = oi.color
       ORDER BY pc.id LIMIT 1) AS color_id_any,
    (SELECT count(*)::int FROM public.product_colors pc
       WHERE pc.product_id = oi.product_id AND pc.name = oi.color) AS color_name_count
  FROM public.order_items oi
  WHERE oi.variant_id IS NULL
),
resolved2 AS (
  SELECT
    r.*,
    (r.size_null  OR r.size_name_count  = 1) AS size_ok,
    (r.color_null OR r.color_name_count = 1) AS color_ok,
    CASE WHEN r.size_null  THEN NULL
         WHEN r.size_name_count  = 1 THEN r.size_id_any  END AS size_id,
    CASE WHEN r.color_null THEN NULL
         WHEN r.color_name_count = 1 THEN r.color_id_any END AS color_id
  FROM resolved r
),
counts AS (
  SELECT r.order_item_id, count(pv.id)::int AS n
  FROM resolved2 r
  LEFT JOIN public.product_variants pv
    ON r.size_ok AND r.color_ok
   AND pv.product_id = r.product_id
   AND pv.size_id  IS NOT DISTINCT FROM r.size_id
   AND pv.color_id IS NOT DISTINCT FROM r.color_id
  GROUP BY r.order_item_id
)
SELECT
  r.order_item_id,
  r.order_id,
  r.product_id,
  r.product_name,
  r.size,
  r.color,
  c.n AS matching_variants,
  CASE
    WHEN r.size  IS NOT NULL AND r.size_name_count  = 0 THEN 'unresolved_size'
    WHEN r.size  IS NOT NULL AND r.size_name_count  > 1 THEN 'ambiguous_size'
    WHEN r.color IS NOT NULL AND r.color_name_count = 0 THEN 'unresolved_color'
    WHEN r.color IS NOT NULL AND r.color_name_count > 1 THEN 'ambiguous_color'
    WHEN c.n = 0 THEN 'no_matching_variant'
    WHEN c.n > 1 THEN 'ambiguous_variant'
    ELSE 'ok'
  END AS issue
FROM resolved2 r
JOIN counts c ON c.order_item_id = r.order_item_id
WHERE c.n <> 1 OR NOT r.size_ok OR NOT r.color_ok;

GRANT SELECT ON public.order_items_variant_backfill_report TO service_role;