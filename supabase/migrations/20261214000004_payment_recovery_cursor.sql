-- Durable round-robin cursor for expired payment recovery. The cursor row lock
-- gives concurrent cron invocations distinct, deterministic pages. Orders with
-- a completed restoration are excluded; incomplete restorations remain retryable.
-- Apply after 20261113000002_restoration_ledger.sql.

CREATE TABLE IF NOT EXISTS public.payment_recovery_cursor (
  id               smallint PRIMARY KEY CHECK (id = 1),
  last_created_at  timestamptz,
  last_order_id    uuid,
  cycle_through_created_at timestamptz,
  cycle_through_order_id uuid,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payment_recovery_cursor_pair_check CHECK (
    (last_created_at IS NULL) = (last_order_id IS NULL)
    AND
    (cycle_through_created_at IS NULL) = (cycle_through_order_id IS NULL)
  )
);

INSERT INTO public.payment_recovery_cursor (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.payment_recovery_cursor ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_recovery_cursor FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.payment_recovery_cursor TO service_role;

CREATE OR REPLACE FUNCTION public.claim_payment_recovery_batch(
  p_cutoff      timestamptz,
  p_batch_limit integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_cursor       record;
  v_batch        jsonb;
  v_last         jsonb;
  v_last_created timestamptz;
  v_last_order   uuid;
  v_cycle_created timestamptz;
  v_cycle_order   uuid;
BEGIN
  IF p_cutoff IS NULL OR p_batch_limit IS NULL
     OR p_batch_limit < 1 OR p_batch_limit > 100 THEN
    RAISE EXCEPTION 'Invalid payment recovery batch parameters';
  END IF;

  SELECT last_created_at, last_order_id,
         cycle_through_created_at, cycle_through_order_id
    INTO v_cursor
    FROM public.payment_recovery_cursor
   WHERE id = 1
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment recovery cursor is not initialized';
  END IF;

  v_cycle_created := v_cursor.cycle_through_created_at;
  v_cycle_order := v_cursor.cycle_through_order_id;

  IF v_cycle_created IS NULL THEN
    SELECT o.created_at, o.id
      INTO v_cycle_created, v_cycle_order
      FROM public.orders o
     WHERE o.payment_status = 'pending'
       AND o.created_at < p_cutoff
       AND NOT EXISTS (
         SELECT 1
           FROM public.order_stock_restorations r
          WHERE r.order_id = o.id
            AND r.complete IS TRUE
       )
     ORDER BY o.created_at DESC, o.id DESC
     LIMIT 1;

    IF NOT FOUND THEN
       UPDATE public.payment_recovery_cursor
          SET last_created_at = NULL,
              last_order_id = NULL,
              cycle_through_created_at = NULL,
              cycle_through_order_id = NULL,
              updated_at = now()
        WHERE id = 1;
      RETURN '[]'::jsonb;
    END IF;

    UPDATE public.payment_recovery_cursor
       SET last_created_at = NULL,
           last_order_id = NULL,
           cycle_through_created_at = v_cycle_created,
           cycle_through_order_id = v_cycle_order,
           updated_at = now()
     WHERE id = 1;
    v_cursor.last_created_at := NULL;
    v_cursor.last_order_id := NULL;
  END IF;

  SELECT COALESCE(
           jsonb_agg(to_jsonb(batch) ORDER BY batch.created_at, batch.id),
           '[]'::jsonb
         )
    INTO v_batch
    FROM (
      SELECT o.id, o.razorpay_order_id, o.payment_status, o.status,
             o.total, o.created_at
        FROM public.orders o
       WHERE o.payment_status = 'pending'
         AND o.created_at < p_cutoff
         AND (o.created_at, o.id) <= (v_cycle_created, v_cycle_order)
         AND (
           v_cursor.last_created_at IS NULL
           OR (o.created_at, o.id) > (v_cursor.last_created_at, v_cursor.last_order_id)
         )
         AND NOT EXISTS (
           SELECT 1
             FROM public.order_stock_restorations r
            WHERE r.order_id = o.id
              AND r.complete IS TRUE
         )
       ORDER BY o.created_at, o.id
       LIMIT p_batch_limit
    ) AS batch;

  IF jsonb_array_length(v_batch) = 0 THEN
    v_cursor.last_created_at := NULL;
    v_cursor.last_order_id := NULL;

    SELECT o.created_at, o.id
      INTO v_cycle_created, v_cycle_order
      FROM public.orders o
     WHERE o.payment_status = 'pending'
       AND o.created_at < p_cutoff
       AND NOT EXISTS (
         SELECT 1
           FROM public.order_stock_restorations r
          WHERE r.order_id = o.id
            AND r.complete IS TRUE
       )
     ORDER BY o.created_at DESC, o.id DESC
     LIMIT 1;

    IF NOT FOUND THEN
      UPDATE public.payment_recovery_cursor
         SET last_created_at = NULL,
             last_order_id = NULL,
             cycle_through_created_at = NULL,
             cycle_through_order_id = NULL,
             updated_at = now()
       WHERE id = 1;
      RETURN '[]'::jsonb;
    END IF;

    SELECT COALESCE(
             jsonb_agg(to_jsonb(batch) ORDER BY batch.created_at, batch.id),
             '[]'::jsonb
           )
      INTO v_batch
      FROM (
        SELECT o.id, o.razorpay_order_id, o.payment_status, o.status,
                 o.total, o.created_at
          FROM public.orders o
         WHERE o.payment_status = 'pending'
           AND o.created_at < p_cutoff
           AND (o.created_at, o.id) <= (v_cycle_created, v_cycle_order)
           AND NOT EXISTS (
             SELECT 1
                 FROM public.order_stock_restorations r
                WHERE r.order_id = o.id
                  AND r.complete IS TRUE
           )
         ORDER BY o.created_at, o.id
         LIMIT p_batch_limit
      ) AS batch;
  END IF;

  IF jsonb_array_length(v_batch) = 0 THEN
    UPDATE public.payment_recovery_cursor
       SET last_created_at = NULL,
           last_order_id = NULL,
           cycle_through_created_at = NULL,
           cycle_through_order_id = NULL,
           updated_at = now()
     WHERE id = 1;
    RETURN v_batch;
  END IF;

  v_last := v_batch -> (jsonb_array_length(v_batch) - 1);
  v_last_created := (v_last ->> 'created_at')::timestamptz;
  v_last_order := (v_last ->> 'id')::uuid;

  UPDATE public.payment_recovery_cursor
     SET last_created_at = v_last_created,
         last_order_id = v_last_order,
         cycle_through_created_at = v_cycle_created,
         cycle_through_order_id = v_cycle_order,
         updated_at = now()
   WHERE id = 1;

  RETURN v_batch;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_payment_recovery_batch(timestamptz, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_payment_recovery_batch(timestamptz, integer)
  TO service_role;
