-- House of Avenya — atomic expiry (wrapper)
-- Creates expire_order() which runs restore_order_stock() and the status
-- transition in a single transaction. Because PL/pgSQL executes in one
-- transaction, a concurrent payment confirmation that commits between the
-- two steps causes the conditional UPDATE to affect 0 rows, raising an
-- exception that rolls back the stock restoration and ledger writes.
--
-- Does not replace restore_order_stock; preserves its signature/grants.
-- New function inherits the same SECURITY INVOKER + service_role-only grants.

CREATE OR REPLACE FUNCTION public.expire_order(
  p_order_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_restore jsonb;
  v_updated integer := 0;
BEGIN
  -- Lock the order row for the duration of this transaction.
  PERFORM 1
    FROM public.orders
   WHERE id = p_order_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  -- Restore stock + ledger (same transaction; no intermediate commit).
  v_restore := public.restore_order_stock(p_order_id, 'expired');

  -- If the order was already paid, do not touch status.
  IF (v_restore ->> 'status') = 'already_paid' THEN
    RETURN v_restore;
  END IF;

  -- Atomic status transition: only if still pending/pending.
  UPDATE public.orders
     SET status = 'cancelled',
         updated_at = now()
   WHERE id = p_order_id
     AND status = 'pending'
     AND payment_status = 'pending';

  GET DIAGNOSTICS v_updated = ROW_COUNT;

  IF v_updated = 0 THEN
    -- Concurrent payment confirmation won the race. Roll back everything.
    RAISE EXCEPTION 'order no longer pending; restoration rolled back';
  END IF;

  RETURN v_restore;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.expire_order(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.expire_order(uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.expire_order(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.expire_order(uuid) TO service_role;
