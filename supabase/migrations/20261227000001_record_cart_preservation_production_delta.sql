-- ===========================================================================
-- House of Avenya — Record cart-preservation production delta
-- Created: 2026-12-27
--
-- The cart-preservation migration (20261226000001) was applied to production
-- as version 20261226104253 WITHOUT the following additions. Those additions
-- were applied to production out-of-band and are recorded here so the
-- repository matches the production schema:
--
--   1. REVOKE EXECUTE on create_order_from_cart(uuid,uuid,text) from service_role
--      and GRANT SELECT, DELETE on cart_items to service_role (SECURITY INVOKER
--      RPCs run as the caller).
--   2. cleanup_cart_for_paid_order(uuid) RPC — dedicated idempotent cart
--      cleanup for already-paid orders.
--   3. confirm_order_payment now attempts cart cleanup on the already_paid
--      retry path (idempotent, non-fatal).
--
-- Apply AFTER 20261226000001_cart_preservation_global_compatible and
-- 20261226000002_fix_shipping_fee_mismatch. All statements are idempotent
-- (CREATE OR REPLACE / GRANT / REVOKE / DROP IF EXISTS).
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. Table privilege: service_role needs explicit cart_items access for the
--    SECURITY INVOKER RPCs (confirm_order_payment, cleanup_cart_for_paid_order).
-- ---------------------------------------------------------------------------
GRANT SELECT, DELETE ON TABLE public.cart_items TO service_role;

-- create_order_from_cart is SECURITY DEFINER and must not be callable by
-- service_role directly (it is invoked by authenticated users only).
REVOKE EXECUTE ON FUNCTION public.create_order_from_cart(UUID, UUID, TEXT) FROM service_role;

-- ---------------------------------------------------------------------------
-- 2. cleanup_cart_for_paid_order(uuid)
--    Dedicated idempotent cart cleanup for already-paid orders.
--    SECURITY INVOKER — executable only by service_role.
--    Deletes only cart rows whose id + data exactly match the saved snapshots.
--    Never deducts stock, reconfirms payment, or creates payment events.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cleanup_cart_for_paid_order(
  p_order_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_order record;
  v_cart_snapshots jsonb;
  v_snapshot_count integer;
  v_deleted_count integer;
BEGIN
  -- Lock the order row during cleanup
  SELECT id, payment_status
    INTO v_order
    FROM public.orders
   WHERE id = p_order_id
     FOR UPDATE;

  IF v_order.id IS NULL THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  -- Only clean carts for orders whose payment is already paid
  IF v_order.payment_status <> 'paid' THEN
    RETURN jsonb_build_object(
      'status', 'cleanup_not_needed',
      'reason', 'order_not_paid',
      'order_id', p_order_id
    );
  END IF;

  -- Read snapshots from the confirmed order
  SELECT cart_item_snapshots INTO v_cart_snapshots
  FROM public.orders WHERE id = p_order_id;

  -- Missing, invalid, or empty snapshots: leave cart untouched, return clear status
  IF v_cart_snapshots IS NULL OR jsonb_typeof(v_cart_snapshots) <> 'array' THEN
    RETURN jsonb_build_object(
      'status', 'cleanup_not_needed',
      'reason', 'missing_or_invalid_cart_snapshots',
      'order_id', p_order_id
    );
  END IF;

  SELECT jsonb_array_length(v_cart_snapshots) INTO v_snapshot_count;

  IF v_snapshot_count = 0 THEN
    RETURN jsonb_build_object(
      'status', 'cleanup_not_needed',
      'reason', 'empty_cart_snapshots',
      'order_id', p_order_id
    );
  END IF;

  -- Delete only exact snapshot matches (id + full data JSONB equality)
  -- Rows added or modified after checkout are preserved.
  DELETE FROM public.cart_items ci
  WHERE EXISTS (
    SELECT 1
      FROM jsonb_array_elements(v_cart_snapshots) AS snap
     WHERE snap ? 'id'
       AND snap ? 'data'
       AND (snap->>'id') = ci.id::text
       AND snap->'data' = ci.data
  );

  GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

  RETURN jsonb_build_object(
    'status', 'cleanup_completed',
    'deleted_count', v_deleted_count,
    'order_id', p_order_id
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.cleanup_cart_for_paid_order(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.cleanup_cart_for_paid_order(uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.cleanup_cart_for_paid_order(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_cart_for_paid_order(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 3. confirm_order_payment(uuid, text, text)
--    Re-applied with idempotent cart cleanup on the already_paid retry path.
--    SECURITY INVOKER — executable only by service_role.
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
  v_user_id  uuid;
  v_cart_snapshots jsonb;
  v_snapshot_count integer;
BEGIN
  SELECT id, payment_status, status, user_id
    INTO v_order
    FROM public.orders
   WHERE id = p_order_id
     FOR UPDATE;

  IF v_order.id IS NULL THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  IF v_order.payment_status = 'paid' THEN
    -- Attempt cart cleanup on retry: the first confirmation may have left
    -- the cart uncleared (confirmed_cart_not_cleared). Cleanup is idempotent
    -- and safe to repeat. It does not deduct stock, reconfirm payment, or
    -- create duplicate payment events. Cleanup failure is non-fatal.
    BEGIN
      PERFORM public.cleanup_cart_for_paid_order(p_order_id);
    EXCEPTION WHEN OTHERS THEN
      -- Cleanup failure is non-fatal; payment is already confirmed.
    END;

    INSERT INTO public.order_payment_events(order_id, event, razorpay_payment_id, actor)
    VALUES (p_order_id, 'already_paid', p_payment_id, 'service_role');
    RETURN jsonb_build_object('status', 'already_paid');
  END IF;

  IF v_order.payment_status = 'refunded' THEN
    INSERT INTO public.order_payment_events(order_id, event, razorpay_payment_id, actor)
    VALUES (p_order_id, 'refunded_no_change', p_payment_id, 'service_role');
    RETURN jsonb_build_object('status', 'refunded_no_change');
  END IF;

  IF v_order.status IN ('cancelled', 'delivered', 'returned') THEN
    INSERT INTO public.order_payment_events(order_id, event, razorpay_payment_id, actor, detail)
    VALUES (p_order_id, 'terminal_order_no_change', p_payment_id, 'service_role',
            jsonb_build_object('order_status', v_order.status));
    RETURN jsonb_build_object('status', 'reconciliation_required');
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.order_stock_restorations WHERE order_id = p_order_id
  ) INTO v_restored;

  IF v_restored THEN
    INSERT INTO public.order_payment_events(order_id, event, razorpay_payment_id, actor, detail)
    VALUES (p_order_id, 'reconciliation_required', p_payment_id, 'service_role',
            jsonb_build_object('note', 'stock already restored'));
    RETURN jsonb_build_object('status', 'reconciliation_required');
  END IF;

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

  v_user_id := v_order.user_id;

  -- Read cart_item_snapshots from the order we just confirmed.
  SELECT cart_item_snapshots INTO v_cart_snapshots
  FROM public.orders WHERE id = p_order_id;

  -- Legacy pending orders with NULL snapshots: we cannot determine which
  -- cart rows belong to this order. Do NOT guess or delete arbitrary rows.
  -- Empty array or non-array is equally unsafe — no snapshot means no safe
  -- cleanup path. Return a distinct actionable status instead of 'confirmed'.
  IF v_cart_snapshots IS NULL OR jsonb_typeof(v_cart_snapshots) <> 'array' THEN
    INSERT INTO public.order_payment_events(order_id, event, razorpay_payment_id, actor, detail)
    VALUES (p_order_id, 'confirmed_cart_not_cleared', p_payment_id, 'service_role',
            jsonb_build_object('reason', 'missing_or_invalid_cart_snapshots',
                               'cart_item_snapshots', v_cart_snapshots));
    RETURN jsonb_build_object(
      'status', 'confirmed_cart_not_cleared',
      'reason', 'missing_or_invalid_cart_snapshots',
      'order_id', p_order_id
    );
  END IF;

  SELECT jsonb_array_length(v_cart_snapshots) INTO v_snapshot_count;

  IF v_snapshot_count = 0 THEN
    INSERT INTO public.order_payment_events(order_id, event, razorpay_payment_id, actor, detail)
    VALUES (p_order_id, 'confirmed_cart_not_cleared', p_payment_id, 'service_role',
            jsonb_build_object('reason', 'empty_cart_snapshots'));
    RETURN jsonb_build_object(
      'status', 'confirmed_cart_not_cleared',
      'reason', 'empty_cart_snapshots',
      'order_id', p_order_id
    );
  END IF;

  -- Clear only the exact cart rows captured at order creation.
  -- Idempotent: if already_paid, function returns early before reaching here.
  -- Match requires both cart item id AND full data JSONB equality, so rows
  -- added or modified after checkout are preserved.
  DELETE FROM public.cart_items ci
  WHERE EXISTS (
    SELECT 1
      FROM jsonb_array_elements(v_cart_snapshots) AS snap
     WHERE snap ? 'id'
       AND snap ? 'data'
       AND (snap->>'id') = ci.id::text
       AND snap->'data' = ci.data
  );

  INSERT INTO public.order_payment_events(order_id, event, razorpay_payment_id, signature_valid, actor)
  VALUES (p_order_id, 'confirmed', p_payment_id, NULL, 'service_role');

  RETURN jsonb_build_object('status', 'confirmed');
END;
$$;

REVOKE EXECUTE ON FUNCTION public.confirm_order_payment(uuid, text, text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.confirm_order_payment(uuid, text, text) FROM anon;
REVOKE EXECUTE ON FUNCTION public.confirm_order_payment(uuid, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_order_payment(uuid, text, text) TO service_role;
