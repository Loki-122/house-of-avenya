-- House of Avenya — ROLLBACK for 20261113000003_payment_transitions.sql
-- Created: 2026-11-13
--
-- Reverts the payment transition functions and the audit table. It does NOT
-- change any order's payment_status, does NOT touch stock, and does NOT reverse
-- any stock change.
--
-- REVERSE ORDER: run this FIRST (before rollbacks 02 and 01).
--
-- SAFETY:
--   * Refuses to drop a non-empty audit table (never deletes history).
--   * Uses to_regclass guards so it is safe after a partial apply.

DO $$
BEGIN
  IF to_regclass('public.order_payment_events') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.order_payment_events) THEN
      RAISE EXCEPTION 'Refusing to drop non-empty order_payment_events (audit history). Drop manually if intended.';
    END IF;
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.fail_order_payment(uuid, text, text, boolean);
DROP FUNCTION IF EXISTS public.confirm_order_payment(uuid, text, text);

DROP TABLE IF EXISTS public.order_payment_events;

-- PRIVILEGES: this forward migration only used the orders/order_stock_restorations
-- privileges granted in 20261113000002 and the order_payment_events grant that
-- disappears with the dropped table. No privilege revocation is performed here;
-- revoking service_role privileges on pre-existing tables is out of scope and
-- could break other application code.