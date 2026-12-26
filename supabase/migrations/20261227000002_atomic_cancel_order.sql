-- ===========================================================================
-- House of Avenya — Atomic order cancellation RPC
-- Created: 2026-12-26
--
-- Replaces the previous read-then-update cancel flow with a single
-- transaction that locks the order row, checks for authorised/captured/
-- confirmed payment events, and cancels only when safe. This closes the
-- race where a webhook (payment.authorized/captured/order.paid → confirm)
-- could commit between a separate SELECT and UPDATE.
--
-- confirm_order_payment / fail_order_payment also lock the order row FOR
-- UPDATE and treat terminal statuses (cancelled/delivered/returned) as
-- non-confirmable, so a concurrent cancel vs confirm is serialised.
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

  RETURN jsonb_build_object('status', 'cancelled');
END;
$$;

-- service_role executes it (Security Invoker); no direct client access.
REVOKE EXECUTE ON FUNCTION public.cancel_order(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.cancel_order(uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.cancel_order(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_order(uuid) TO service_role;

-- Privileges required by SECURITY INVOKER execution.
GRANT SELECT ON TABLE public.orders TO service_role;
GRANT UPDATE ON TABLE public.orders TO service_role;
GRANT SELECT ON TABLE public.order_payment_events TO service_role;
