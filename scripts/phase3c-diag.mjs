// Diagnostic only: compares anon vs service_role responses (status + body snippet, no keys printed).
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
for (const [label, key] of [['anon', env.NEXT_PUBLIC_SUPABASE_ANON_KEY], ['service_role', env.SUPABASE_SERVICE_ROLE_KEY]]) {
  if (!key) { console.log(`${label}: MISSING`); continue; }
  const res = await fetch(`${url}/rest/v1/products?select=slug,is_active&limit=3`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  const body = (await res.text()).slice(0, 220);
  console.log(`${label}: status=${res.status} body=${body}`);
  const res2 = await fetch(`${url}/rest/v1/order_items?select=id&limit=1`, {
    headers: { apikey: key, Authorization: `Bearer ${key}`, Prefer: 'count=exact' },
  });
  console.log(`${label} order_items: status=${res2.status} range=${res2.headers.get('content-range')} body=${(await res2.text()).slice(0, 160)}`);
}
