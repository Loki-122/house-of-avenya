-- House of Avenya — idempotent stock restoration ledger + restore_order_stock v2
-- Forward migration: restore_order_stock accepts 'cancelled' reason (2026-12-27)
-- Created: 2026-11-13
-- Phase 1A — NEW corrective migration. Does not modify any prior migration.
-- Idempotent: safe to re-run.
--
-- Design goals:
--   * Never restore stock for a captured (paid) or refunded order.
--   * NULL payment_status NEVER qualifies for 'payment_failed' or 'expired'
--     (uses IS DISTINCT FROM: NULL is neither failed nor pending).
--   * Restore each order item AT MOST ONCE (item-level ledger).
--   * Missing / ambiguous / unresolved variants are recorded in a discrepancy
--     table and skipped, without aborting unrelated items.
--   * Partial restoration is NOT silently reported as fully restored: the
--     order-level marker records a `complete` flag and per-order counts.
--   * Empty orders are never reported as successfully restored ('no_items').
--   * Atomic claim-and-update: the item ledger row is INSERTed (claimed) BEFORE
--     the stock increment. If the claim conflicts, stock is NOT touched. If the
--     stock update affects 0 rows, the claim is removed and a discrepancy is
--     recorded, so a false restoration is never committed.
--   * Concurrency: the order row is locked FOR UPDATE; every variant to be
--     changed is pre-locked in ONE ascending-id statement, so concurrent orders
--     acquire shared variant locks in a consistent global order (deadlock-free
--     for the common case). Callers must still retry the idempotent operation on
--     SQLSTATE 40P01 (deadlock) / 40001 (serialization) as a backstop.
--   * SECURITY INVOKER: only service_role may execute it. It reads/writes
--     pre-existing tables as service_role, so the required table privileges are
--     granted EXPLICITLY below (do NOT rely on Supabase default privileges).
--     restore_order_stock does not UPDATE orders, so it does not depend on the
--     protect_payment_fields trigger. confirm_order_payment/fail_order_payment
--     (file 3) DO update orders and MUST stay SECURITY INVOKER so the trigger
--     sees current_user = 'service_role'.
--
-- RETENTION: order_item_restorations / order_restoration_discrepancies cascade
-- with the order (operational records, re-derivable, NOT a permanent audit
-- trail). See file 3 for the financial-audit retention policy.

-- ---------------------------------------------------------------------------
-- 1. Ledgers
-- ---------------------------------------------------------------------------

-- Order-level marker: "this order's restoration was processed".
CREATE TABLE IF NOT EXISTS public.order_stock_restorations (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id          uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  reason            text NOT NULL,
  restored_items    integer NOT NULL DEFAULT 0,
  discrepancy_items integer NOT NULL DEFAULT 0,
  complete          boolean NOT NULL DEFAULT false,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT order_stock_restorations_order_id_key UNIQUE (order_id)
);

-- Defensive: if this table already exists (e.g. from the pending
-- 20261024000002 with a different shape), ensure the columns this function
-- writes are present. No data is dropped.
ALTER TABLE public.order_stock_restorations
  ADD COLUMN IF NOT EXISTS restored_items    integer NOT NULL DEFAULT 0;
ALTER TABLE public.order_stock_restorations
  ADD COLUMN IF NOT EXISTS discrepancy_items integer NOT NULL DEFAULT 0;
ALTER TABLE public.order_stock_restorations
  ADD COLUMN IF NOT EXISTS complete          boolean NOT NULL DEFAULT false;
ALTER TABLE public.order_stock_restorations
  ADD COLUMN IF NOT EXISTS created_at        timestamptz NOT NULL DEFAULT now();

-- Ensure a usable unique index exists for ON CONFLICT (order_id).
-- A usable index must be: unique, valid, EXACTLY one key column equal to
-- order_id, NOT partial (indpred IS NULL) and NOT an expression index
-- (indexprs IS NULL). Partial or composite unique indexes are explicitly
-- rejected as insufficient.
DO $$
DECLARE
  v_has_unique boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1
      FROM pg_index i
      JOIN pg_class t ON t.oid = i.indrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      JOIN pg_attribute a
        ON a.attrelid = t.oid
       AND a.attnum = i.indkey[0]
     WHERE n.nspname = 'public'
       AND t.relname = 'order_stock_restorations'
       AND i.indisunique
       AND i.indisvalid
       AND i.indnatts = 1
       AND i.indexprs IS NULL
       AND i.indpred IS NULL
       AND a.attname = 'order_id'
  ) INTO v_has_unique;

  IF NOT v_has_unique THEN
    ALTER TABLE public.order_stock_restorations
      ADD CONSTRAINT order_stock_restorations_order_id_key UNIQUE (order_id);
  END IF;
END $$;

-- Item-level ledger: the source of truth for "this item was already restored".
CREATE TABLE IF NOT EXISTS public.order_item_restorations (
  order_item_id uuid PRIMARY KEY REFERENCES public.order_items(id) ON DELETE CASCADE,
  order_id      uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  variant_id    uuid REFERENCES public.product_variants(id) ON DELETE SET NULL,
  quantity      integer NOT NULL CHECK (quantity > 0),
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Discrepancy log: items that could not be restored and why.
CREATE TABLE IF NOT EXISTS public.order_restoration_discrepancies (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id      uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  order_item_id uuid REFERENCES public.order_items(id) ON DELETE SET NULL,
  product_id    uuid,
  size          text,
  color         text,
  reason        text NOT NULL,
  detail        jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS order_restoration_discrepancies_item_reason_key
  ON public.order_restoration_discrepancies (order_item_id, reason)
  WHERE order_item_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_order_item_restorations_order
  ON public.order_item_restorations (order_id);
CREATE INDEX IF NOT EXISTS idx_order_restoration_discrepancies_order
  ON public.order_restoration_discrepancies (order_id);

ALTER TABLE public.order_stock_restorations        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_item_restorations         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_restoration_discrepancies ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- Privileges for restore_order_stock (SECURITY INVOKER, executes as service_role)
-- ---------------------------------------------------------------------------
-- Analysis (do NOT rely on Supabase default privileges):
--   SELECT        public.orders                  FOR UPDATE eligibility/lock + status checks
--   SELECT        public.order_items             item enumeration
--   SELECT        public.product_sizes           legacy size name -> id
--   SELECT        public.product_colors          legacy color name -> id
--   SELECT, UPDATE public.product_variants       pre-lock FOR UPDATE + stock increment
--   SELECT, INSERT, UPDATE public.order_stock_restorations         marker + ON CONFLICT DO UPDATE
--   SELECT, INSERT, DELETE public.order_item_restorations          claim, skip check, claim undo
--   SELECT, INSERT, DELETE public.order_restoration_discrepancies  record, count, clear stale
-- UPDATE on public.orders is granted here (this file runs first) because
-- confirm_order_payment/fail_order_payment in file 3 require it, and it also
-- covers any row-lock privilege requirement for restore's SELECT ... FOR UPDATE.
GRANT USAGE ON SCHEMA public TO service_role;

GRANT SELECT, UPDATE ON public.orders            TO service_role;
GRANT SELECT        ON public.order_items        TO service_role;
GRANT SELECT        ON public.product_sizes      TO service_role;
GRANT SELECT        ON public.product_colors     TO service_role;
GRANT SELECT, UPDATE ON public.product_variants  TO service_role;

GRANT SELECT, INSERT, UPDATE ON public.order_stock_restorations        TO service_role;
GRANT SELECT, INSERT, DELETE ON public.order_item_restorations         TO service_role;
GRANT SELECT, INSERT, DELETE ON public.order_restoration_discrepancies TO service_role;

-- ---------------------------------------------------------------------------
-- 2. restore_order_stock(p_order_id, p_reason) — improved, idempotent.
-- Reasons: 'payment_failed' | 'expired' | 'cancelled'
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
  -- Serialize all restoration/confirmation attempts for this order.
  SELECT id, payment_status, status, created_at
    INTO v_order
    FROM public.orders
   WHERE id = p_order_id
     FOR UPDATE;

  IF v_order.id IS NULL THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  -- Paid / refunded are terminal: never restore stock.
  IF v_order.payment_status = 'paid' THEN
    RETURN jsonb_build_object('order_id', p_order_id, 'status', 'already_paid');
  END IF;
  IF v_order.payment_status = 'refunded' THEN
    RETURN jsonb_build_object('order_id', p_order_id, 'status', 'refunded_no_restore');
  END IF;

  -- Reason eligibility (DB now(), single clock). NULL-safe: a NULL
  -- payment_status must never qualify for either reason.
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
    -- Cancellation: the order must already be 'cancelled' (cancel_order sets
    -- status to 'cancelled' before calling restore_order_stock). No
    -- grace-period requirement; restoration is immediate. Paid/refunded orders
    -- are rejected earlier in this function.
    IF v_order.status IS DISTINCT FROM 'cancelled' THEN
      RAISE EXCEPTION 'Order is not cancelled';
    END IF;
  ELSE
    RAISE EXCEPTION 'Invalid restoration reason: %', p_reason;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.order_stock_restorations WHERE order_id = p_order_id
  ) INTO v_existing;

  -- ---------------------------------------------------------------------
  -- PASS 1: resolve each item's variant and build a plan (no locks yet).
  -- Deterministic input order; name fallback only when uniquely resolvable.
  -- ---------------------------------------------------------------------
  FOR v_item IN
    SELECT oi.id, oi.product_id, oi.variant_id, oi.size, oi.color,
           oi.quantity, oi.product_name
      FROM public.order_items oi
     WHERE oi.order_id = p_order_id
     ORDER BY COALESCE(oi.variant_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid), oi.id
  LOOP
    -- Already restored? Skip (idempotent).
    IF EXISTS (
      SELECT 1 FROM public.order_item_restorations r
       WHERE r.order_item_id = v_item.id
    ) THEN
      CONTINUE;
    END IF;

    v_variant_id := v_item.variant_id;

    -- Legacy fallback: resolve by name, only if exactly one match.
    IF v_variant_id IS NULL THEN
      SELECT count(*)::int INTO v_size_name_count
        FROM public.product_sizes ps
       WHERE ps.product_id = v_item.product_id
         AND ps.name = v_item.size;

      SELECT count(*)::int INTO v_color_name_count
        FROM public.product_colors pc
       WHERE pc.product_id = v_item.product_id
         AND pc.name = v_item.color;

      -- Non-null name with 0 matches = unresolved; >1 = ambiguous.
      IF (v_item.size IS NOT NULL AND v_size_name_count <> 1)
         OR (v_item.color IS NOT NULL AND v_color_name_count <> 1) THEN
        INSERT INTO public.order_restoration_discrepancies(
          order_id, order_item_id, product_id, size, color, reason, detail)
        VALUES (
          p_order_id, v_item.id, v_item.product_id, v_item.size, v_item.color,
          CASE
            WHEN v_item.size IS NOT NULL AND v_size_name_count > 1 THEN 'ambiguous_size'
            WHEN v_item.color IS NOT NULL AND v_color_name_count > 1 THEN 'ambiguous_color'
            WHEN v_item.size IS NOT NULL AND v_size_name_count = 0 THEN 'unresolved_size'
            ELSE 'unresolved_color'
          END,
          jsonb_build_object('size_name_count', v_size_name_count,
                             'color_name_count', v_color_name_count))
        ON CONFLICT (order_item_id, reason)
          WHERE order_item_id IS NOT NULL DO NOTHING;
        CONTINUE;
      END IF;

      SELECT ps.id INTO v_size_id
        FROM public.product_sizes ps
       WHERE ps.product_id = v_item.product_id
         AND ps.name = v_item.size
       ORDER BY ps.id
       LIMIT 1;

      SELECT pc.id INTO v_color_id
        FROM public.product_colors pc
       WHERE pc.product_id = v_item.product_id
         AND pc.name = v_item.color
       ORDER BY pc.id
       LIMIT 1;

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

    -- Resolved: add to the plan.
    v_plan_item    := array_append(v_plan_item, v_item.id);
    v_plan_variant := array_append(v_plan_variant, v_variant_id);
    v_plan_qty     := array_append(v_plan_qty, v_item.quantity);
    v_plan_pid     := array_append(v_plan_pid, v_item.product_id);
    v_lock_ids     := array_append(v_lock_ids, v_variant_id);
  END LOOP;

  -- ---------------------------------------------------------------------
  -- Lock every variant to be changed in ONE ascending-id statement. This
  -- gives a consistent global lock order across concurrent orders, so two
  -- orders that share variants cannot deadlock on the variant rows.
  -- ---------------------------------------------------------------------
  IF array_length(v_lock_ids, 1) IS NOT NULL THEN
    PERFORM 1
      FROM public.product_variants
     WHERE id = ANY(v_lock_ids)
     ORDER BY id
     FOR UPDATE;
  END IF;

  -- ---------------------------------------------------------------------
  -- PASS 2: claim (ledger insert) then update stock, atomically.
  -- ---------------------------------------------------------------------
  FOR v_i IN 1 .. COALESCE(array_length(v_plan_item, 1), 0) LOOP
    -- Claim the item. Only one transaction can win; a conflict means the item
    -- was already restored, so we must NOT touch stock again.
    BEGIN
      INSERT INTO public.order_item_restorations(
        order_item_id, order_id, variant_id, quantity)
      VALUES (
        v_plan_item[v_i], p_order_id, v_plan_variant[v_i], v_plan_qty[v_i])
      ON CONFLICT (order_item_id) DO NOTHING;
      GET DIAGNOSTICS v_inserted = ROW_COUNT;
    EXCEPTION WHEN foreign_key_violation THEN
      -- Variant vanished between resolve and claim: record a discrepancy and
      -- skip rather than committing a false restoration.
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
      -- Already restored by another path: do not increment stock again.
      CONTINUE;
    END IF;

    -- We own the claim: increment stock. Variants are pre-locked above.
    UPDATE public.product_variants
       SET stock = stock + v_plan_qty[v_i],
           updated_at = now()
     WHERE id = v_plan_variant[v_i]
       AND product_id = v_plan_pid[v_i];
    GET DIAGNOSTICS v_updated = ROW_COUNT;

    IF v_updated = 0 THEN
      -- Variant disappeared / product mismatch: undo the claim and record a
      -- discrepancy so no ledger entry claims a restoration that did not occur.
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

    -- Clear any stale discrepancy for this item now that it is restored.
    DELETE FROM public.order_restoration_discrepancies
     WHERE order_id = p_order_id AND order_item_id = v_plan_item[v_i];
  END LOOP;

  -- ---------------------------------------------------------------------
  -- Completion: true only if there is at least one item AND every item has an
  -- item-level ledger row. Empty orders are never "fully restored".
  -- ---------------------------------------------------------------------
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

  -- Order-level marker; refresh on retry so counts/complete stay current.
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