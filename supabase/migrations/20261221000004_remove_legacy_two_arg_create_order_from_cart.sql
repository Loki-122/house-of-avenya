-- House of Avenya — Remove legacy two-argument create_order_from_cart overload
-- Created: 2026-12-21
--
-- The checkout route (src/app/api/checkout/orders/route.ts) now calls only the
-- three-argument overload create_order_from_cart(uuid, uuid, text). The legacy
-- two-argument overload create_order_from_cart(uuid, uuid) is obsolete and must
-- be removed.
--
-- This migration revokes EXECUTE on the two-argument overload from PUBLIC, anon,
-- and authenticated, then drops only that overload. The three-argument overload
-- create_order_from_cart(uuid, uuid, text) is left completely untouched.

-- Revoke EXECUTE on the two-argument overload from all applicable roles.
REVOKE EXECUTE ON FUNCTION public.create_order_from_cart(UUID, UUID) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.create_order_from_cart(UUID, UUID) FROM anon;
REVOKE EXECUTE ON FUNCTION public.create_order_from_cart(UUID, UUID) FROM authenticated;

-- Drop only the two-argument overload. This is a standalone overload drop with
-- no cascading behavior: the three-argument overload is a separate function and
-- is not affected.
DROP FUNCTION IF EXISTS public.create_order_from_cart(UUID, UUID);
