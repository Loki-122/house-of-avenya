-- House of Avenya — payment state transitions (audit + confirm + fail)
-- Created: 2026-11-13
-- Phase 1A — NEW corrective migration. Does not modify any prior migration.
-- Idempotent: safe to re-run.
--
-- Trigger compatibility (verified against production facts):
--   public.protect_payment_fields() is SECURITY INVOKER, empty search_path,
--   enabled BEFORE UPDATE on orders, and allows current_user = 'service_role'
--   (and admins). Therefore these functions are SECURITY INVOKER and are
--   executed by service_role, so current_user = 'service_role' passes the
--   trigger. A SECURITY DEFINER version would run as the owner and be rejected.
--
-- Terminal states:
--   * payment_status 'paid' is terminal for failure (never downgrade).
--   * payment_status 'refunded' is terminal (never auto-restore to paid).
--   * order status 'cancelled'/'delivered'/'returned' is terminal: confirm will
--     NOT un-cancel / re-confirm such orders; it requires reconciliation, and
--     fail_order_payment applies the same guard (no auto-fail / stock release).
--   * order status 'processing'/'shipped' is preserved by confirm (only 'pending'
--     becomes 'confirmed'); it is never downgraded.
--
-- NULL payment_status:
--   * Every comparison against a terminal status uses `=` (NULL never matches,
--     so NULL is never treated as paid/refunded).
--   * The confirm UPDATE uses `IS DISTINCT FROM 'paid'`, so a NULL status IS
--     confirmed (a NULL status is not a terminal 'paid').
--
-- Status values: only 'failed' and 'cancelled' are treated as definitive gateway
--   failures. 'captured' routes to confirm (never fail). 'authorized' is a HOLD
--   (never fail, never release stock). NULL/unknown statuses are rejected and
--   never trigger stock restoration. No new/invented status strings are written.
--
-- Multiple attempts: the DB layer CANNOT detect a captured sibling attempt for
--   the same Razorpay order. The APPLICATION must reconcile all attempts
--   (payments.all / orders.fetch) and call confirm_order_payment if any attempt
--   is captured before it calls fail_order_payment.
--
-- RETENTION POLICY (financial audit):
--   order_payment_events is financial audit history and is protected from silent
--   cascade deletion: its FK is ON DELETE RESTRICT. Deleting an order that still
--   has payment events will FAIL by design; the caller must archive/export the
--   events (or explicitly delete them) first. This does NOT delete any history.
--
--   BUSINESS DECISION REQUIRED: choose ONE of
--     (a) keep RESTRICT (implemented default) and add an archive-before-delete
--         step in the order-deletion path;
--     (b) move order deletion to a soft-delete model so events are never removed;
--     (c) schedule an explicit purge/archive job with a documented retention
--         window.
--   The default (a) is non-destructive; it does not guess a retention window.

-- ---------------------------------------------------------------------------
-- 1. Audit log (append-only, retention-protected)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.order_payment_events (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id           uuid NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  event              text NOT NULL,
  gateway_status     text,
  razorpay_payment_id text,
  signature_valid    boolean,
  actor              text,
  detail             jsonb,
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_order_payment_events_order
  ON public.order_payment_events (order_id, created_at);

ALTER TABLE public.order_payment_events ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON public.order_payment_events TO service_role;

-- ---------------------------------------------------------------------------
-- Privilege analysis (both functions are SECURITY INVOKER, run as service_role)
-- ---------------------------------------------------------------------------
-- confirm_order_payment / fail_order_payment:
--   SELECT, UPDATE public.orders                   lock + payment_status transition
--   SELECT        public.order_stock_restorations  already-restored check
--   INSERT        public.order_payment_events      audit rows
-- fail_order_payment additionally calls restore_order_stock, whose privileges
-- are granted explicitly in 20261113000002_restoration_ledger.sql:
--   SELECT        public.order_items
--   SELECT        public.product_sizes
--   SELECT        public.product_colors
--   SELECT, UPDATE public.product_variants
--   SELECT, INSERT, UPDATE public.order_stock_restorations
--   SELECT, INSERT, DELETE public.order_item_restorations
--   SELECT, INSERT, DELETE public.order_restoration_discrepancies
-- USAGE on schema public and SELECT/UPDATE on orders are granted there (file 2
-- runs first). Do NOT rely on Supabase default privileges.

-- ---------------------------------------------------------------------------
-- 2. confirm_order_payment(p_order_id, p_payment_id, p_signature)
--    Locks the order; refuses to confirm a refunded, terminal, or restored order.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.confirm_order_payment(
  p_order_id   uuid,
  p_payment_id text,
  p_signature  text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_order    record;
  v_restored boolean;
BEGIN
  SELECT id, payment_status, status
    INTO v_order
    FROM public.orders
   WHERE id = p_order_id
     FOR UPDATE;

  IF v_order.id IS NULL THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  IF v_order.payment_status = 'paid' THEN
    INSERT INTO public.order_payment_events(order_id, event, razorpay_payment_id, actor)
    VALUES (p_order_id, 'already_paid', p_payment_id, 'service_role');
    RETURN jsonb_build_object('status', 'already_paid');
  END IF;

  -- Refunded is terminal: never auto-restore to paid.
  IF v_order.payment_status = 'refunded' THEN
    INSERT INTO public.order_payment_events(order_id, event, razorpay_payment_id, actor)
    VALUES (p_order_id, 'refunded_no_change', p_payment_id, 'service_role');
    RETURN jsonb_build_object('status', 'refunded_no_change');
  END IF;

  -- Terminal order status: do not un-cancel / re-confirm automatically.
  IF v_order.status IN ('cancelled', 'delivered', 'returned') THEN
    INSERT INTO public.order_payment_events(order_id, event, razorpay_payment_id, actor, detail)
    VALUES (p_order_id, 'terminal_order_no_change', p_payment_id, 'service_role',
            jsonb_build_object('order_status', v_order.status));
    RETURN jsonb_build_object('status', 'reconciliation_required');
  END IF;

  -- Stock already restored -> never silently confirm.
  SELECT EXISTS (
    SELECT 1 FROM public.order_stock_restorations WHERE order_id = p_order_id
  ) INTO v_restored;

  IF v_restored THEN
    INSERT INTO public.order_payment_events(order_id, event, razorpay_payment_id, actor, detail)
    VALUES (p_order_id, 'reconciliation_required', p_payment_id, 'service_role',
            jsonb_build_object('note', 'stock already restored'));
    RETURN jsonb_build_object('status', 'reconciliation_required');
  END IF;

  -- Terminal: paid/confirmed. Trigger allows service_role.
  -- IS DISTINCT FROM 'paid' (not <>): a NULL payment_status IS confirmable.
  -- Only a 'pending' order transitions to 'confirmed'; an in-flight fulfillment
  -- status (processing/shipped) is preserved, never downgraded. Terminal order
  -- statuses (cancelled/delivered/returned) are already rejected above.
  UPDATE public.orders
     SET payment_status       = 'paid',
         razorpay_payment_id  = p_payment_id,
         razorpay_signature   = p_signature,
         status               = CASE
                                  WHEN status = 'pending' THEN 'confirmed'
                                  ELSE status
                                END,
         updated_at           = now()
   WHERE id = p_order_id
     AND payment_status IS DISTINCT FROM 'paid';

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'already_paid');
  END IF;

  INSERT INTO public.order_payment_events(order_id, event, razorpay_payment_id, signature_valid, actor)
  VALUES (p_order_id, 'confirmed', p_payment_id, NULL, 'service_role');

  RETURN jsonb_build_object('status', 'confirmed');
END;
$$;

REVOKE EXECUTE ON FUNCTION public.confirm_order_payment(uuid, text, text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.confirm_order_payment(uuid, text, text) FROM anon;
REVOKE EXECUTE ON FUNCTION public.confirm_order_payment(uuid, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_order_payment(uuid, text, text) TO service_role;

-- ---------------------------------------------------------------------------
-- 3. fail_order_payment(p_order_id, p_gateway_status, p_payment_id, p_signature_valid)
--    Only a DEFINITIVE gateway failure may transition to failed.
--    Signature validity is audit-only and NEVER the sole proof of failure.
--    NULL gateway status is rejected. The application must reconcile all
--    attempts before calling; this function enforces paid/refunded terminality,
--    terminal order status (cancelled/delivered/returned) and the authorized
--    hold at the DB layer.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fail_order_payment(
  p_order_id         uuid,
  p_gateway_status   text,
  p_payment_id       text,
  p_signature_valid  boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_order    record;
  v_result   jsonb;
  v_restored integer;
  v_disc     integer;
BEGIN
  SELECT id, payment_status, status
    INTO v_order
    FROM public.orders
   WHERE id = p_order_id
     FOR UPDATE;

  IF v_order.id IS NULL THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  -- Captured is terminal: never downgrade.
  IF v_order.payment_status = 'paid' THEN
    INSERT INTO public.order_payment_events(order_id, event, gateway_status, razorpay_payment_id, signature_valid, actor)
    VALUES (p_order_id, 'already_paid', p_gateway_status, p_payment_id, p_signature_valid, 'service_role');
    RETURN jsonb_build_object('status', 'already_paid');
  END IF;

  IF v_order.payment_status = 'refunded' THEN
    INSERT INTO public.order_payment_events(order_id, event, gateway_status, razorpay_payment_id, signature_valid, actor)
    VALUES (p_order_id, 'refunded_no_change', p_gateway_status, p_payment_id, p_signature_valid, 'service_role');
    RETURN jsonb_build_object('status', 'refunded_no_change');
  END IF;

  -- Terminal order status: never fail or restore stock automatically. Mirrors
  -- confirm_order_payment so both state machines agree on terminal states.
  IF v_order.status IN ('cancelled', 'delivered', 'returned') THEN
    INSERT INTO public.order_payment_events(order_id, event, gateway_status, razorpay_payment_id, signature_valid, actor, detail)
    VALUES (p_order_id, 'terminal_order_no_change', p_gateway_status, p_payment_id, p_signature_valid, 'service_role',
            jsonb_build_object('order_status', v_order.status));
    RETURN jsonb_build_object('status', 'reconciliation_required');
  END IF;

  -- Explicitly reject NULL gateway status: never treat it as a failure.
  IF p_gateway_status IS NULL THEN
    INSERT INTO public.order_payment_events(order_id, event, gateway_status, razorpay_payment_id, signature_valid, actor, detail)
    VALUES (p_order_id, 'null_gateway_status', NULL, p_payment_id, p_signature_valid, 'service_role',
            jsonb_build_object('note', 'no state change'));
    RETURN jsonb_build_object('status', 'rejected_null_status');
  END IF;

  -- If stock was already restored (e.g. expired-then-failed, or a duplicate
  -- failure), never overwrite; require manual reconciliation.
  IF EXISTS (
    SELECT 1 FROM public.order_stock_restorations WHERE order_id = p_order_id
  ) THEN
    INSERT INTO public.order_payment_events(order_id, event, gateway_status, razorpay_payment_id, signature_valid, actor)
    VALUES (p_order_id, 'reconciliation_required', p_gateway_status, p_payment_id, p_signature_valid, 'service_role');
    RETURN jsonb_build_object('status', 'reconciliation_required');
  END IF;

  -- Authorized may still be captured: hold, never fail, never release stock.
  IF p_gateway_status = 'authorized' THEN
    INSERT INTO public.order_payment_events(order_id, event, gateway_status, razorpay_payment_id, signature_valid, actor)
    VALUES (p_order_id, 'authorized_hold', p_gateway_status, p_payment_id, p_signature_valid, 'service_role');
    RETURN jsonb_build_object('status', 'authorized_hold');
  END IF;

  -- Captured must be confirmed, not failed.
  IF p_gateway_status = 'captured' THEN
    INSERT INTO public.order_payment_events(order_id, event, gateway_status, razorpay_payment_id, signature_valid, actor)
    VALUES (p_order_id, 'captured_use_confirm', p_gateway_status, p_payment_id, p_signature_valid, 'service_role');
    RETURN jsonb_build_object('status', 'captured_use_confirm');
  END IF;

  -- Only definitive gateway failure proceeds; anything else (incl. unknown
  -- non-null strings) never triggers restoration.
  IF p_gateway_status NOT IN ('failed', 'cancelled') THEN
    INSERT INTO public.order_payment_events(order_id, event, gateway_status, razorpay_payment_id, signature_valid, actor, detail)
    VALUES (p_order_id, 'non_terminal_no_change', p_gateway_status, p_payment_id, p_signature_valid, 'service_role',
            jsonb_build_object('note', 'no state change'));
    RETURN jsonb_build_object('status', 'non_terminal_no_change');
  END IF;

  -- Definitive failure -> failed. Guards above excluded paid/refunded/restored.
  UPDATE public.orders
     SET payment_status      = 'failed',
         razorpay_payment_id = COALESCE(p_payment_id, razorpay_payment_id),
         updated_at          = now()
   WHERE id = p_order_id;

  IF NOT FOUND THEN
    INSERT INTO public.order_payment_events(order_id, event, gateway_status, razorpay_payment_id, signature_valid, actor)
    VALUES (p_order_id, 'order_missing', p_gateway_status, p_payment_id, p_signature_valid, 'service_role');
    RETURN jsonb_build_object('status', 'order_missing');
  END IF;

  -- Restore stock exactly once (idempotent via ledgers).
  v_result := public.restore_order_stock(p_order_id, 'payment_failed');
  v_restored := (v_result ->> 'restored_items')::int;
  v_disc     := (v_result ->> 'discrepancy_items')::int;

  INSERT INTO public.order_payment_events(order_id, event, gateway_status, razorpay_payment_id, signature_valid, actor, detail)
  VALUES (p_order_id, 'failed_and_restored', p_gateway_status, p_payment_id, p_signature_valid, 'service_role',
          jsonb_build_object('restored_items', v_restored, 'discrepancy_items', v_disc));

  RETURN jsonb_build_object(
    'status', 'failed',
    'restored_items', v_restored,
    'discrepancy_items', v_disc
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fail_order_payment(uuid, text, text, boolean) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.fail_order_payment(uuid, text, text, boolean) FROM anon;
REVOKE EXECUTE ON FUNCTION public.fail_order_payment(uuid, text, text, boolean) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.fail_order_payment(uuid, text, text, boolean) TO service_role;