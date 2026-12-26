-- ===========================================================================
-- House of Avenya — Fix shipping fee mismatch in create_order_from_cart
-- Created: 2026-12-26
--
-- Corrective migration: production migration 20261226000001_cart_preservation_global_compatible
-- was applied with shipping calculated as ₹99 below ₹2,000. The intended business
-- rule (enforced by the UI and the Razorpay claim RPC) is flat ₹100 below ₹2,000,
-- free at or above ₹2,000.
--
-- This migration replaces ONLY the create_order_from_cart function body, changing
-- the shipping calculation from 99 to 100. Function signature, SECURITY DEFINER,
-- search_path, permissions, and all checkout/cart snapshot logic are preserved.
--
-- Apply AFTER 20261226000001_cart_preservation_global_compatible.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- create_order_from_cart(uuid, uuid, text)
--   Corrected shipping: CASE WHEN v_subtotal >= 2000 THEN 0 ELSE 100 END
--   (was: CASE WHEN v_subtotal >= 2000 THEN 0 ELSE 99 END)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_order_from_cart(
  p_user_id UUID,
  p_address_id UUID,
  p_idempotency_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_result JSONB;
  v_order_id UUID;
  v_order_number TEXT;
  v_subtotal INTEGER := 0;
  v_shipping INTEGER := 0;
  v_total INTEGER := 0;
  v_cart_item RECORD;
  v_profile RECORD;
  v_address RECORD;
  v_seq INTEGER;
  v_today TEXT;
  v_item_stock INTEGER;
  v_variant_id UUID;
  v_variant_ids UUID[];
  v_variant_qtys INTEGER[];
  v_product_ids UUID[];
  v_product_names TEXT[];
  v_product_slugs TEXT[];
  v_category_names TEXT[];
  v_prices INTEGER[];
  v_size_names TEXT[];
  v_color_names TEXT[];
  v_quantities INTEGER[];
  v_idx INTEGER;
  v_item_data JSONB;
  v_size_name TEXT;
  v_color_name TEXT;
  v_size_id UUID;
  v_color_id UUID;
  v_existing_order_id UUID;
  v_existing_payment_status TEXT;
  v_agg_variant_ids UUID[];
  v_agg_qtys INTEGER[];
  v_agg_product_ids UUID[];
  v_agg_product_names TEXT[];
  v_agg_product_slugs TEXT[];
  v_agg_category_names TEXT[];
  v_agg_prices INTEGER[];
  v_agg_size_names TEXT[];
  v_agg_color_names TEXT[];
  v_found BOOLEAN;
  v_agg_idx INTEGER;
  v_cart_item_snapshots JSONB;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: no authenticated user';
  END IF;
  IF p_user_id <> auth.uid() THEN
    RAISE EXCEPTION 'Unauthorized: user ID mismatch';
  END IF;

  IF p_idempotency_key IS NULL OR trim(p_idempotency_key) = '' THEN
    RAISE EXCEPTION 'Idempotency key is required';
  END IF;
  IF char_length(p_idempotency_key) > 200 THEN
    RAISE EXCEPTION 'Invalid idempotency key';
  END IF;
  IF p_user_id IS NULL OR p_address_id IS NULL THEN
    RAISE EXCEPTION 'Invalid address';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtext('idempotency:v1:' || p_user_id::text || ':' || p_idempotency_key),
    hashtext('idempotency:v2:' || p_user_id::text || ':' || p_idempotency_key)
  );

  SELECT id INTO v_existing_order_id
  FROM public.orders
  WHERE user_id = p_user_id
    AND idempotency_key = p_idempotency_key
  LIMIT 1;

  IF v_existing_order_id IS NOT NULL THEN
    SELECT id, order_number, payment_status
    INTO v_order_id, v_order_number, v_existing_payment_status
    FROM public.orders
    WHERE id = v_existing_order_id;

    v_result := jsonb_build_object(
      'order_id', v_order_id,
      'order_number', v_order_number,
      'already_exists', true,
      'payment_status', v_existing_payment_status
    );
    RETURN v_result;
  END IF;

  SELECT id, email, phone INTO v_profile
  FROM public.profiles
  WHERE id = p_user_id;

  IF v_profile.id IS NULL THEN
    RAISE EXCEPTION 'User profile not found';
  END IF;

  SELECT id, name, line1, line2, city, state, postal_code, country, phone
  INTO v_address
  FROM public.addresses
  WHERE id = p_address_id AND user_id = p_user_id;

  IF v_address.id IS NULL THEN
    RAISE EXCEPTION 'Invalid address';
  END IF;

  v_agg_variant_ids := ARRAY[]::UUID[];
  v_agg_qtys := ARRAY[]::INTEGER[];
  v_agg_product_ids := ARRAY[]::UUID[];
  v_agg_product_names := ARRAY[]::TEXT[];
  v_agg_product_slugs := ARRAY[]::TEXT[];
  v_agg_category_names := ARRAY[]::TEXT[];
  v_agg_prices := ARRAY[]::INTEGER[];
  v_agg_size_names := ARRAY[]::TEXT[];
  v_agg_color_names := ARRAY[]::TEXT[];

  -- Capture exact cart row snapshots (id + original data) for safe cleanup.
  v_cart_item_snapshots := '[]'::jsonb;

  FOR v_cart_item IN
    SELECT
      ci.id AS cart_item_id,
      ci.quantity,
      ci.data,
      p.id AS product_id,
      p.name AS product_name,
      p.slug AS product_slug,
      p.price AS product_price,
      c.name AS category_name
    FROM public.cart_items ci
    JOIN public.products p ON p.id = ci.product_id
    JOIN public.categories c ON c.id = p.category_id
    WHERE ci.user_id = p_user_id
    FOR UPDATE OF ci
  LOOP
    IF jsonb_typeof(v_cart_item.data) = 'string' THEN
      v_item_data := (v_cart_item.data #>> '{}')::jsonb;
    ELSE
      v_item_data := v_cart_item.data::jsonb;
    END IF;

    v_size_name := NULLIF(trim(v_item_data->>'size'), '');
    v_color_name := NULLIF(trim(v_item_data->>'color'), '');

    -- Resolve global size/colour by name (unique in the consolidated tables).
    SELECT id INTO v_size_id FROM public.sizes WHERE name = v_size_name;
    SELECT id INTO v_color_id FROM public.colours WHERE name = v_color_name;

    IF v_size_id IS NULL OR v_color_id IS NULL THEN
      RAISE EXCEPTION 'Variant not found for %', v_cart_item.product_name;
    END IF;

    -- The product must actually offer this size/colour (selections are the
    -- single source of truth), and both must be active.
    IF NOT EXISTS (
      SELECT 1 FROM public.product_size_selection
      WHERE product_id = v_cart_item.product_id AND size_id = v_size_id
    ) OR NOT EXISTS (
      SELECT 1 FROM public.product_colour_selection
      WHERE product_id = v_cart_item.product_id AND colour_id = v_color_id
    ) THEN
      RAISE EXCEPTION 'Variant not available for %', v_cart_item.product_name;
    END IF;

    -- Lock and load the active variant; refuses disabled sizes/colours or
    -- inactive variants (purchases of disabled catalogue entries are blocked).
    SELECT pv.id, pv.stock INTO v_variant_id, v_item_stock
    FROM public.product_variants pv
    JOIN public.sizes s ON s.id = pv.size_id AND s.is_active
    JOIN public.colours c ON c.id = pv.color_id AND c.is_active
    WHERE pv.product_id = v_cart_item.product_id
      AND pv.size_id = v_size_id
      AND pv.color_id = v_color_id
      AND pv.is_active
    LIMIT 1
    FOR UPDATE OF pv;

    IF v_variant_id IS NULL THEN
      RAISE EXCEPTION 'Variant not found for %', v_cart_item.product_name;
    END IF;

    IF v_item_stock < v_cart_item.quantity THEN
      RAISE EXCEPTION 'Insufficient stock for %', v_cart_item.product_name;
    END IF;

    v_found := FALSE;
    IF array_length(v_agg_variant_ids, 1) IS NOT NULL THEN
      FOR v_agg_idx IN 1..array_length(v_agg_variant_ids, 1) LOOP
        IF v_agg_variant_ids[v_agg_idx] = v_variant_id THEN
          v_agg_qtys[v_agg_idx] := v_agg_qtys[v_agg_idx] + v_cart_item.quantity;
          IF v_item_stock < v_agg_qtys[v_agg_idx] THEN
            RAISE EXCEPTION 'Insufficient stock for % (aggregate)', v_cart_item.product_name;
          END IF;
          v_found := TRUE;
          EXIT;
        END IF;
      END LOOP;
    END IF;

    IF NOT v_found THEN
      v_agg_variant_ids := array_append(v_agg_variant_ids, v_variant_id);
      v_agg_qtys := array_append(v_agg_qtys, v_cart_item.quantity);
      v_agg_product_ids := array_append(v_agg_product_ids, v_cart_item.product_id);
      v_agg_product_names := array_append(v_agg_product_names, v_cart_item.product_name);
      v_agg_product_slugs := array_append(v_agg_product_slugs, v_cart_item.product_slug);
      v_agg_category_names := array_append(v_agg_category_names, v_cart_item.category_name);
      v_agg_prices := array_append(v_agg_prices, v_cart_item.product_price);
      v_agg_size_names := array_append(v_agg_size_names, v_size_name);
      v_agg_color_names := array_append(v_agg_color_names, v_color_name);
    END IF;

    v_subtotal := v_subtotal + v_cart_item.product_price * v_cart_item.quantity;

    -- Record the exact cart row snapshot for later cleanup.
    v_cart_item_snapshots := v_cart_item_snapshots || jsonb_build_object(
      'id', v_cart_item.cart_item_id,
      'data', v_cart_item.data
    );

  END LOOP;

  v_variant_ids := v_agg_variant_ids;
  v_variant_qtys := v_agg_qtys;
  v_product_ids := v_agg_product_ids;
  v_product_names := v_agg_product_names;
  v_product_slugs := v_agg_product_slugs;
  v_category_names := v_agg_category_names;
  v_prices := v_agg_prices;
  v_size_names := v_agg_size_names;
  v_color_names := v_agg_color_names;

  IF v_subtotal <= 0 THEN
    RAISE EXCEPTION 'Your cart is empty or contains unavailable items';
  END IF;

  -- Verified production shipping: free above ₹2,000, flat ₹100 otherwise.
  v_shipping := CASE WHEN v_subtotal >= 2000 THEN 0 ELSE 100 END;
  v_total := v_subtotal + v_shipping;

  PERFORM pg_advisory_xact_lock(
    hashtext('avenya_order_number:v1'),
    hashtext('avenya_order_number:v2')
  );

  v_today := TO_CHAR(NOW(), 'YYYYMMDD');

  SELECT COALESCE(MAX(
    CAST(RIGHT(order_number, 4) AS INTEGER)
  ), 0) + 1 INTO v_seq
  FROM public.orders
  WHERE order_number LIKE 'AVN-' || v_today || '-%';

  v_order_number := 'AVN-' || v_today || '-' || LPAD(v_seq::TEXT, 4, '0');

  INSERT INTO public.orders (
    user_id, order_number, email, phone, status, payment_status,
    subtotal, shipping_cost, discount_amount, total,
    shipping_address, idempotency_key, cart_item_snapshots
  ) VALUES (
    p_user_id, v_order_number, v_profile.email, v_profile.phone,
    'pending', 'pending',
    v_subtotal, v_shipping, 0, v_total,
    jsonb_build_object(
      'name', v_address.name,
      'line1', v_address.line1,
      'line2', v_address.line2,
      'city', v_address.city,
      'state', v_address.state,
      'postal_code', v_address.postal_code,
      'country', v_address.country,
      'phone', v_address.phone
    ),
    p_idempotency_key,
    v_cart_item_snapshots
  )
  RETURNING id INTO v_order_id;

  IF array_length(v_variant_ids, 1) IS NOT NULL THEN
    FOR v_idx IN 1..array_length(v_variant_ids, 1) LOOP
      INSERT INTO public.order_items (
        order_id, product_id, product_name, product_slug, category,
        size, color, price, quantity, total, variant_id
      ) VALUES (
        v_order_id,
        v_product_ids[v_idx],
        v_product_names[v_idx],
        v_product_slugs[v_idx],
        v_category_names[v_idx],
        v_size_names[v_idx],
        v_color_names[v_idx],
        v_prices[v_idx],
        v_variant_qtys[v_idx],
        v_prices[v_idx] * v_variant_qtys[v_idx],
        v_variant_ids[v_idx]
      );
    END LOOP;
  END IF;

  IF array_length(v_variant_ids, 1) IS NOT NULL THEN
    FOR v_idx IN 1..array_length(v_variant_ids, 1) LOOP
      UPDATE public.product_variants
      SET stock = stock - v_variant_qtys[v_idx]
      WHERE id = v_variant_ids[v_idx];
    END LOOP;
  END IF;

  -- Cart is NOT cleared here. It is cleared only after successful payment
  -- confirmation in confirm_order_payment.
  v_result := jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'already_exists', false,
    'payment_status', 'pending'
  );

  RETURN v_result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_order_from_cart(UUID, UUID, TEXT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.create_order_from_cart(UUID, UUID, TEXT) FROM anon;
REVOKE EXECUTE ON FUNCTION public.create_order_from_cart(UUID, UUID, TEXT) FROM service_role;
GRANT EXECUTE ON FUNCTION public.create_order_from_cart(UUID, UUID, TEXT) TO authenticated;
