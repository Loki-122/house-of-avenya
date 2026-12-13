// Phase 3C verifier: checks cleanup/phase3c-launch-catalogue.sql against
// src/lib/products.ts (image parity + on-disk file existence + variant counts).
// Read-only. Usage: node scripts/phase3c-verify-sql.mjs
import { readFileSync, existsSync } from 'node:fs';

const productsSrc = readFileSync('src/lib/products.ts', 'utf8');
const sql = readFileSync('cleanup/phase3c-launch-catalogue.sql', 'utf8');

function extractArray(srcText, name) {
  const m = srcText.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\];`));
  if (!m) throw new Error(`array ${name} not found`);
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}
function extractSet(srcText, name) {
  const m = srcText.match(new RegExp(`const ${name} = new Set\\(\\[([\\s\\S]*?)\\]\\);`));
  if (!m) throw new Error(`set ${name} not found`);
  return new Set([...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
}

const shoot1 = extractSet(productsSrc, 'shoot1Photos');
const shoot2 = extractSet(productsSrc, 'shoot2Photos');
const shootFor = (f) => (shoot1.has(f) ? 'shoot1' : shoot2.has(f) ? 'shoot2' : 'shoot3');

const expected = [];
for (const v of ['pariPhotos', 'suvarnaPhotos', 'sitaraPhotos', 'vannamPhotos']) {
  for (const f of extractArray(productsSrc, v)) {
    expected.push(`/images/client-shoot/${shootFor(f)}/${f.replace(/\.jpg$/, '')}-full.webp`);
  }
}

const actual = [...sql.matchAll(/'(\/images\/client-shoot\/[^']+)'/g)].map((m) => m[1]);
const sort = (a) => [...a].sort();
const expS = sort(expected);
const actS = sort(actual);

let failures = 0;
const fail = (msg) => { failures++; console.log(`FAIL: ${msg}`); };

if (expS.length !== actS.length) fail(`image count: products.ts=${expS.length} sql=${actS.length}`);
const actSet = new Set(actS);
for (const e of expS) if (!actSet.has(e)) fail(`missing in SQL: ${e}`);
const expSet = new Set(expS);
for (const a of actS) if (!expSet.has(a)) fail(`extra in SQL: ${a}`);

for (const srcPath of expS) {
  if (!existsSync(`public${srcPath}`)) fail(`image file missing on disk: public${srcPath}`);
}

for (const [slug, price] of [
  ['pari-anarkali', '2399'],
  ['suvarna-emerald-green-sharara', '3249'],
  ['sitara-royal-blue-kurti', '849'],
  ['vannam-black-georgette-kurti', '749'],
]) {
  if (!sql.includes(`'${slug}'`)) fail(`slug missing from SQL: ${slug}`);
  if (!productsSrc.includes(`'${slug}'`)) fail(`slug missing from products.ts: ${slug}`);
  const priceRe = new RegExp(`price: ${price}`);
  if (!priceRe.test(productsSrc)) fail(`price ${price} not in products.ts for ${slug}`);
  if (!sql.includes(`, ${price}, NULL`)) fail(`price ${price} not in SQL for ${slug}`);
}

// variant inserts: pari 2x4=8 + suvarna 1x4=4 + sitara 1x4=4 + vannam 1x4=4 (Black only) = 20
const variantInserts = (sql.match(/INSERT INTO product_variants/g) || []).length;
if (variantInserts !== 20) fail(`variant INSERT...SELECT statements: ${variantInserts} (expected 20)`);

// VANNAM is a single Black colourway (Madras-check is fabric detailing, not variants)
for (const c of ['Madras Red', 'Madras Blue', 'Madras Yellow']) {
  if (sql.includes(`'${c}', '#`)) fail(`VANNAM must not seed colour variant: ${c}`);
}
if (!sql.includes("'AVN-VAN-BK-S'") || !sql.includes("'AVN-VAN-BK-XL'")) fail('VANNAM Black SKUs missing');
if (!sql.includes('STEP 0: preflight')) fail('preflight block missing from SQL');
if (!sql.includes('STEP 1b')) fail('category resolution check missing from SQL');

for (const s of ['aarvi-silk-saree', 'ayaan-handloom-cotton-jacket']) {
  if (!sql.includes(`'${s}'`)) fail(`sample slug ${s} missing from deactivate step`);
}

console.log(`images: products.ts=${expS.length} sql=${actS.length} unique=${actSet.size}`);
console.log(`variant statements: ${variantInserts}`);
console.log(failures === 0 ? 'VERIFY OK' : `VERIFY FAILED (${failures} failures)`);
process.exit(failures === 0 ? 0 : 1);
