-- House of Avenya — Atomic payment confirmation with restoration race protection
-- Created: 2026-10-24
-- Not yet applied.

CREATE OR REPLACE FUNCTION public.confirm_order_payment(
  p_order_id UUID,
  p_payment_id TEXT,
  p_signature TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_order RECORD;
  v_restored BOOLEAN;
BEGIN
  -- Lock the order row to coordinate with stock restoration.
  SELECT id, payment_status
  INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF v_order.id IS NULL THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  IF v_order.payment_status = 'paid' THEN
    RETURN jsonb_build_object('status', 'already_paid');
  END IF;

  -- If stock was already restored, do not silently confirm the order.
  SELECT EXISTS (
    SELECT 1 FROM public.order_stock_restorations WHERE order_id = p_order_id
  ) INTO v_restored;

  IF v_restored THEN
    RETURN jsonb_build_object('status', 'reconciliation_required');
  END IF;

  UPDATE public.orders
  SET payment_status = 'paid',
      razorpay_payment_id = p_payment_id,
      razorpay_signature = p_signature,
      status = 'confirmed',
      updated_at = now()
  WHERE id = p_order_id;

RETURN jsonb_build_object('status', 'confirmed');
END;
$$;

REVOKE EXECUTE ON FUNCTION public.confirm_order_payment(UUID, TEXT, TEXT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.confirm_order_payment(UUID, TEXT, TEXT) FROM anon;
REVOKE EXECUTE ON FUNCTION public.confirm_order_payment(UUID, TEXT, TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_order_payment(UUID, TEXT, TEXT) TO service_role;
