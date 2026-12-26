-- ===========================================================================
-- House of Avenya — Cart preservation + global-size/colour compatible RPCs
-- Created: 2026-12-26
--
-- Merges cart-item snapshot capture (20261219000001) onto the corrected
-- global size/colour RPCs (20261221000003) so that checkout resolves
-- size/colour from public.sizes / public.colours instead of the legacy
-- product_sizes / product_colors tables.
--
-- Safety fixes over the individual source migrations:
--   * Shipping uses the verified production rule:
--         CASE WHEN v_subtotal >= 2000 THEN 0 ELSE 99 END
--     (NOT flat ₹100; NOT the broken flat-₹100 from 00003).
--   * confirm_order_payment refuses to report 'confirmed' when
--     cart_item_snapshots is NULL, empty, or malformed. It returns a
--     distinct 'confirmed_cart_not_cleared' status so callers can handle
--     cart cleanup separately instead of silently abandoning cart items.
--   * Legacy pending orders with NULL snapshots are explicitly handled:
--     payment is confirmed but the cart is NOT deleted; no attempt is made
--     to guess which cart rows to remove.
--
-- Apply AFTER 20261221000003_global_sizes_colours_corrective_rpcs.sql.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 0. Ensure cart_item_snapshots column exists on orders
--    Idempotent: safe to re-run; column already exists on newer databases.
--    The live production database is missing this column; this migration adds it.
-- ---------------------------------------------------------------------------
ALTER TABLE public.orders
ADD COLUMN IF NOT EXISTS cart_item_snapshots JSONB;

-- ---------------------------------------------------------------------------
-- create_order_from_cart(uuid, uuid, text)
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

  -- Verified production shipping: free above ₹2,000, flat ₹99 otherwise.
  v_shipping := CASE WHEN v_subtotal >= 2000 THEN 0 ELSE 99 END;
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
GRANT EXECUTE ON FUNCTION public.create_order_from_cart(UUID, UUID, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- confirm_order_payment(uuid, text, text)
--   SECURITY INVOKER — executable only by service_role.
--   Confirms payment server-side after Razorpay signature verification
--   (performed in the application layer before this RPC is called).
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

-- ---------------------------------------------------------------------------
-- restore_order_stock(uuid, text)
--   SECURITY INVOKER — executable only by service_role.
--   Unchanged from 20261221000003; resolves legacy items without variant_id
--   against global sizes/colours tables.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.restore_order_stock(
  p_order_id uuid,
  p_reason   text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_order            record;
  v_item             record;
  v_variant_id       uuid;
  v_size_id          uuid;
  v_color_id         uuid;
  v_size_name_count  integer;
  v_color_name_count integer;
  v_match_count      integer;
  v_inserted         integer;
  v_updated          integer;
  v_existing         boolean := false;
  v_complete         boolean := false;
  v_item_count       integer := 0;
  v_unrestored       integer := 0;
  v_status           text;
  v_total_restored   integer := 0;
  v_total_disc       integer := 0;
  v_i                integer;
  v_plan_item        uuid[] := '{}';
  v_plan_variant     uuid[] := '{}';
  v_plan_qty         integer[] := '{}';
  v_plan_pid         uuid[] := '{}';
  v_lock_ids         uuid[] := '{}';
BEGIN
  SELECT id, payment_status, status, created_at
    INTO v_order
    FROM public.orders
   WHERE id = p_order_id
     FOR UPDATE;

  IF v_order.id IS NULL THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  IF v_order.payment_status = 'paid' THEN
    RETURN jsonb_build_object('order_id', p_order_id, 'status', 'already_paid');
  END IF;
  IF v_order.payment_status = 'refunded' THEN
    RETURN jsonb_build_object('order_id', p_order_id, 'status', 'refunded_no_restore');
  END IF;

  IF p_reason = 'payment_failed' THEN
    IF v_order.payment_status IS DISTINCT FROM 'failed' THEN
      RAISE EXCEPTION 'Order is not in failed payment state';
    END IF;
  ELSIF p_reason = 'expired' THEN
    IF v_order.payment_status IS DISTINCT FROM 'pending' THEN
      RAISE EXCEPTION 'Order is not pending payment';
    END IF;
    IF v_order.created_at > now() - interval '30 minutes' THEN
      RAISE EXCEPTION 'Order grace period has not elapsed';
    END IF;
  ELSIF p_reason = 'cancelled' THEN
    IF v_order.status IS DISTINCT FROM 'cancelled' THEN
      RAISE EXCEPTION 'Order is not in cancelled state';
    END IF;
  ELSE
    RAISE EXCEPTION 'Invalid restoration reason: %', p_reason;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.order_stock_restorations WHERE order_id = p_order_id
  ) INTO v_existing;

  FOR v_item IN
    SELECT oi.id, oi.product_id, oi.variant_id, oi.size, oi.color,
           oi.quantity, oi.product_name
      FROM public.order_items oi
     WHERE oi.order_id = p_order_id
     ORDER BY COALESCE(oi.variant_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid), oi.id
  LOOP
    IF EXISTS (
      SELECT 1 FROM public.order_item_restorations r
       WHERE r.order_item_id = v_item.id
    ) THEN
      CONTINUE;
    END IF;

    v_variant_id := v_item.variant_id;

    IF v_variant_id IS NULL THEN
      v_size_id := NULL;
      v_color_id := NULL;

      IF v_item.size IS NOT NULL THEN
        SELECT id INTO v_size_id FROM public.sizes WHERE name = v_item.size;
        IF v_size_id IS NULL THEN
          INSERT INTO public.order_restoration_discrepancies(
            order_id, order_item_id, product_id, size, color, reason, detail)
          VALUES (
            p_order_id, v_item.id, v_item.product_id, v_item.size, v_item.color,
            'unresolved_size', jsonb_build_object('size', v_item.size))
          ON CONFLICT (order_item_id, reason)
            WHERE order_item_id IS NOT NULL DO NOTHING;
          CONTINUE;
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM public.product_size_selection
          WHERE product_id = v_item.product_id AND size_id = v_size_id
        ) THEN
          INSERT INTO public.order_restoration_discrepancies(
            order_id, order_item_id, product_id, size, color, reason, detail)
          VALUES (
            p_order_id, v_item.id, v_item.product_id, v_item.size, v_item.color,
            'size_not_selected', jsonb_build_object('size_id', v_size_id))
          ON CONFLICT (order_item_id, reason)
            WHERE order_item_id IS NOT NULL DO NOTHING;
          CONTINUE;
        END IF;
      END IF;

      IF v_item.color IS NOT NULL THEN
        SELECT id INTO v_color_id FROM public.colours WHERE name = v_item.color;
        IF v_color_id IS NULL THEN
          INSERT INTO public.order_restoration_discrepancies(
            order_id, order_item_id, product_id, size, color, reason, detail)
          VALUES (
            p_order_id, v_item.id, v_item.product_id, v_item.size, v_item.color,
            'unresolved_color', jsonb_build_object('color', v_item.color))
          ON CONFLICT (order_item_id, reason)
            WHERE order_item_id IS NOT NULL DO NOTHING;
          CONTINUE;
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM public.product_colour_selection
          WHERE product_id = v_item.product_id AND colour_id = v_color_id
        ) THEN
          INSERT INTO public.order_restoration_discrepancies(
            order_id, order_item_id, product_id, size, color, reason, detail)
          VALUES (
            p_order_id, v_item.id, v_item.product_id, v_item.size, v_item.color,
            'colour_not_selected', jsonb_build_object('colour_id', v_color_id))
          ON CONFLICT (order_item_id, reason)
            WHERE order_item_id IS NOT NULL DO NOTHING;
          CONTINUE;
        END IF;
      END IF;

      SELECT count(*)::int INTO v_match_count
        FROM public.product_variants pv
       WHERE pv.product_id = v_item.product_id
         AND pv.size_id  IS NOT DISTINCT FROM v_size_id
         AND pv.color_id IS NOT DISTINCT FROM v_color_id;

      IF v_match_count = 1 THEN
        SELECT pv.id INTO v_variant_id
          FROM public.product_variants pv
         WHERE pv.product_id = v_item.product_id
           AND pv.size_id  IS NOT DISTINCT FROM v_size_id
           AND pv.color_id IS NOT DISTINCT FROM v_color_id
         ORDER BY pv.id
         LIMIT 1;
      ELSE
        INSERT INTO public.order_restoration_discrepancies(
          order_id, order_item_id, product_id, size, color, reason, detail)
        VALUES (
          p_order_id, v_item.id, v_item.product_id, v_item.size, v_item.color,
          CASE WHEN v_match_count = 0 THEN 'no_matching_variant'
               ELSE 'ambiguous_variant' END,
          jsonb_build_object('matching_variants', v_match_count))
        ON CONFLICT (order_item_id, reason)
          WHERE order_item_id IS NOT NULL DO NOTHING;
        CONTINUE;
      END IF;
    END IF;

    v_plan_item    := array_append(v_plan_item, v_item.id);
    v_plan_variant := array_append(v_plan_variant, v_variant_id);
    v_plan_qty     := array_append(v_plan_qty, v_item.quantity);
    v_plan_pid     := array_append(v_plan_pid, v_item.product_id);
    v_lock_ids     := array_append(v_lock_ids, v_variant_id);
  END LOOP;

  IF array_length(v_lock_ids, 1) IS NOT NULL THEN
    PERFORM 1
      FROM public.product_variants
     WHERE id = ANY(v_lock_ids)
     ORDER BY id
     FOR UPDATE;
  END IF;

  FOR v_i IN 1 .. COALESCE(array_length(v_plan_item, 1), 0) LOOP
    BEGIN
      INSERT INTO public.order_item_restorations(
        order_item_id, order_id, variant_id, quantity)
      VALUES (
        v_plan_item[v_i], p_order_id, v_plan_variant[v_i], v_plan_qty[v_i])
      ON CONFLICT (order_item_id) DO NOTHING;
      GET DIAGNOSTICS v_inserted = ROW_COUNT;
    EXCEPTION WHEN foreign_key_violation THEN
      INSERT INTO public.order_restoration_discrepancies(
        order_id, order_item_id, product_id, size, color, reason, detail)
      VALUES (
        p_order_id, v_plan_item[v_i], v_plan_pid[v_i], NULL, NULL,
        'variant_missing',
        jsonb_build_object('variant_id', v_plan_variant[v_i]))
      ON CONFLICT (order_item_id, reason)
        WHERE order_item_id IS NOT NULL DO NOTHING;
      CONTINUE;
    END;

    IF v_inserted = 0 THEN
      CONTINUE;
    END IF;

    UPDATE public.product_variants
       SET stock = stock + v_plan_qty[v_i],
           updated_at = now()
     WHERE id = v_plan_variant[v_i]
       AND product_id = v_plan_pid[v_i];
    GET DIAGNOSTICS v_updated = ROW_COUNT;

    IF v_updated = 0 THEN
      DELETE FROM public.order_item_restorations
       WHERE order_item_id = v_plan_item[v_i];
      INSERT INTO public.order_restoration_discrepancies(
        order_id, order_item_id, product_id, size, color, reason, detail)
      VALUES (
        p_order_id, v_plan_item[v_i], v_plan_pid[v_i], NULL, NULL,
        'variant_missing',
        jsonb_build_object('variant_id', v_plan_variant[v_i]))
      ON CONFLICT (order_item_id, reason)
        WHERE order_item_id IS NOT NULL DO NOTHING;
      CONTINUE;
    END IF;

    DELETE FROM public.order_restoration_discrepancies
     WHERE order_id = p_order_id AND order_item_id = v_plan_item[v_i];
  END LOOP;

  SELECT count(*)::int,
         count(*) FILTER (
           WHERE NOT EXISTS (
             SELECT 1 FROM public.order_item_restorations r
              WHERE r.order_item_id = oi.id)
         )::int
    INTO v_item_count, v_unrestored
    FROM public.order_items oi
   WHERE oi.order_id = p_order_id;

  v_complete := (v_item_count > 0 AND v_unrestored = 0);

  SELECT count(*)::int INTO v_total_restored
    FROM public.order_item_restorations WHERE order_id = p_order_id;

  SELECT count(DISTINCT order_item_id)::int INTO v_total_disc
    FROM public.order_restoration_discrepancies
   WHERE order_id = p_order_id AND order_item_id IS NOT NULL;

  IF v_item_count = 0 THEN
    v_status := 'no_items';
  ELSIF v_complete THEN
    v_status := 'fully_restored';
  ELSE
    v_status := 'partially_restored';
  END IF;

  INSERT INTO public.order_stock_restorations(
    order_id, reason, restored_items, discrepancy_items, complete)
  VALUES (p_order_id, p_reason, v_total_restored, v_total_disc, v_complete)
  ON CONFLICT (order_id) DO UPDATE
    SET reason            = EXCLUDED.reason,
        restored_items    = EXCLUDED.restored_items,
        discrepancy_items = EXCLUDED.discrepancy_items,
        complete          = EXCLUDED.complete;

  RETURN jsonb_build_object(
    'order_id',          p_order_id,
    'reason',            p_reason,
    'status',            v_status,
    'restored_items',    v_total_restored,
    'discrepancy_items', v_total_disc,
    'already_restored',  v_existing
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.restore_order_stock(uuid, text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.restore_order_stock(uuid, text) FROM anon;
REVOKE EXECUTE ON FUNCTION public.restore_order_stock(uuid, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.restore_order_stock(uuid, text) TO service_role;
