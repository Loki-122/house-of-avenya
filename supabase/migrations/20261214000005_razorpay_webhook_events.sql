-- House of Avenya — Razorpay webhook event idempotency ledger.
-- Created: 2026-12-15
-- Idempotent: safe to re-run.
--
-- Tracks Razorpay webhook event deliveries by their Razorpay event ID so
-- duplicate deliveries cannot apply state changes twice. The webhook route
-- claims each event (INSERT ... ON CONFLICT DO NOTHING) before processing;
-- only the claiming caller applies the state transition. Concurrent or retried
-- deliveries of the same event are skipped with HTTP 200.
--
-- Processing leases:
--   lease_expires_at  — when the current processing lease expires
--   attempt_count     — number of processing attempts made for this event
--   max_attempts      — max attempts before the event is permanently skipped
--
-- A crashed worker leaves an event in 'processing' with an expired lease;
-- the next worker can reclaim it after lease expiry. Events that exhaust
-- max_attempts remain in 'failed' and are not retried automatically.
--
-- This table is write-only for the webhook route (service_role). It is read by
-- the webhook route to detect duplicates. It is not exposed via RLS to anon or
-- authenticated roles.
--
-- Depends on: public.orders (from initial schema).
-- Runs after: 20261113000003_payment_transitions.sql (order_payment_events).

CREATE TABLE IF NOT EXISTS public.razorpay_webhook_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id        text NOT NULL UNIQUE,        -- Razorpay webhook event id (evt_...)
  event_type      text NOT NULL,                -- e.g. payment.captured, payment.failed
  order_id        uuid REFERENCES public.orders(id) ON DELETE CASCADE,
  status          text NOT NULL DEFAULT 'processing'
                    CHECK (status IN ('processing', 'completed', 'failed')),
  lease_expires_at timestamptz,                -- processing lease expiry
  attempt_count   integer NOT NULL DEFAULT 0,   -- number of processing attempts
  max_attempts    integer NOT NULL DEFAULT 3,   -- max attempts before skip
  processed_at    timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_razorpay_webhook_events_event_id
  ON public.razorpay_webhook_events (event_id);

CREATE INDEX IF NOT EXISTS idx_razorpay_webhook_events_order
  ON public.razorpay_webhook_events (order_id, created_at);

CREATE INDEX IF NOT EXISTS idx_razorpay_webhook_events_lease
  ON public.razorpay_webhook_events (status, lease_expires_at);

ALTER TABLE public.razorpay_webhook_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.razorpay_webhook_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.razorpay_webhook_events TO service_role;

-- No RLS policies are needed: service_role bypasses RLS, and no other role
-- has any privileges on this table.
