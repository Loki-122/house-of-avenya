-- House of Avenya — Idempotent stock restoration for failed/expired unpaid orders
-- Created: 2026-10-24
-- Not yet applied. Review before deployment.

CREATE TABLE IF NOT EXISTS public.order_stock_restorations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  restored_at TIMESTAMPTZ NOT NULL DEFAULT now(),
CONSTRAINT order_stock_restorations_order_id_key UNIQUE (order_id)
);

GRANT SELECT ON TABLE public.order_stock_restorations TO service_role;

CREATE OR REPLACE FUNCTION public.restore_order_stock(
  p_order_id UUID,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_order RECORD;
  v_item RECORD;
  v_size_id UUID;
  v_color_id UUID;
  v_variant_id UUID;
  v_qty INTEGER;
  v_already BOOLEAN;
  v_restored_count INTEGER := 0;
BEGIN
  -- Lock order row to serialize restoration attempts.
  SELECT id, payment_status, status, created_at
  INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF v_order.id IS NULL THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  -- Never restore a paid order.
  IF v_order.payment_status = 'paid' THEN
    RAISE EXCEPTION 'Cannot restore stock for a paid order';
  END IF;

  -- Eligibility by trusted reason.
  IF p_reason = 'payment_failed' THEN
    IF v_order.payment_status <> 'failed' THEN
      RAISE EXCEPTION 'Order is not in failed payment state';
    END IF;
  ELSIF p_reason = 'expired' THEN
    IF v_order.payment_status <> 'pending' THEN
      RAISE EXCEPTION 'Order is not pending payment';
    END IF;
    IF v_order.created_at > now() - interval '30 minutes' THEN
      RAISE EXCEPTION 'Order grace period has not elapsed';
    END IF;
  ELSE
    RAISE EXCEPTION 'Invalid restoration reason';
  END IF;

  -- Duplicate handling.
  SELECT EXISTS (
    SELECT 1 FROM public.order_stock_restorations WHERE order_id = p_order_id
  ) INTO v_already;

  IF v_already THEN
    RETURN jsonb_build_object('order_id', p_order_id, 'already_restored', true);
  END IF;

  -- Resolve and restore each order item.
  FOR v_item IN
    SELECT product_id, size, color, quantity
    FROM public.order_items
    WHERE order_id = p_order_id
  LOOP
    SELECT id INTO v_size_id
    FROM public.product_sizes
    WHERE product_id = v_item.product_id
      AND v_item.size IS NOT NULL
      AND name = v_item.size
    LIMIT 1;

    SELECT id INTO v_color_id
    FROM public.product_colors
    WHERE product_id = v_item.product_id
      AND v_item.color IS NOT NULL
      AND name = v_item.color
    LIMIT 1;

    SELECT id INTO v_variant_id
    FROM public.product_variants
    WHERE product_id = v_item.product_id
      AND size_id IS NOT DISTINCT FROM v_size_id
      AND color_id IS NOT DISTINCT FROM v_color_id
    LIMIT 1
    FOR UPDATE;

    IF v_variant_id IS NULL THEN
      RAISE EXCEPTION 'Variant not found for order item';
    END IF;

    UPDATE public.product_variants
    SET stock = stock + v_item.quantity
    WHERE id = v_variant_id;

    v_restored_count := v_restored_count + 1;
  END LOOP;

  -- Record restoration in same transaction.
  INSERT INTO public.order_stock_restorations (order_id, reason)
  VALUES (p_order_id, p_reason);

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'restored_items', v_restored_count,
    'already_restored', false
  );
END;
$$ LANGUAGE plpgsql;

REVOKE EXECUTE ON FUNCTION public.restore_order_stock(UUID, TEXT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.restore_order_stock(UUID, TEXT) FROM anon;
REVOKE EXECUTE ON FUNCTION public.restore_order_stock(UUID, TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.restore_order_stock(UUID, TEXT) TO service_role;
