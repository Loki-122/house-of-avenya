// Read-only prod migration-presence probe (anon, GET only).
// 200/206 = table+column exists with anon grant; 401 = exists, no anon grant;
// 400 = column missing (PGRST204) or bad filter; 404 = table absent/not exposed.
import { readFileSync, existsSync } from 'node:fs';
const env = {};
for (const f of ['.env.local', '.env']) {
  if (!existsSync(f)) continue;
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m) env[m[1]] = m[2].trim().replace(/^"|"$/g, '');
  }
}
const url = env.NEXT_PUBLIC_SUPABASE_URL;
const key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const headers = { apikey: key, Authorization: `Bearer ${key}` };

async function probe(table, select = 'id') {
  const res = await fetch(`${url}/rest/v1/${table}?select=${select}&limit=1`, { headers });
  return res.status;
}

const tables = ['categories', 'products', 'product_images', 'product_colors', 'product_sizes', 'product_variants', 'product_details', 'product_care', 'profiles', 'addresses', 'wishlist', 'cart_items', 'coupons', 'orders', 'order_items', 'reviews', 'order_stock_restorations', 'order_item_restorations', 'order_restoration_discrepancies', 'order_payment_events'];
console.log('-- tables --');
for (const t of tables) console.log(`  ${t}: HTTP ${await probe(t)}`);

console.log('-- RPC presence (404 = function absent; 401/400/403 = exists, args/grant differ) --');
for (const fn of ['restore_order_stock', 'confirm_order_payment', 'fail_order_payment', 'create_order_from_cart']) {
  const res = await fetch(`${url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: '{}',
  });
  console.log(`  rpc/${fn}: HTTP ${res.status}`);
}

console.log('-- key columns (400 = column absent) --');
for (const [t, c] of [
  ['products', 'is_active'],
  ['orders', 'order_number'],
  ['orders', 'payment_status'],
  ['orders', 'idempotency_key'],
  ['orders', 'razorpay_order_id'],
  ['order_items', 'variant_id'],
  ['product_variants', 'sku'],
]) {
  console.log(`  ${t}.${c}: HTTP ${await probe(t, c)}`);
}
