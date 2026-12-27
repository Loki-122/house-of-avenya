-- ===========================================================================
-- House of Avenya — Atomic order cancellation RPC
-- Created: 2026-12-26
-- Revised: 2026-12-27 (restore inventory + audit on cancellation)
--
-- Replaces the previous read-then-update cancel flow with a single
-- transaction that locks the order row, checks for authorised/captured/
-- confirmed payment events, cancels only when safe, RESTORES INVENTORY via
-- restore_order_stock(p_order_id, 'cancelled'), and writes a cancellation
-- audit event — all in one transaction.
--
-- confirm_order_payment / fail_order_payment also lock the order row FOR
-- UPDATE and treat terminal statuses (cancelled/delivered/returned) as
-- non-confirmable, so a concurrent cancel vs confirm is serialised.
--
-- STOCK RESTORATION GUARANTEES
--   * Stock is deducted by create_order_from_cart at order creation, so an
--     unpaid pending/failed order has stock already deducted. Cancellation
--     must return it via restore_order_stock('cancelled').
--   * restore_order_stock is ledger-guarded and idempotent per order item
--     (order_item_restorations claim + ON CONFLICT DO NOTHING), so calling
--     it cannot double-restore, and a repeated cancel cannot re-restore.
--   * The whole body runs in ONE transaction. If restore_order_stock raises,
--     the exception propagates and the entire transaction — including the
--     status UPDATE and any audit insert — rolls back. There is deliberately
--     no EXCEPTION handler that would swallow the failure.
--   * restore_order_stock('cancelled') requires the order to already be
--     'cancelled' (set by the guarded UPDATE above) and never restores for
--     paid/refunded orders.
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.cancel_order(
  p_order_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_order record;
  v_event record;
  v_updated integer;
  v_restore jsonb;
BEGIN
  -- Lock the order row; serialises against confirm/fail (which also lock it).
  SELECT id, status, payment_status
    INTO v_order
    FROM public.orders
   WHERE id = p_order_id
     FOR UPDATE;

  IF v_order.id IS NULL THEN
    RETURN jsonb_build_object('status', 'order_missing');
  END IF;

  -- Never cancel paid/refunded orders through this action.
  IF v_order.payment_status IN ('paid', 'refunded') THEN
    RETURN jsonb_build_object(
      'status', 'not_cancellable',
      'reason', 'already_paid_or_refunded'
    );
  END IF;

  -- Only non-terminal orders are cancellable.
  IF v_order.status NOT IN ('pending', 'failed') THEN
    RETURN jsonb_build_object(
      'status', 'not_cancellable',
      'reason', 'terminal_order_status'
    );
  END IF;

  IF v_order.payment_status NOT IN ('pending', 'failed') THEN
    RETURN jsonb_build_object(
      'status', 'not_cancellable',
      'reason', 'non_unpaid_payment'
    );
  END IF;

  -- Check for an authorised/captured/confirmed payment under the row lock.
  SELECT 1
    INTO v_event
    FROM public.order_payment_events
   WHERE order_id = p_order_id
     AND event IN (
       'authorized',
       'authorized_hold',
       'captured',
       'captured_use_confirm',
       'confirmed'
     )
   LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'status', 'not_cancellable',
      'reason', 'authorised_or_captured'
    );
  END IF;

  UPDATE public.orders
     SET status = 'cancelled'
   WHERE id = p_order_id
     AND status IN ('pending', 'failed')
     AND payment_status IN ('pending', 'failed');

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 0 THEN
    RETURN jsonb_build_object('status', 'no_change', 'reason', 'state_changed');
  END IF;

  -- Restore inventory in the SAME transaction as the cancellation.
  -- restore_order_stock('cancelled') requires the order to be 'cancelled'
  -- (set by the guarded UPDATE above) and is ledger-guarded/idempotent per item, so it cannot
  -- double-restore. If it raises, the exception propagates and the entire
  -- transaction — including the status UPDATE above — rolls back.
  v_restore := public.restore_order_stock(p_order_id, 'cancelled');

  -- Partial stock restoration is NOT a successful cancellation. Report it as
  -- reconciliation_required so the caller knows stock still needs attention.
  -- Fully restored orders return 'cancelled'; anything else (partially_restored
  -- / no_items) returns reconciliation_required with the restoration detail.
  IF COALESCE(v_restore ->> 'status', '') <> 'fully_restored' THEN
    INSERT INTO public.order_payment_events(order_id, event, actor, detail)
    VALUES (
      p_order_id,
      'cancelled_partial_restoration',
      'service_role',
      jsonb_build_object(
        'order_status', 'cancelled',
        'restoration_status', v_restore ->> 'status',
        'restored_items', COALESCE((v_restore ->> 'restored_items')::int, 0),
        'discrepancy_items', COALESCE((v_restore ->> 'discrepancy_items')::int, 0),
        'already_restored', COALESCE((v_restore ->> 'already_restored')::boolean, false),
        'reconciliation_required', true
      )
    );
    RETURN jsonb_build_object(
      'status', 'reconciliation_required',
      'reason', 'partial_stock_restoration',
      'restoration', v_restore
    );
  END IF;

  -- Cancellation audit event, written only after full restoration succeeded.
  -- There is no pre-existing cancellation event in order_payment_events, so
  -- this follows the existing lowercase snake_case convention and records the
  -- restoration outcome in `detail` (no CHECK constraint restricts `event`).
  INSERT INTO public.order_payment_events(order_id, event, actor, detail)
  VALUES (
    p_order_id,
    'cancelled_by_user',
    'service_role',
    jsonb_build_object(
      'order_status', 'cancelled',
      'restoration_status', v_restore ->> 'status',
      'restored_items', COALESCE((v_restore ->> 'restored_items')::int, 0),
      'discrepancy_items', COALESCE((v_restore ->> 'discrepancy_items')::int, 0),
      'already_restored', COALESCE((v_restore ->> 'already_restored')::boolean, false)
    )
  );

  RETURN jsonb_build_object('status', 'cancelled', 'restoration', v_restore);
END;
$$;

-- service_role executes it (Security Invoker); no direct client access.
REVOKE EXECUTE ON FUNCTION public.cancel_order(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.cancel_order(uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.cancel_order(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_order(uuid) TO service_role;

-- Privileges required by SECURITY INVOKER execution for cancel_order itself.
GRANT SELECT ON TABLE public.orders TO service_role;
GRANT UPDATE ON TABLE public.orders TO service_role;
GRANT SELECT ON TABLE public.order_payment_events TO service_role;

-- Privileges required by the restore_order_stock(uuid, text) call above
-- (SECURITY INVOKER, runs as service_role). Already granted by
-- 20261113000002_restoration_ledger.sql; repeated here so this migration is
-- self-contained and idempotent.
GRANT USAGE ON SCHEMA public TO service_role;
GRANT SELECT ON TABLE public.order_items TO service_role;
GRANT SELECT, UPDATE ON TABLE public.product_variants TO service_role;
GRANT SELECT ON TABLE public.product_sizes TO service_role;
GRANT SELECT ON TABLE public.product_colors TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.order_stock_restorations TO service_role;
GRANT SELECT, INSERT, DELETE ON TABLE public.order_item_restorations TO service_role;
GRANT SELECT, INSERT, DELETE ON TABLE public.order_restoration_discrepancies TO service_role;
GRANT EXECUTE ON FUNCTION public.restore_order_stock(uuid, text) TO service_role;
