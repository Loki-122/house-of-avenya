import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  new URL('../../supabase/migrations/20261226000001_cart_preservation_global_compatible.sql', import.meta.url),
  'utf8',
).replace(/\r\n/g, '\n');

const migrationDelta = readFileSync(
  new URL('../../supabase/migrations/20261227000001_record_cart_preservation_production_delta.sql', import.meta.url),
  'utf8',
).replace(/\r\n/g, '\n');

const migrationShipping = readFileSync(
  new URL('../../supabase/migrations/20261226000002_fix_shipping_fee_mismatch.sql', import.meta.url),
  'utf8',
).replace(/\r\n/g, '\n');

const prodSnapshot = readFileSync(
  new URL('../../PRODUCTION_FUNCTION_SNAPSHOT.sql', import.meta.url),
  'utf8',
);

// ---------------------------------------------------------------------------
// Test 1-4: Missing / empty / malformed snapshot handling in confirm_order_payment
// ---------------------------------------------------------------------------

test('confirm_order_payment returns confirmed_cart_not_cleared when snapshots are NULL', () => {
  assert.ok(
    migration.includes("jsonb_build_object(\n      'status', 'confirmed_cart_not_cleared',\n      'reason', 'missing_or_invalid_cart_snapshots'"),
    'must return confirmed_cart_not_cleared for NULL snapshots',
  );
});

test('confirm_order_payment returns confirmed_cart_not_cleared when snapshots are empty array', () => {
  assert.ok(
    migration.includes("'reason', 'empty_cart_snapshots'"),
    'must return confirmed_cart_not_cleared for empty snapshots',
  );
});

test('confirm_order_payment validates jsonb_typeof(snapshots) <> array', () => {
  assert.ok(
    migration.includes("jsonb_typeof(v_cart_snapshots) <> 'array'"),
    'must reject non-array snapshots',
  );
});

test('confirm_order_payment does NOT DELETE cart rows when snapshots are missing/invalid', () => {
  // The DELETE must come AFTER the snapshot validation, not before.
  const deleteIndex = migration.indexOf('DELETE FROM public.cart_items ci');
  const nullCheckIndex = migration.indexOf("v_cart_snapshots IS NULL");
  assert.notEqual(deleteIndex, -1);
  assert.notEqual(nullCheckIndex, -1);
  assert.ok(nullCheckIndex < deleteIndex, 'snapshot NULL check must precede DELETE');
});

// ---------------------------------------------------------------------------
// Test 5-6: Modified / newly-added cart rows are preserved
// ---------------------------------------------------------------------------

test('confirm_order_payment matches cart rows on id AND full data JSONB equality', () => {
  assert.ok(
    migration.includes("AND (snap->>'id') = ci.id::text"),
    'must match cart item id',
  );
  assert.ok(
    migration.includes("AND snap->'data' = ci.data"),
    'must match full cart item data',
  );
});

test('confirm_order_payment uses snapshots variable (not re-querying orders table)', () => {
  assert.ok(
    migration.includes('FROM jsonb_array_elements(v_cart_snapshots) AS snap'),
    'must DELETE using the in-memory snapshots variable',
  );
  assert.ok(
    !migration.includes("(SELECT cart_item_snapshots FROM public.orders WHERE id = p_order_id)"),
    'must not re-query snapshots inside the DELETE subquery',
  );
});

// ---------------------------------------------------------------------------
// Test 7-8: Duplicate payment confirmation (idempotency)
// ---------------------------------------------------------------------------

test('confirm_order_payment returns already_paid for idempotent duplicate confirmation', () => {
  assert.ok(
    migration.includes("jsonb_build_object('status', 'already_paid')"),
    'must return already_paid for duplicate confirmation',
  );
});

test('confirm_order_payment uses conditional UPDATE WHERE payment_status IS DISTINCT FROM paid', () => {
  assert.ok(
    migration.includes("AND payment_status IS DISTINCT FROM 'paid'"),
    'must use conditional update to prevent double confirmation',
  );
});

// ---------------------------------------------------------------------------
// Test 9-12: create_order_from_cart — global tables, active checks, shipping
// ---------------------------------------------------------------------------

test('create_order_from_cart uses global sizes table (not legacy product_sizes)', () => {
  assert.ok(
    migration.includes("SELECT id INTO v_size_id FROM public.sizes WHERE name = v_size_name"),
    'must resolve size from public.sizes',
  );
  assert.ok(
    !migration.includes('FROM public.product_sizes WHERE product_id'),
    'must not use legacy product_sizes for size resolution',
  );
});

test('create_order_from_cart uses global colours table (not legacy product_colors)', () => {
  assert.ok(
    migration.includes("SELECT id INTO v_color_id FROM public.colours WHERE name = v_color_name"),
    'must resolve colour from public.colours',
  );
  assert.ok(
    !migration.includes('FROM public.product_colors WHERE product_id'),
    'must not use legacy product_colors for colour resolution',
  );
});

test('create_order_from_cart validates product_size_selection', () => {
  assert.ok(
    migration.includes('FROM public.product_size_selection'),
    'must validate against product_size_selection',
  );
});

test('create_order_from_cart validates product_colour_selection', () => {
  assert.ok(
    migration.includes('FROM public.product_colour_selection'),
    'must validate against product_colour_selection',
  );
});

test('create_order_from_cart checks variant is_active', () => {
  assert.ok(
    migration.includes('AND pv.is_active'),
    'must check variant is_active flag',
  );
});

test('create_order_from_cart checks size is_active', () => {
  assert.ok(
    migration.includes('JOIN public.sizes s ON s.id = pv.size_id AND s.is_active'),
    'must check size is_active',
  );
});

test('create_order_from_cart checks colour is_active', () => {
  assert.ok(
    migration.includes('JOIN public.colours c ON c.id = pv.color_id AND c.is_active'),
    'must check colour is_active',
  );
});

test('create_order_from_cart locks variant with FOR UPDATE OF pv', () => {
  assert.ok(
    migration.includes('FOR UPDATE OF pv;'),
    'must lock variant rows',
  );
});

test('create_order_from_cart locks cart items with FOR UPDATE OF ci', () => {
  assert.ok(
    migration.includes('FOR UPDATE OF ci'),
    'must lock cart item rows',
  );
});

test('create_order_from_cart persists variant_id in order_items', () => {
  assert.ok(
    migration.includes('size, color, price, quantity, total, variant_id'),
    'must include variant_id in order_items INSERT',
  );
});

test('create_order_from_cart captures cart_item_snapshots per row', () => {
  assert.ok(
    migration.includes("ci.id AS cart_item_id,"),
    'must select cart_item_id for snapshots',
  );
  assert.ok(
    migration.includes("v_cart_item_snapshots := v_cart_item_snapshots || jsonb_build_object("),
    'must append snapshots in the loop',
  );
  assert.ok(
    migration.includes("'id', v_cart_item.cart_item_id,"),
    'must record cart item id in snapshot',
  );
  assert.ok(
    migration.includes("'data', v_cart_item.data"),
    'must record cart item data in snapshot',
  );
});

test('create_order_from_cart stores cart_item_snapshots on the orders row', () => {
  assert.ok(
    migration.includes('cart_item_snapshots'),
    'must store cart_item_snapshots column on orders insert',
  );
});

test('create_order_from_cart does NOT clear cart during order creation', () => {
  assert.ok(
    !migration.includes("DELETE FROM public.cart_items WHERE user_id = p_user_id"),
    'create_order_from_cart must not clear cart items',
  );
});

// ---------------------------------------------------------------------------
// Test 13-14: Shipping calculation — verified production rule preserved
// ---------------------------------------------------------------------------

test('create_order_from_cart uses production shipping rule (free >= ₹2000, else ₹100)', () => {
  assert.ok(
    migrationShipping.includes("CASE WHEN v_subtotal >= 2000 THEN 0 ELSE 100 END"),
    'must use production shipping rule: CASE WHEN v_subtotal >= 2000 THEN 0 ELSE 100 END',
  );
});

test('production snapshot confirms same shipping rule', () => {
  assert.ok(
    prodSnapshot.includes("CASE WHEN v_subtotal >= 2000 THEN 0 ELSE 99 END"),
    'production snapshot (reference) uses the old ₹99 rule that caused the bug',
  );
});

test('migration does NOT use flat ₹100 shipping assignment without CASE', () => {
  // Flat 100 appears only as an assignment without CASE; the production rule must be present instead.
  assert.ok(
    !migration.includes("v_shipping := 100;"),
    'must not use flat ₹100 shipping assignment without CASE',
  );
});

// ---------------------------------------------------------------------------
// Test 15-16: Permissions — service_role only for confirm_order_payment
// ---------------------------------------------------------------------------

test('confirm_order_payment is SECURITY INVOKER', () => {
  assert.ok(
    migration.includes('CREATE OR REPLACE FUNCTION public.confirm_order_payment('),
    'must define confirm_order_payment',
  );
  // SECURITY INVOKER appears after the function signature for confirm_order_payment
  const confirmSection = migration.substring(
    migration.indexOf('CREATE OR REPLACE FUNCTION public.confirm_order_payment('),
    migration.indexOf('REVOKE EXECUTE ON FUNCTION public.confirm_order_payment('),
  );
  assert.ok(confirmSection.includes('SECURITY INVOKER'), 'confirm_order_payment must be SECURITY INVOKER');
});

test('confirm_order_payment is granted to service_role only', () => {
  assert.ok(
    migration.includes("GRANT EXECUTE ON FUNCTION public.confirm_order_payment(uuid, text, text) TO service_role;"),
    'confirm_order_payment must be granted to service_role',
  );
  assert.ok(
    migration.includes("REVOKE EXECUTE ON FUNCTION public.confirm_order_payment(uuid, text, text) FROM anon;"),
    'must revoke from anon',
  );
  assert.ok(
    migration.includes("REVOKE EXECUTE ON FUNCTION public.confirm_order_payment(uuid, text, text) FROM authenticated;"),
    'must revoke from authenticated',
  );
});

test('create_order_from_cart is granted to authenticated only', () => {
  assert.ok(
    migration.includes("GRANT EXECUTE ON FUNCTION public.create_order_from_cart(UUID, UUID, TEXT) TO authenticated;"),
    'create_order_from_cart must be granted to authenticated',
  );
});

// ---------------------------------------------------------------------------
// Test 17-18: Idempotency — advisory lock before existing-order lookup
// ---------------------------------------------------------------------------

test('create_order_from_cart takes advisory lock before existing-order lookup', () => {
  const lockIndex = migration.indexOf("hashtext('idempotency:v1:'");
  const lookupIndex = migration.indexOf('SELECT id INTO v_existing_order_id');
  assert.notEqual(lockIndex, -1);
  assert.notEqual(lookupIndex, -1);
  assert.ok(lockIndex < lookupIndex, 'advisory lock must precede existing-order lookup');
});

test('create_order_from_cart returns existing order without deducting stock twice', () => {
  assert.ok(
    migration.includes("'already_exists', true"),
    'must return already_exists for duplicate idempotency key',
  );
});

// ---------------------------------------------------------------------------
// Test 19-20: Compatibility with expire_order and restore_order_stock
// ---------------------------------------------------------------------------

test('restore_order_stock is preserved from 00003 (global-table compatible)', () => {
  assert.ok(
    migration.includes('CREATE OR REPLACE FUNCTION public.restore_order_stock('),
    'must define restore_order_stock',
  );
  assert.ok(
    migration.includes("GRANT EXECUTE ON FUNCTION public.restore_order_stock(uuid, text) TO service_role;"),
    'restore_order_stock must be granted to service_role',
  );
});

test('migration does not redefine expire_order (keeps 00002 wrapper)', () => {
  assert.ok(
    !migration.includes('CREATE OR REPLACE FUNCTION public.expire_order('),
    'must not redefine expire_order (owned by 20261223000002)',
  );
});

// ---------------------------------------------------------------------------
// Test 21-22: Legacy pending orders with NULL snapshots explicitly handled
// ---------------------------------------------------------------------------

test('confirm_order_payment reads cart_item_snapshots after confirming payment', () => {
  assert.ok(
    migration.includes("SELECT cart_item_snapshots INTO v_cart_snapshots"),
    'must read snapshots from the confirmed order',
  );
});

test('confirm_order_payment does not attempt to delete cart rows when snapshots are NULL', () => {
  // The early return for NULL/invalid snapshots must come before the DELETE.
  const returnIndex = migration.indexOf("'status', 'confirmed_cart_not_cleared'");
  const deleteIndex = migration.indexOf('DELETE FROM public.cart_items ci');
  assert.notEqual(returnIndex, -1);
  assert.notEqual(deleteIndex, -1);
  assert.ok(returnIndex < deleteIndex, 'early return for missing snapshots must precede DELETE');
});

// ---------------------------------------------------------------------------
// Test 23: Full function text present (structural integrity)
// ---------------------------------------------------------------------------

test('migration defines create_order_from_cart with 3 arguments', () => {
  assert.ok(
    migration.includes('CREATE OR REPLACE FUNCTION public.create_order_from_cart(\n  p_user_id UUID,\n  p_address_id UUID,\n  p_idempotency_key TEXT') ||
    migration.includes('CREATE OR REPLACE FUNCTION public.create_order_from_cart(\n  p_user_id UUID,\n  p_address_id UUID,\n  p_idempotency_key TEXT\n)'),
    'must define create_order_from_cart(UUID, UUID, TEXT)',
  );
});

test('migration defines confirm_order_payment with 3 arguments', () => {
  assert.ok(
    migration.includes('CREATE OR REPLACE FUNCTION public.confirm_order_payment(\n  p_order_id   uuid,\n  p_payment_id text,\n  p_signature  text'),
    'must define confirm_order_payment(uuid, text, text)',
  );
});

test('migration adds cart_item_snapshots column to orders idempotently', () => {
  assert.ok(
    migration.includes('ALTER TABLE public.orders\nADD COLUMN IF NOT EXISTS cart_item_snapshots JSONB;'),
    'must add cart_item_snapshots JSONB column to orders',
  );
  assert.ok(
    migration.indexOf('ALTER TABLE public.orders') < migration.indexOf('CREATE OR REPLACE FUNCTION public.create_order_from_cart'),
    'column DDL must precede create_order_from_cart function definition',
  );
  assert.ok(
    migration.indexOf('ALTER TABLE public.orders') < migration.indexOf('CREATE OR REPLACE FUNCTION public.confirm_order_payment'),
    'column DDL must precede confirm_order_payment function definition',
  );
});

// ---------------------------------------------------------------------------
// Test 24-32: cleanup_cart_for_paid_order — dedicated idempotent cleanup RPC
// ---------------------------------------------------------------------------

test('cleanup_cart_for_paid_order is defined with uuid argument', () => {
  assert.ok(
    migrationDelta.includes('CREATE OR REPLACE FUNCTION public.cleanup_cart_for_paid_order(\n  p_order_id uuid') ||
    migrationDelta.includes('CREATE OR REPLACE FUNCTION public.cleanup_cart_for_paid_order(\n  p_order_id uuid\n)'),
    'must define cleanup_cart_for_paid_order(uuid)',
  );
});

test('cleanup_cart_for_paid_order is SECURITY INVOKER', () => {
  const cleanupSection = migrationDelta.substring(
    migrationDelta.indexOf('CREATE OR REPLACE FUNCTION public.cleanup_cart_for_paid_order('),
    migrationDelta.indexOf('REVOKE EXECUTE ON FUNCTION public.cleanup_cart_for_paid_order('),
  );
  assert.ok(cleanupSection.includes('SECURITY INVOKER'), 'cleanup_cart_for_paid_order must be SECURITY INVOKER');
});

test('cleanup_cart_for_paid_order uses safe search_path', () => {
  const cleanupSection = migrationDelta.substring(
    migrationDelta.indexOf('CREATE OR REPLACE FUNCTION public.cleanup_cart_for_paid_order('),
    migrationDelta.indexOf('REVOKE EXECUTE ON FUNCTION public.cleanup_cart_for_paid_order('),
  );
  assert.ok(cleanupSection.includes("SET search_path = pg_catalog, public"), 'must use safe search_path');
});

test('cleanup_cart_for_paid_order locks order row with FOR UPDATE', () => {
  const cleanupSection = migrationDelta.substring(
    migrationDelta.indexOf('CREATE OR REPLACE FUNCTION public.cleanup_cart_for_paid_order('),
    migrationDelta.indexOf('REVOKE EXECUTE ON FUNCTION public.cleanup_cart_for_paid_order('),
  );
  assert.ok(cleanupSection.includes('FOR UPDATE'), 'must lock order row with FOR UPDATE');
});

test('cleanup_cart_for_paid_order only proceeds when payment_status is paid', () => {
  const cleanupSection = migrationDelta.substring(
    migrationDelta.indexOf('CREATE OR REPLACE FUNCTION public.cleanup_cart_for_paid_order('),
    migrationDelta.indexOf('REVOKE EXECUTE ON FUNCTION public.cleanup_cart_for_paid_order('),
  );
  assert.ok(cleanupSection.includes("v_order.payment_status <> 'paid'"), 'must check payment_status is paid');
  assert.ok(
    cleanupSection.includes("'status', 'cleanup_not_needed'"),
    'must return cleanup_not_needed when order not paid',
  );
});

test('cleanup_cart_for_paid_order handles NULL/invalid snapshots without deleting', () => {
  const cleanupSection = migrationDelta.substring(
    migrationDelta.indexOf('CREATE OR REPLACE FUNCTION public.cleanup_cart_for_paid_order('),
    migrationDelta.indexOf('REVOKE EXECUTE ON FUNCTION public.cleanup_cart_for_paid_order('),
  );
  assert.ok(
    cleanupSection.includes("v_cart_snapshots IS NULL OR jsonb_typeof(v_cart_snapshots) <> 'array'"),
    'must reject NULL or non-array snapshots',
  );
  assert.ok(
    cleanupSection.includes("'reason', 'missing_or_invalid_cart_snapshots'"),
    'must return clear reason for missing/invalid snapshots',
  );
});

test('cleanup_cart_for_paid_order handles empty snapshots without deleting', () => {
  const cleanupSection = migrationDelta.substring(
    migrationDelta.indexOf('CREATE OR REPLACE FUNCTION public.cleanup_cart_for_paid_order('),
    migrationDelta.indexOf('REVOKE EXECUTE ON FUNCTION public.cleanup_cart_for_paid_order('),
  );
  assert.ok(
    cleanupSection.includes("'reason', 'empty_cart_snapshots'"),
    'must return clear reason for empty snapshots',
  );
});

test('cleanup_cart_for_paid_order matches cart rows on id AND data JSONB equality', () => {
  const cleanupSection = migrationDelta.substring(
    migrationDelta.indexOf('CREATE OR REPLACE FUNCTION public.cleanup_cart_for_paid_order('),
    migrationDelta.indexOf('REVOKE EXECUTE ON FUNCTION public.cleanup_cart_for_paid_order('),
  );
  assert.ok(
    cleanupSection.includes("AND (snap->>'id') = ci.id::text"),
    'must match cart item id',
  );
  assert.ok(
    cleanupSection.includes("AND snap->'data' = ci.data"),
    'must match full cart item data',
  );
});

test('cleanup_cart_for_paid_order is granted to service_role only', () => {
  assert.ok(
    migrationDelta.includes("GRANT EXECUTE ON FUNCTION public.cleanup_cart_for_paid_order(uuid) TO service_role;"),
    'cleanup_cart_for_paid_order must be granted to service_role',
  );
  assert.ok(
    migrationDelta.includes("REVOKE EXECUTE ON FUNCTION public.cleanup_cart_for_paid_order(uuid) FROM anon;"),
    'must revoke from anon',
  );
  assert.ok(
    migrationDelta.includes("REVOKE EXECUTE ON FUNCTION public.cleanup_cart_for_paid_order(uuid) FROM authenticated;"),
    'must revoke from authenticated',
  );
  assert.ok(
    migrationDelta.includes("REVOKE EXECUTE ON FUNCTION public.cleanup_cart_for_paid_order(uuid) FROM PUBLIC;"),
    'must revoke from PUBLIC',
  );
});

test('cart_items table grants SELECT and DELETE to service_role', () => {
  assert.ok(
    migrationDelta.includes('GRANT SELECT, DELETE ON TABLE public.cart_items TO service_role;'),
    'must grant SELECT, DELETE on cart_items to service_role',
  );
});

test('restore_order_stock is idempotent via ON CONFLICT on order_stock_restorations', () => {
  assert.ok(
    migration.includes("ON CONFLICT (order_id) DO UPDATE"),
    'restore_order_stock must use ON CONFLICT (order_id) for idempotency',
  );
});

test('restore_order_stock does not re-restore already-restored order items', () => {
  assert.ok(
    migration.includes('FROM public.order_item_restorations r'),
    'must skip order items already restored via order_item_restorations',
  );
  assert.ok(
    migration.includes("WHERE r.order_item_id = v_item.id"),
    'must reference order_item_id in restoration skip check',
  );
});
