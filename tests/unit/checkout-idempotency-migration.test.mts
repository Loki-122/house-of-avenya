import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  new URL('../../supabase/migrations/20261215000001_checkout_idempotency_flat_shipping.sql', import.meta.url),
  'utf8',
);

test('migration keeps flat ₹100 shipping and no free-shipping case', () => {
  assert.ok(migration.includes('v_shipping := 100;'));
  assert.ok(!migration.includes('v_shipping := CASE'));
});

test('migration serializes concurrent retries before the existing-order lookup', () => {
  const lockIndex = migration.indexOf("hashtext('idempotency:v1:'");
  const lookupIndex = migration.indexOf('SELECT id INTO v_existing_order_id');
  assert.notEqual(lockIndex, -1);
  assert.notEqual(lookupIndex, -1);
  assert.ok(lockIndex < lookupIndex);
});

test('migration rejects blank or oversized idempotency keys', () => {
  assert.ok(migration.includes("trim(p_idempotency_key) = ''"));
  assert.ok(migration.includes('char_length(p_idempotency_key) > 200'));
});

test('migration persists idempotency key and variant id on creation', () => {
  assert.ok(migration.includes('shipping_address, idempotency_key'));
  assert.ok(migration.includes('size, color, price, quantity, total, variant_id'));
});

test('migration enforces uniqueness and preserves stock locking', () => {
  assert.ok(migration.includes('CREATE UNIQUE INDEX IF NOT EXISTS orders_user_idempotency_key_unique'));
  assert.ok(migration.includes('FOR UPDATE;'));
  assert.ok(migration.includes('Insufficient stock for %'));
});

test('migration grants the three-argument overload and keeps the two-argument overload', () => {
  assert.ok(
    migration.includes(
      'GRANT EXECUTE ON FUNCTION public.create_order_from_cart(UUID, UUID, TEXT) TO authenticated;',
    ),
  );
  assert.ok(!migration.includes('DROP FUNCTION IF EXISTS public.create_order_from_cart(UUID, UUID);'));
  assert.ok(!migration.includes('DROP FUNCTION IF EXISTS public.create_order_from_cart (UUID, UUID);'));
});
