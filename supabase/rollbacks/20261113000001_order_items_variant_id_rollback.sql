-- House of Avenya — ROLLBACK for 20261113000001_order_items_variant_id.sql
-- Created: 2026-11-13
--
-- Reverts ONLY the additive variant_id pointer. It does NOT delete order_items,
-- does NOT touch product_variants.stock, and does NOT reverse any stock change.
-- variant_id is a derived pointer and can be recomputed by re-running the
-- forward migration, so dropping it loses no financial history.
--
-- SAFE UNDER PARTIAL APPLY: every statement uses IF EXISTS, so missing objects
-- (view/index/constraint/column) are skipped without error.
--
-- Reverse order: run this LAST (after rollbacks 03 and 02), because later
-- phases may still depend on variant_id.

DROP VIEW IF EXISTS public.order_items_variant_backfill_report;

DROP INDEX IF EXISTS public.idx_order_items_variant_id;

ALTER TABLE public.order_items
  DROP CONSTRAINT IF EXISTS order_items_variant_id_fkey;

ALTER TABLE public.order_items
  DROP COLUMN IF EXISTS variant_id;