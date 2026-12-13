// Phase 3C read-only live-state check. SELECT only — no writes.
// Usage: node scripts/phase3c-readonly-check.mjs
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
if (!url || !key) {
  console.log('ENV_MISSING: NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY not set');
  process.exit(0);
}

const headers = { apikey: key, Authorization: `Bearer ${key}` };

const prodRes = await fetch(`${url}/rest/v1/products?select=slug,name,is_active,is_new,price&order=slug.asc`, { headers });
const products = await prodRes.json();
console.log(`products status=${prodRes.status} count=${Array.isArray(products) ? products.length : 'n/a'}`);
if (Array.isArray(products)) {
  for (const p of products) {
    console.log(`  ${p.slug} | active=${p.is_active} | new=${p.is_new} | price=${p.price} | ${p.name}`);
  }
} else {
  console.log('  ', JSON.stringify(products).slice(0, 300));
}

const catRes = await fetch(`${url}/rest/v1/categories?select=name,slug,display_order&order=display_order.asc`, { headers });
const cats = await catRes.json();
console.log(`categories status=${catRes.status}: ${Array.isArray(cats) ? cats.map((c) => c.slug).join(', ') : JSON.stringify(cats).slice(0, 300)}`);
