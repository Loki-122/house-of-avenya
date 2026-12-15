-- Cross-instance idempotency for Razorpay order creation.
-- Apply after 20261214000001_flat_shipping_fee_per_order.sql and before
-- deploying code that calls the claim/finalize RPCs.
-- This does not initiate provider requests or modify existing payment records.
-- New provider receipts use the immutable website order UUID. The claim RPC
-- also exposes the older order_number as a lookup-only recovery receipt.

CREATE TABLE IF NOT EXISTS public.razorpay_order_creation_claims (
  order_id          uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  receipt           text NOT NULL UNIQUE,
  provider_receipt  text UNIQUE,
  amount_paise      bigint NOT NULL CHECK (amount_paise > 0),
  state             text NOT NULL CHECK (
                      state IN ('creating', 'created', 'reconciliation_required')
                    ),
  claim_token       uuid,
  lease_expires_at  timestamptz,
  razorpay_order_id text UNIQUE,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT razorpay_order_creation_claim_state_check CHECK (
    (state = 'creating'
      AND claim_token IS NOT NULL
      AND lease_expires_at IS NOT NULL
      AND provider_receipt IS NULL
      AND razorpay_order_id IS NULL)
    OR
    (state = 'created'
      AND claim_token IS NULL
      AND lease_expires_at IS NULL
      AND provider_receipt IS NOT NULL
      AND razorpay_order_id IS NOT NULL)
    OR
    (state = 'reconciliation_required'
      AND claim_token IS NULL
      AND lease_expires_at IS NULL
      AND provider_receipt IS NULL
      AND razorpay_order_id IS NULL)
  )
);

ALTER TABLE public.razorpay_order_creation_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.razorpay_order_creation_claims FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.razorpay_order_creation_claims TO service_role;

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

  -- Existing gateway IDs without a claim row are legacy orders whose receipt
  -- was order_number; IDs with a claim row use its recorded provider_receipt.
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

  IF v_claim.lease_expires_at > now() THEN
    v_retry_seconds := GREATEST(
      1,
      CEIL(EXTRACT(EPOCH FROM (v_claim.lease_expires_at - now())))::integer
    );
    RETURN jsonb_build_object(
      'status', 'in_progress',
      'retry_after_seconds', v_retry_seconds
    );
  END IF;

  UPDATE public.razorpay_order_creation_claims
     SET claim_token = v_claim_token,
         lease_expires_at = now() + interval '2 minutes',
         updated_at = now()
   WHERE order_id = p_order_id;

  RETURN jsonb_build_object(
    'status', 'claimed',
    'claim_token', v_claim_token,
    'amount_paise', v_amount_paise,
    'receipt', p_order_id::text,
    'legacy_receipt', v_order.order_number,
    'order_number', v_order.order_number
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.finalize_razorpay_order_creation(
  p_order_id          uuid,
  p_claim_token       uuid,
  p_razorpay_order_id text,
  p_provider_receipt  text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_claim record;
  v_order record;
BEGIN
  SELECT id, payment_status, razorpay_order_id
    INTO v_order
    FROM public.orders
   WHERE id = p_order_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'order_not_found');
  END IF;

  SELECT state, claim_token, razorpay_order_id, provider_receipt
    INTO v_claim
    FROM public.razorpay_order_creation_claims
   WHERE order_id = p_order_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'claim_not_found');
  END IF;

  IF v_claim.state = 'created'
     AND v_claim.razorpay_order_id = p_razorpay_order_id
     AND v_claim.provider_receipt = p_provider_receipt THEN
    RETURN jsonb_build_object('status', 'already_created');
  END IF;

  IF v_claim.state <> 'creating'
     OR v_claim.claim_token IS DISTINCT FROM p_claim_token THEN
    RETURN jsonb_build_object('status', 'stale_claim');
  END IF;

  IF v_order.payment_status IS DISTINCT FROM 'pending'
     OR EXISTS (
       SELECT 1
         FROM public.order_stock_restorations
        WHERE order_id = p_order_id
     )
     OR (
       v_order.razorpay_order_id IS NOT NULL
       AND v_order.razorpay_order_id IS DISTINCT FROM p_razorpay_order_id
     ) THEN
    UPDATE public.razorpay_order_creation_claims
       SET state = 'reconciliation_required',
           claim_token = NULL,
           lease_expires_at = NULL,
           updated_at = now()
     WHERE order_id = p_order_id;
    RETURN jsonb_build_object('status', 'reconciliation_required');
  END IF;

  IF p_razorpay_order_id IS NULL
     OR trim(p_razorpay_order_id) = ''
     OR p_provider_receipt IS NULL
     OR length(p_provider_receipt) > 40
     OR p_provider_receipt !~ '^[A-Za-z0-9_-]+$' THEN
    RETURN jsonb_build_object('status', 'invalid_provider_order');
  END IF;

  UPDATE public.orders
     SET razorpay_order_id = p_razorpay_order_id,
         updated_at = now()
   WHERE id = p_order_id;

  UPDATE public.razorpay_order_creation_claims
     SET state = 'created',
         claim_token = NULL,
         lease_expires_at = NULL,
         provider_receipt = p_provider_receipt,
         razorpay_order_id = p_razorpay_order_id,
         updated_at = now()
   WHERE order_id = p_order_id;

  RETURN jsonb_build_object('status', 'created');
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_razorpay_order_creation_reconciliation_required(
  p_order_id    uuid,
  p_claim_token uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_updated integer;
BEGIN
  UPDATE public.razorpay_order_creation_claims
     SET state = 'reconciliation_required',
         claim_token = NULL,
         lease_expires_at = NULL,
         updated_at = now()
   WHERE order_id = p_order_id
     AND state = 'creating'
     AND claim_token = p_claim_token;
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  IF v_updated = 1 THEN
    RETURN jsonb_build_object('status', 'marked');
  END IF;
  RETURN jsonb_build_object('status', 'stale_claim');
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_razorpay_order_creation(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.finalize_razorpay_order_creation(uuid, uuid, text, text)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.mark_razorpay_order_creation_reconciliation_required(uuid, uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.claim_razorpay_order_creation(uuid, uuid)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.finalize_razorpay_order_creation(uuid, uuid, text, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_razorpay_order_creation_reconciliation_required(uuid, uuid)
  TO service_role;
