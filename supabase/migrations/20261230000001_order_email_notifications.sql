-- House of Avenya — Order email notification retry ledger.
-- Created: 2026-12-30
-- Idempotent: safe to re-run.
--
-- Tracks customer and admin order-email delivery independently so that failed
-- notifications can be retried safely and duplicate emails are prevented during
-- retries and duplicate webhook deliveries.
--
-- Status lifecycle:
--   pending  → newly recorded, awaiting first or next delivery attempt
--   sent     → successfully delivered to the email provider
--   failed   → delivery failed; retryable until max_attempts is exhausted
--
-- A unique constraint on (order_id, notification_type) guarantees at most one
-- pending/failed record per order per notification type, preventing duplicate
-- emails when the webhook is delivered more than once or when retries overlap.
--
-- Recovery after server restart:
--   processPendingNotifications() / recoverPendingNotifications() queries for
--   rows where status = 'pending' OR (status = 'failed' AND next_retry_at <= now()
--   AND attempt_count < max_attempts), attempts delivery, and updates status.
--   This can be invoked on startup or on a schedule to recover notifications
--   left pending or failed by a crashed worker.
--
-- Depends on: public.orders (from initial schema).
-- Runs after: 20261227000003_shipping_fee_75_free_threshold.sql.

CREATE TABLE IF NOT EXISTS public.order_email_notifications (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id        uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  notification_type text NOT NULL
                    CHECK (notification_type IN ('customer', 'admin')),
  status          text NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'sent', 'failed')),
  attempt_count   integer NOT NULL DEFAULT 0,
  max_attempts    integer NOT NULL DEFAULT 5,
  last_error      text,                              -- provider error, no secrets
  next_retry_at   timestamptz,                       -- when the next attempt is due
  payload_json    jsonb NOT NULL DEFAULT '{}'::jsonb,-- self-contained payload for retry
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT order_email_notifications_order_type_unique
    UNIQUE (order_id, notification_type)
);

CREATE INDEX IF NOT EXISTS idx_order_email_notifications_order
  ON public.order_email_notifications (order_id);

CREATE INDEX IF NOT EXISTS idx_order_email_notifications_status_retry
  ON public.order_email_notifications (status, next_retry_at);

ALTER TABLE public.order_email_notifications ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.order_email_notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.order_email_notifications TO service_role;

-- No RLS policies are needed: service_role bypasses RLS, and no other role
-- has any privileges on this table.
