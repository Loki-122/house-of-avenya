// Read-only prod schema probe via PostgREST OpenAPI (anon key, GET only).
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
const res = await fetch(`${url}/rest/v1/`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
console.log(`openapi status=${res.status} content-type=${res.headers.get('content-type')}`);
const spec = await res.json().catch(async () => ({}));
console.log(`spec keys: ${Object.keys(spec).join(',')} | paths: ${Object.keys(spec.paths || {}).slice(0, 8).join(',')}`);
const defs = spec.definitions || {};
for (const t of ['products', 'product_variants', 'product_sizes', 'product_colors', 'product_images', 'product_details', 'product_care', 'order_items', 'orders', 'cart_items', 'wishlist', 'reviews', 'order_item_restorations', 'order_stock_restorations', 'order_restoration_discrepancies', 'order_payment_events']) {
  const d = defs[t];
  if (!d) { console.log(`${t}: NOT EXPOSED (absent or no anon grant)`); continue; }
  const props = Object.keys(d.properties || {});
  const required = d.required || [];
  console.log(`${t}: cols=[${props.join(',')}] required=[${required.join(',')}]`);
}
