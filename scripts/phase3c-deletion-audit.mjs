// Phase 3C deletion audit v2 — READ-ONLY dependency counts for the 9 sample products.
// Uses ANON key only (service_role key in .env.local is rejected by this project: 403).
// Public child tables count accurately; RLS-gated tables (orders/order_items/cart/
// wishlist/reviews) report their HTTP status — authoritative counts for those must
// come from the deletion script's in-database preflight. No writes. GETs only.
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

const SAMPLES = [
  ['aarvi-silk-saree', '14dd8615-fe41-445b-aaf3-0c0cb42e91ea'],
  ['meher-embroidered-kurta-set', 'ae9c96da-0771-4dbc-94c0-a867251bbcff'],
  ['ira-draped-co-ord', 'e6334339-b077-43a7-862e-c437dc03679e'],
  ['zara-banarasi-jacket', '4c4a2368-818c-4dea-a4a2-7ac9a11769ef'],
  ['rhea-embroidered-lehenga', 'fd967026-2066-407a-80e0-2cb3675b706f'],
  ['kaveri-organza-saree', 'f758957d-9ac1-4c3a-826e-9958a64c4213'],
  ['naina-zardozi-kurta', '9c616266-3eb7-44d9-9301-e35f3eb71c6b'],
  ['tara-banarasi-dupatta', '2b95da9e-1318-4e8f-859f-711f70f32abe'],
  ['ayaan-handloom-cotton-jacket', '59c73cce-2a9d-4ccb-9a85-4b6c57c4af18'],
];
const ids = SAMPLES.map(([, id]) => id);
const inList = ids.map((i) => `"${i}"`).join(',');

async function probe(table, filter, select = 'id') {
  const res = await fetch(`${url}/rest/v1/${table}?select=${select}&${filter}`, {
    headers: { ...headers, Prefer: 'count=exact', Range: '0-0' },
  });
  const range = res.headers.get('content-range') || '';
  const total = range.split('/')[1];
  return (res.status === 200 || res.status === 206) && total && total !== '*' ? Number(total) : `HTTP ${res.status}`;
}
async function getRows(table, filter, select = '*') {
  const res = await fetch(`${url}/rest/v1/${table}?select=${select}&${filter}&limit=1000`, { headers });
  const j = await res.json().catch(() => null);
  return { status: res.status, rows: Array.isArray(j) ? j : [] };
}

console.log('-- identity: live (slug,id) pairs (anon) --');
const { rows: live } = await getRows('products', `id=in.(${inList})`, 'id,slug,name,is_active,created_at');
for (const [slug, id] of SAMPLES) {
  const hit = live.find((p) => p.id === id);
  console.log(`  ${hit ? 'OK ' : 'MISS'} ${slug} ${id} slugMatch=${hit ? hit.slug === slug : '-'} active=${hit?.is_active ?? '-'}`);
}
console.log(`  live sample rows: ${live.length}/9`);

console.log('\n-- public child-table counts per sample product --');
for (const t of ['product_images', 'product_colors', 'product_sizes', 'product_variants', 'product_details', 'product_care']) {
  console.log(`  ${t}: ${await probe(t, `product_id=in.(${inList})`)}`);
}
const { rows: variants } = await getRows('product_variants', `product_id=in.(${inList})`, 'id,product_id');
console.log(`  sample variant ids fetched: ${variants.length}`);

console.log('\n-- RLS-gated tables (anon probe; authoritative count = SQL preflight) --');
for (const [t, f] of [
  ['reviews', `product_id=in.(${inList})`],
  ['wishlist', `product_id=in.(${inList})`],
  ['cart_items', `product_id=in.(${inList})`],
  ['order_items', `product_id=in.(${inList})`],
  ['orders', ''],
  ['order_items', ''],
]) {
  console.log(`  ${t} ${f ? 'referencing samples' : 'total'}: ${await probe(t, f)}`);
}
if (variants.length) {
  const vList = variants.map((v) => `"${v.id}"`).join(',');
  console.log(`  order_items by sample variant_id: ${await probe('order_items', `variant_id=in.(${vList})`)}`);
  console.log(`  order_item_restorations by sample variant_id: ${await probe('order_item_restorations', `variant_id=in.(${vList})`)}`);
}
