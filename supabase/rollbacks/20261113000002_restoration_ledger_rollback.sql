-- House of Avenya — ROLLBACK for 20261113000002_restoration_ledger.sql
-- Created: 2026-11-13
--
-- Reverts the restoration function and the ledgers it solely owns. It does NOT
-- touch product_variants.stock and does NOT reverse any stock change.
--
-- REVERSE ORDER: run rollback 03 (payment transitions) BEFORE this one, because
-- fail_order_payment depends on restore_order_stock.
--
-- SAFETY:
--   * Refuses to drop non-empty ledgers (never deletes restoration/audit data).
--   * Does NOT drop public.order_stock_restorations: that table may be owned by
--     the earlier 20261024000002 migration. Leaving it is safe and destroys no
--     data (the forward migration only added columns/rows to it).
--   * Uses to_regclass guards so it is safe after a partial apply.

DO $$
BEGIN
  IF to_regclass('public.order_item_restorations') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.order_item_restorations) THEN
      RAISE EXCEPTION 'Refusing to drop non-empty order_item_restorations (restoration history). Drop manually if intended.';
    END IF;
  END IF;
  IF to_regclass('public.order_restoration_discrepancies') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.order_restoration_discrepancies) THEN
      RAISE EXCEPTION 'Refusing to drop non-empty order_restoration_discrepancies (audit history). Drop manually if intended.';
    END IF;
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.restore_order_stock(uuid, text);

DROP TABLE IF EXISTS public.order_restoration_discrepancies;
DROP TABLE IF EXISTS public.order_item_restorations;

-- Intentionally NOT dropped: public.order_stock_restorations
-- (may pre-exist from 20261024000002; dropping it could destroy earlier data).

-- PRIVILEGES: the forward migration granted service_role privileges on
-- pre-existing tables (orders, order_items, product_sizes, product_colors,
-- product_variants) and USAGE on schema public. These are intentionally NOT
-- revoked here: other service_role code may rely on them, and revoking them is
-- outside this rollback's scope. The ledger-table grants disappear with the
-- dropped tables above. No destructive privilege change is made.