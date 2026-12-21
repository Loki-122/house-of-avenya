import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const route = readFileSync(
  new URL('../../src/app/api/checkout/orders/route.ts', import.meta.url),
  'utf8',
);

test('checkout route calls create_order_from_cart with the three-argument signature', () => {
  assert.ok(route.includes("supabase.rpc('create_order_from_cart', {"), 'route calls create_order_from_cart via supabase.rpc');
  assert.ok(route.includes('p_idempotency_key: idempotencyKey'), 'route passes the idempotency key (3-arg signature)');
});

test('checkout route does not fall back to the two-argument create_order_from_cart RPC', () => {
  assert.ok(!route.includes('usedTwoArgumentFallback'), 'route must not reference the two-argument fallback flag');
  const rpcCalls = route.match(/supabase\.rpc\('create_order_from_cart', \{/g) ?? [];
  assert.equal(rpcCalls.length, 1, 'route should contain exactly one create_order_from_cart RPC call');
  const rpcCallBlock = route.slice(route.indexOf("supabase.rpc('create_order_from_cart', {"));
  assert.ok(rpcCallBlock.includes('p_idempotency_key'), 'the single RPC call must use the 3-arg signature');
});
