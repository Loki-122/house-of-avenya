-- Keep a Razorpay create attempt fenced after its initial claim, even after the
-- advisory lease expires. Without a documented Orders API idempotency key, an
-- expired in-flight request must never authorize a second provider create.
-- Apply after 20261214000002_razorpay_order_creation_idempotency.sql.

CREATE OR REPLACE FUNCTION public.claim_razorpay_order_creation(
  p_order_id uuid,
  p_user_id  uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_order          record;
  v_claim          record;
  v_claim_token    uuid := gen_random_uuid();
  v_amount_paise   bigint;
  v_inserted       integer;
  v_retry_seconds  integer;
  v_recovery_needed boolean;
BEGIN
  SELECT id, user_id, subtotal, shipping_cost, discount_amount, total,
         order_number, razorpay_order_id, payment_status
    INTO v_order
    FROM public.orders
   WHERE id = p_order_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;

  IF v_order.user_id IS DISTINCT FROM p_user_id THEN
    RETURN jsonb_build_object('status', 'not_owned');
  END IF;

  IF v_order.payment_status IS DISTINCT FROM 'pending' THEN
    RETURN jsonb_build_object('status', 'not_payable');
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.order_stock_restorations
     WHERE order_id = p_order_id
  ) THEN
    RETURN jsonb_build_object('status', 'stock_restored');
  END IF;

  IF v_order.total IS NULL
     OR v_order.total <= 0
     OR v_order.total::numeric <> trunc(v_order.total::numeric)
     OR v_order.total::numeric > floor(9007199254740991::numeric / 100)
     OR v_order.shipping_cost IS DISTINCT FROM 100
     OR v_order.total::numeric IS DISTINCT FROM (
       v_order.subtotal::numeric
       + v_order.shipping_cost::numeric
       - v_order.discount_amount::numeric
     )
     OR v_order.order_number IS NULL THEN
    RETURN jsonb_build_object('status', 'invalid_amount');
  END IF;

  v_amount_paise := v_order.total::bigint * 100;
  IF v_amount_paise <= 0 OR v_amount_paise > 9007199254740991 THEN
    RETURN jsonb_build_object('status', 'invalid_amount');
  END IF;

  IF v_order.razorpay_order_id IS NOT NULL THEN
    SELECT state, amount_paise, razorpay_order_id, provider_receipt
      INTO v_claim
      FROM public.razorpay_order_creation_claims
     WHERE order_id = p_order_id
       FOR UPDATE;

    IF FOUND THEN
      IF v_claim.state <> 'created'
         OR v_claim.amount_paise IS DISTINCT FROM v_amount_paise
         OR v_claim.razorpay_order_id IS DISTINCT FROM v_order.razorpay_order_id
         OR v_claim.provider_receipt IS NULL THEN
        RETURN jsonb_build_object('status', 'reconciliation_required');
      END IF;

      RETURN jsonb_build_object(
        'status', 'existing',
        'razorpay_order_id', v_order.razorpay_order_id,
        'amount_paise', v_amount_paise,
        'provider_receipt', v_claim.provider_receipt,
        'order_number', v_order.order_number
      );
    END IF;

    RETURN jsonb_build_object(
      'status', 'existing',
      'razorpay_order_id', v_order.razorpay_order_id,
      'amount_paise', v_amount_paise,
      'provider_receipt', v_order.order_number,
      'order_number', v_order.order_number
    );
  END IF;

  INSERT INTO public.razorpay_order_creation_claims (
    order_id, receipt, amount_paise, state, claim_token, lease_expires_at
  ) VALUES (
    p_order_id,
    p_order_id::text,
    v_amount_paise,
    'creating',
    v_claim_token,
    now() + interval '2 minutes'
  )
  ON CONFLICT (order_id) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  IF v_inserted = 1 THEN
    RETURN jsonb_build_object(
      'status', 'claimed',
      'claim_token', v_claim_token,
      'amount_paise', v_amount_paise,
      'receipt', p_order_id::text,
      'legacy_receipt', v_order.order_number,
      'order_number', v_order.order_number
    );
  END IF;

  SELECT receipt, amount_paise, state, claim_token, lease_expires_at,
         razorpay_order_id, provider_receipt
    INTO v_claim
    FROM public.razorpay_order_creation_claims
   WHERE order_id = p_order_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'reconciliation_required');
  END IF;

  IF v_claim.receipt IS DISTINCT FROM p_order_id::text
     OR v_claim.amount_paise IS DISTINCT FROM v_amount_paise THEN
    UPDATE public.razorpay_order_creation_claims
       SET state = 'reconciliation_required',
           claim_token = NULL,
           lease_expires_at = NULL,
           updated_at = now()
     WHERE order_id = p_order_id
       AND state <> 'created';
    RETURN jsonb_build_object('status', 'reconciliation_required');
  END IF;

  IF v_claim.state = 'reconciliation_required' THEN
    RETURN jsonb_build_object('status', 'reconciliation_required');
  END IF;

  IF v_claim.state = 'created' THEN
    IF v_order.razorpay_order_id IS NOT NULL
       AND v_order.razorpay_order_id IS DISTINCT FROM v_claim.razorpay_order_id THEN
      RETURN jsonb_build_object('status', 'reconciliation_required');
    END IF;

    IF v_order.razorpay_order_id IS NULL THEN
      UPDATE public.orders
         SET razorpay_order_id = v_claim.razorpay_order_id,
             updated_at = now()
       WHERE id = p_order_id;
    END IF;

    RETURN jsonb_build_object(
      'status', 'existing',
      'razorpay_order_id', v_claim.razorpay_order_id,
      'amount_paise', v_amount_paise,
      'provider_receipt', v_claim.provider_receipt,
      'order_number', v_order.order_number
    );
  END IF;

  IF v_claim.state <> 'creating' OR v_claim.claim_token IS NULL THEN
    RETURN jsonb_build_object('status', 'reconciliation_required');
  END IF;

  v_recovery_needed := v_claim.lease_expires_at <= now();
  v_retry_seconds := CASE
    WHEN v_recovery_needed THEN 30
    ELSE GREATEST(
      1,
      CEIL(EXTRACT(EPOCH FROM (v_claim.lease_expires_at - now())))::integer
    )
  END;

  -- The token is deliberately never reassigned. After the lease expires, a
  -- retry may look up and adopt the provider order, but it may not create one.
  RETURN jsonb_build_object(
    'status', 'in_progress',
    'retry_after_seconds', v_retry_seconds,
    'recovery_required', v_recovery_needed,
    'claim_token', v_claim.claim_token,
    'amount_paise', v_claim.amount_paise,
    'receipt', v_claim.receipt,
    'order_number', v_order.order_number
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_razorpay_order_creation(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_razorpay_order_creation(uuid, uuid)
  TO service_role;
