-- House of Avenya — Atomic claiming for order email notifications.
-- Created: 2026-12-30
-- Idempotent: safe to re-run.
--
-- Adds lease/expiry columns to support atomic claiming across concurrent
-- workers. A notification can only be claimed by one worker at a time using
-- FOR UPDATE SKIP LOCKED. Expired claims are automatically recoverable.
--
-- Depends on: 20261230000001_order_email_notifications.sql
-- Runs before: vercel cron for /api/payments/razorpay/process-notifications

ALTER TABLE public.order_email_notifications
  ADD COLUMN IF NOT EXISTS claimed_by text,
  ADD COLUMN IF NOT EXISTS claimed_at timestamptz,
  ADD COLUMN IF NOT EXISTS claim_expires_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_order_email_notifications_claim_recovery
  ON public.order_email_notifications (claim_expires_at)
  WHERE claim_expires_at IS NOT NULL;

-- RPC: Atomically claim a batch of due notifications for processing.
-- Uses FOR UPDATE SKIP LOCKED so concurrent workers never claim the same row.
-- Rows with expired claims (claim_expires_at <= now()) are re-claimable.
CREATE OR REPLACE FUNCTION public.claim_email_notification_batch(
  p_worker_id         text,
  p_batch_limit       integer,
  p_claim_ttl_seconds integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_batch jsonb;
BEGIN
  IF p_worker_id IS NULL OR trim(p_worker_id) = '' THEN
    RAISE EXCEPTION 'Worker ID is required';
  END IF;
  IF p_batch_limit IS NULL OR p_batch_limit < 1 OR p_batch_limit > 100 THEN
    RAISE EXCEPTION 'Invalid batch limit';
  END IF;
  IF p_claim_ttl_seconds IS NULL OR p_claim_ttl_seconds < 1 THEN
    RAISE EXCEPTION 'Invalid claim TTL';
  END IF;

  WITH claimable AS (
    SELECT id
    FROM public.order_email_notifications
    WHERE (
      status = 'pending'
      OR (
        status = 'failed'
        AND next_retry_at <= now()
        AND attempt_count < max_attempts
      )
    )
    AND (
      claimed_at IS NULL
      OR claim_expires_at <= now()
    )
    ORDER BY created_at ASC
    LIMIT p_batch_limit
    FOR UPDATE SKIP LOCKED
  ),
  claimed AS (
    UPDATE public.order_email_notifications n
    SET claimed_by = p_worker_id,
        claimed_at = now(),
        claim_expires_at = now() + (p_claim_ttl_seconds || ' seconds')::interval,
        updated_at = now()
    FROM claimable c
    WHERE n.id = c.id
    RETURNING n.id, n.order_id, n.notification_type, n.status, n.attempt_count,
              n.max_attempts, n.last_error, n.next_retry_at, n.payload_json,
              n.created_at, n.updated_at, n.claimed_by, n.claimed_at,
              n.claim_expires_at
  )
  SELECT jsonb_agg(to_jsonb(claimed) ORDER BY (claimed->>'created_at')::timestamptz ASC)
  INTO v_batch
  FROM claimed;

  RETURN COALESCE(v_batch, '[]'::jsonb);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_email_notification_batch(text, integer, integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.claim_email_notification_batch(text, integer, integer) FROM anon;
REVOKE EXECUTE ON FUNCTION public.claim_email_notification_batch(text, integer, integer) FROM service_role;
GRANT EXECUTE ON FUNCTION public.claim_email_notification_batch(text, integer, integer) TO service_role;
