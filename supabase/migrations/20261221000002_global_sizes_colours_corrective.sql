-- ===========================================================================
-- House of Avenya — Corrective global size & colour migration (SCHEMA)
-- Created: 2026-12-21
--
-- Supersedes the never-applied 20261221000001_global_sizes_colours.sql
-- (renamed to *.SUPERSEDED.sql.bak and intentionally NOT applied).
--
-- Design goals:
--   * Preserve all existing product size/colour rows, variant IDs/SKUs/stock,
--     cart references and historical order data.
--   * Consolidate duplicate size names and colour names into global records,
--     keeping old->new ID maps for audit/rollback.
--   * Backfill product selections BEFORE any dependency is removed.
--   * Do NOT drop old tables/columns in this migration (they remain as a
--     read-only legacy reference). A future migration may retire them.
--   * Enforce RLS: public SELECT only for active catalogue selections; writes
--     restricted to admins via is_admin().
--
-- This file must be reviewed and applied manually. It is not applied by
-- `supabase db push` automatically in this workflow.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 0. Pre-flight: refuse to run if the superseded shape already exists, and
--    refuse to choose a canonical hex when a colour name has conflicting hex
--    values. Conflicts are REPORTED (and the migration aborts) so a human can
--    approve/resolve them instead of the migration silently picking one.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_conflict record;
  v_msg text := '';
BEGIN
  IF to_regclass('public.sizes') IS NOT NULL
     OR to_regclass('public.colours') IS NOT NULL THEN
    RAISE EXCEPTION
      'Global sizes/colours already exist. The superseded migration may have been applied; revert it before re-running.';
  END IF;

  FOR v_conflict IN
    SELECT name,
           COUNT(DISTINCT hex) AS hex_count,
           STRING_AGG(DISTINCT hex, ', ' ORDER BY hex) AS hexes
    FROM public.product_colors
    GROUP BY name
    HAVING COUNT(DISTINCT hex) > 1
  LOOP
    v_msg := v_msg || format(
      'Colour "%s" has conflicting hex values (%s). ',
      v_conflict.name, v_conflict.hexes
    );
  END LOOP;

  IF v_msg <> '' THEN
    RAISE EXCEPTION
      'Cannot consolidate colours safely. Resolve the conflicting hex values below (or explicitly approve a canonical hex per colour) and re-run: %',
      v_msg;
  END IF;
END;
$$;

-- Query to list any conflicts independently (for the approval report):
--   SELECT name, COUNT(DISTINCT hex) AS hex_count,
--          STRING_AGG(DISTINCT hex, ', ' ORDER BY hex) AS hexes
--   FROM public.product_colors
--   GROUP BY name HAVING COUNT(DISTINCT hex) > 1;

-- ---------------------------------------------------------------------------
-- 1. Audit snapshot (proves no variant loss / stock change at the end)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public._global_migration_audit (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  captured_at timestamptz NOT NULL DEFAULT now(),
  variant_count integer NOT NULL,
  variant_stock_sum bigint NOT NULL,
  product_size_rows integer NOT NULL,
  product_color_rows integer NOT NULL
);

INSERT INTO public._global_migration_audit
  (variant_count, variant_stock_sum, product_size_rows, product_color_rows)
SELECT
  (SELECT count(*) FROM public.product_variants),
  (SELECT COALESCE(sum(stock), 0) FROM public.product_variants),
  (SELECT count(*) FROM public.product_sizes),
  (SELECT count(*) FROM public.product_colors);

-- ---------------------------------------------------------------------------
-- 2. Global catalogue tables + ID maps + selection tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sizes (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  display_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sizes_name_key UNIQUE (name)
);

CREATE TABLE IF NOT EXISTS public.colours (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  name text NOT NULL,
  hex text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  display_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT colours_name_key UNIQUE (name)
);

-- Old -> new ID maps (kept for audit and rollback).
CREATE TABLE IF NOT EXISTS public._size_id_map (
  old_id uuid PRIMARY KEY,
  new_id uuid NOT NULL REFERENCES public.sizes(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public._colour_id_map (
  old_id uuid PRIMARY KEY,
  new_id uuid NOT NULL REFERENCES public.colours(id) ON DELETE RESTRICT
);

-- Product-specific selections (single source of truth).
CREATE TABLE IF NOT EXISTS public.product_size_selection (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  size_id uuid NOT NULL REFERENCES public.sizes(id) ON DELETE RESTRICT,
  UNIQUE (product_id, size_id)
);

CREATE TABLE IF NOT EXISTS public.product_colour_selection (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  colour_id uuid NOT NULL REFERENCES public.colours(id) ON DELETE RESTRICT,
  UNIQUE (product_id, colour_id)
);

-- ---------------------------------------------------------------------------
-- 3. Consolidate duplicate names into global records.
--    Sizes: one row per distinct name (options with no variants are included
--    because they come from product_sizes, not only from variants).
--    Colours: one row per distinct name. The pre-flight guarantee above means
--    MIN(hex) is the single, non-conflicting hex for each name.
-- ---------------------------------------------------------------------------
INSERT INTO public.sizes (name, display_order)
SELECT p.name, MIN(p.display_order)
FROM public.product_sizes p
GROUP BY p.name;

INSERT INTO public.colours (name, hex, display_order)
SELECT p.name, MIN(p.hex), MIN(p.display_order)
FROM public.product_colors p
GROUP BY p.name;

-- ---------------------------------------------------------------------------
-- 4. Build old->new ID maps
-- ---------------------------------------------------------------------------
INSERT INTO public._size_id_map (old_id, new_id)
SELECT ps.id, s.id
FROM public.product_sizes ps
JOIN public.sizes s ON s.name = ps.name;

INSERT INTO public._colour_id_map (old_id, new_id)
SELECT pc.id, c.id
FROM public.product_colors pc
JOIN public.colours c ON c.name = pc.name;

-- ---------------------------------------------------------------------------
-- 5. Create and backfill product selections from OLD relationships first,
--    then from existing variants (covers any gap). This happens BEFORE any
--    old dependency is touched/removed.
-- ---------------------------------------------------------------------------
INSERT INTO public.product_size_selection (product_id, size_id)
SELECT DISTINCT ps.product_id, m.new_id
FROM public.product_sizes ps
JOIN public._size_id_map m ON m.old_id = ps.id
ON CONFLICT DO NOTHING;

INSERT INTO public.product_colour_selection (product_id, colour_id)
SELECT DISTINCT pc.product_id, m.new_id
FROM public.product_colors pc
JOIN public._colour_id_map m ON m.old_id = pc.id
ON CONFLICT DO NOTHING;

-- Ensure every existing variant combination is also selected.
INSERT INTO public.product_size_selection (product_id, size_id)
SELECT DISTINCT pv.product_id, m.new_id
FROM public.product_variants pv
JOIN public._size_id_map m ON m.old_id = pv.size_id
WHERE pv.size_id IS NOT NULL
ON CONFLICT DO NOTHING;

INSERT INTO public.product_colour_selection (product_id, colour_id)
SELECT DISTINCT pv.product_id, m.new_id
FROM public.product_variants pv
JOIN public._colour_id_map m ON m.old_id = pv.color_id
WHERE pv.color_id IS NOT NULL
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------
-- 6. Repoint existing variants to global IDs.
--    UPDATE only: no variant is inserted, deleted or recreated, so IDs, SKUs
--    and stock are preserved.
--
--    The existing FKs still target the legacy per-product tables, so they must
--    be dropped before repointing (the new global IDs do not exist there) and
--    re-added against the global catalogue with ON DELETE RESTRICT. RESTRICT
--    means a size/colour still used by a variant cannot be deleted out from
--    under it; the admin must remove it from those products first.
ALTER TABLE public.product_variants
  DROP CONSTRAINT IF EXISTS product_variants_size_id_fkey;
ALTER TABLE public.product_variants
  DROP CONSTRAINT IF EXISTS product_variants_color_id_fkey;

UPDATE public.product_variants pv
SET size_id = m.new_id
FROM public._size_id_map m
WHERE pv.size_id = m.old_id;

UPDATE public.product_variants pv
SET color_id = m.new_id
FROM public._colour_id_map m
WHERE pv.color_id = m.old_id;

ALTER TABLE public.product_variants
  ADD CONSTRAINT product_variants_size_id_fkey
  FOREIGN KEY (size_id) REFERENCES public.sizes(id) ON DELETE RESTRICT;

ALTER TABLE public.product_variants
  ADD CONSTRAINT product_variants_color_id_fkey
  FOREIGN KEY (color_id) REFERENCES public.colours(id) ON DELETE RESTRICT;

-- Add the active flag the storefront/admin read (existing rows default TRUE).
ALTER TABLE public.product_variants
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

-- ---------------------------------------------------------------------------
-- 7. RLS + grants
-- ---------------------------------------------------------------------------
ALTER TABLE public.sizes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.colours ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_size_selection ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_colour_selection ENABLE ROW LEVEL SECURITY;

-- Sizes: public read active only; admins full management.
DROP POLICY IF EXISTS "Public read active sizes" ON public.sizes;
CREATE POLICY "Public read active sizes" ON public.sizes
  FOR SELECT USING (is_active = true);

DROP POLICY IF EXISTS "Admins can manage sizes" ON public.sizes;
CREATE POLICY "Admins can manage sizes" ON public.sizes
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Colours: public read active only; admins full management.
DROP POLICY IF EXISTS "Public read active colours" ON public.colours;
CREATE POLICY "Public read active colours" ON public.colours
  FOR SELECT USING (is_active = true);

DROP POLICY IF EXISTS "Admins can manage colours" ON public.colours;
CREATE POLICY "Admins can manage colours" ON public.colours
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Size selections: public read only for ACTIVE product + ACTIVE size;
-- admins full management. Non-admin authenticated users get no write policy,
-- so RLS denies their writes even though table grants exist.
DROP POLICY IF EXISTS "Public read active size selections" ON public.product_size_selection;
CREATE POLICY "Public read active size selections" ON public.product_size_selection
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_id AND p.is_active)
    AND EXISTS (SELECT 1 FROM public.sizes s WHERE s.id = size_id AND s.is_active)
  );

DROP POLICY IF EXISTS "Admins can manage product_size_selection" ON public.product_size_selection;
CREATE POLICY "Admins can manage product_size_selection" ON public.product_size_selection
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Colour selections: public read only for ACTIVE product + ACTIVE colour.
DROP POLICY IF EXISTS "Public read active colour selections" ON public.product_colour_selection;
CREATE POLICY "Public read active colour selections" ON public.product_colour_selection
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_id AND p.is_active)
    AND EXISTS (SELECT 1 FROM public.colours c WHERE c.id = colour_id AND c.is_active)
  );

DROP POLICY IF EXISTS "Admins can manage product_colour_selection" ON public.product_colour_selection;
CREATE POLICY "Admins can manage product_colour_selection" ON public.product_colour_selection
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Grants: storefront (anon) reads active catalogue; admins (authenticated)
-- read/write selections and catalogue (RLS limits writes to admins).
GRANT SELECT ON public.sizes, public.colours TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sizes, public.colours TO authenticated;

GRANT SELECT ON public.product_size_selection, public.product_colour_selection TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.product_size_selection, public.product_colour_selection TO authenticated;

-- service_role runs restore_order_stock as SECURITY INVOKER (20261221000003) and
-- must be able to resolve legacy order items that have no variant_id by reading
-- the global catalogues and selections. Table privileges are explicit by
-- policy; RLS is bypassed for service_role.
GRANT SELECT ON public.sizes, public.colours, public.product_size_selection, public.product_colour_selection TO service_role;

-- Remove the old permissive public-read policies that exposed inactive
-- catalogue options, and revoke anon access to the legacy per-product tables.
-- (Old tables/columns are retained as a read-only legacy reference.)
DROP POLICY IF EXISTS "Public read product_sizes" ON public.product_sizes;
DROP POLICY IF EXISTS "Public read product_colors" ON public.product_colors;
REVOKE SELECT ON public.product_sizes, public.product_colors FROM anon;

-- ---------------------------------------------------------------------------
-- 8. Verification (raises and rolls back the whole migration if any
--    invariant is violated). Audit row proves variant count/stock unchanged.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  a record;
  v_variant_count integer;
  v_stock_sum bigint;
BEGIN
  SELECT * INTO a
  FROM public._global_migration_audit
  ORDER BY captured_at DESC
  LIMIT 1;

  SELECT count(*) INTO v_variant_count FROM public.product_variants;
  SELECT COALESCE(sum(stock), 0) INTO v_stock_sum FROM public.product_variants;

  IF v_variant_count <> a.variant_count THEN
    RAISE EXCEPTION 'Variant count changed during migration (% -> %)', a.variant_count, v_variant_count;
  END IF;
  IF v_stock_sum <> a.variant_stock_sum THEN
    RAISE EXCEPTION 'Variant stock sum changed during migration (% -> %)', a.variant_stock_sum, v_stock_sum;
  END IF;

  -- Every non-null variant size/colour now points at a global row.
  IF EXISTS (
    SELECT 1 FROM public.product_variants pv
    WHERE pv.size_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.sizes s WHERE s.id = pv.size_id)
  ) THEN
    RAISE EXCEPTION 'Variants reference sizes outside the global catalogue after repoint';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.product_variants pv
    WHERE pv.color_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.colours c WHERE c.id = pv.color_id)
  ) THEN
    RAISE EXCEPTION 'Variants reference colours outside the global catalogue after repoint';
  END IF;

  -- Every variant combination is backed by a product selection.
  IF EXISTS (
    SELECT 1 FROM public.product_variants pv
    WHERE pv.size_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.product_size_selection s
        WHERE s.product_id = pv.product_id AND s.size_id = pv.size_id
      )
  ) THEN
    RAISE EXCEPTION 'A variant size is missing from product_size_selection';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.product_variants pv
    WHERE pv.color_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.product_colour_selection c
        WHERE c.product_id = pv.product_id AND c.colour_id = pv.color_id
      )
  ) THEN
    RAISE EXCEPTION 'A variant colour is missing from product_colour_selection';
  END IF;

  -- Every old per-product size/colour row is represented in the selections.
  IF EXISTS (
    SELECT 1 FROM public.product_sizes ps
    JOIN public._size_id_map m ON m.old_id = ps.id
    WHERE NOT EXISTS (
      SELECT 1 FROM public.product_size_selection s
      WHERE s.product_id = ps.product_id AND s.size_id = m.new_id
    )
  ) THEN
    RAISE EXCEPTION 'An old product size is missing from product_size_selection';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.product_colors pc
    JOIN public._colour_id_map m ON m.old_id = pc.id
    WHERE NOT EXISTS (
      SELECT 1 FROM public.product_colour_selection c
      WHERE c.product_id = pc.product_id AND c.colour_id = m.new_id
    )
  ) THEN
    RAISE EXCEPTION 'An old product colour is missing from product_colour_selection';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 9. Rollback strategy (manual; forward-only migration tooling)
-- ---------------------------------------------------------------------------
-- Preferred: restore the pre-migration backup taken immediately before apply.
-- Logical rollback (only if a full backup is unavailable and no new data was
-- written since apply):
--   1) ALTER TABLE public.product_variants
--        DROP CONSTRAINT product_variants_size_id_fkey;
--      ALTER TABLE public.product_variants
--        DROP CONSTRAINT product_variants_color_id_fkey;
--   2) UPDATE public.product_variants pv
--        SET size_id = m.old_id
--        FROM public._size_id_map m
--       WHERE pv.size_id = m.new_id;
--      (same for colour_id / _colour_id_map)
--   3) ALTER TABLE public.product_variants
--        ADD CONSTRAINT product_variants_size_id_fkey
--        FOREIGN KEY (size_id) REFERENCES public.product_sizes(id) ON DELETE SET NULL;
--      ALTER TABLE public.product_variants
--        ADD CONSTRAINT product_variants_color_id_fkey
--        FOREIGN KEY (color_id) REFERENCES public.product_colors(id) ON DELETE SET NULL;
--   4) DROP TABLE public.product_size_selection, public.product_colour_selection;
--   5) DROP TABLE public.sizes, public.colours;
--   6) DROP TABLE public._size_id_map, public._colour_id_map;
--      DROP TABLE public._global_migration_audit;
--   7) DROP COLUMN public.product_variants.is_active;
-- The legacy product_sizes/product_colors tables and their rows were never
-- modified or dropped, so the original per-product data remains intact.
-- NOTE: step 1 only works if no new variants/variants-with-new-IDs were created
-- after apply. Any post-apply writes require a restore from backup.
--
-- Verification queries (run after apply):
--   SELECT * FROM public._global_migration_audit;
--   SELECT count(*) FROM public.product_variants;              -- == audit.variant_count
--   SELECT count(*) FROM public.product_size_selection;
--   SELECT count(*) FROM public.product_colour_selection;
--   SELECT count(*) FROM public.sizes;  SELECT count(*) FROM public.colours;
--   -- RLS probes:
--   -- as anon: SELECT count(*) FROM product_size_selection; (active only)
--   -- as authenticated non-admin: INSERT/UPDATE/DELETE must be denied.
--   -- as admin: all operations allowed.
