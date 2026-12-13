const https = require("https");
const fs = require("fs");

const envContent = fs.readFileSync(".env.local", "utf8");
const env = {};
for (const line of envContent.split(/\r?\n/)) {
  const m = line.match(/^([^=]+)=(.*)$/);
  if (m) env[m[1].trim()] = m[2].trim();
}

const url = env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

function get(path) {
  return new Promise((resolve, reject) => {
    const u = new URL(`${url}/rest/v1${path}`);
    const req = https.request(
      {
        hostname: u.hostname,
        path: u.pathname + u.search,
        method: "GET",
        headers: {
          apikey: anonKey,
          Authorization: `Bearer ${anonKey}`,
          Accept: "application/json",
        },
      },
      (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode, body }));
      }
    );
    req.on("error", reject);
    req.end();
  });
}

function q(table, cols, filter) {
  return get(`/${table}?select=${encodeURIComponent(cols)}${filter ? "&" + filter : ""}`);
}

(async () => {
  // Get Aarvi product id
  const prodRes = await get("/products?select=id,slug,name&slug=eq.aarvi-silk-saree");
  console.log("PRODUCT:", prodRes.body);
  const prod = JSON.parse(prodRes.body)[0];
  const pid = prod.id;

  // 1. cart_items for Aarvi
  console.log("\n=== 1. CART_ITEMS (Aarvi) ===");
  console.log(await q("cart_items", "id,product_id,size_id,color_id,quantity,data", `product_id=eq.${pid}`).then(r => r.body));

  // 2. product_sizes
  console.log("\n=== 2. PRODUCT_SIZES (Aarvi) ===");
  console.log(await q("product_sizes", "id,product_id,name", `product_id=eq.${pid}`).then(r => r.body));

  // 3. product_colors
  console.log("\n=== 3. PRODUCT_COLORS (Aarvi) ===");
  console.log(await q("product_colors", "id,product_id,name", `product_id=eq.${pid}`).then(r => r.body));

  // 4. product_variants
  console.log("\n=== 4. PRODUCT_VARIANTS (Aarvi) ===");
  console.log(await q("product_variants", "id,product_id,size_id,color_id,stock", `product_id=eq.${pid}`).then(r => r.body));

  // 5. all cart items
  console.log("\n=== 5. ALL CART_ITEMS ===");
  console.log(await q("cart_items", "id,product_id,size_id,color_id,quantity,data", "").then(r => r.body));
})().catch((e) => { console.error(e); process.exit(1); });