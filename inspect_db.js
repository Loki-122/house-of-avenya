const { createClient } = require("@supabase/supabase-js");
const fs = require("fs");

// Load .env.local manually
const envContent = fs.readFileSync(".env.local", "utf8");
for (const line of envContent.split(/\r?\n/)) {
  const m = line.match(/^([^=]+)=(.*)$/);
  if (m) process.env[m[1].trim()] = m[2].trim();
}

(async () => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const sb = createClient(url, key);

  const { data: prods, error: perr } = await sb.from("products").select("id, name, slug").order("created_at");
  console.log("PRODUCTS:", JSON.stringify(prods, null, 2));
  if (perr) console.error("PRODUCTS_ERR:", perr);

  const { data: cart, error: cerr } = await sb.from("cart_items").select("*");
  console.log("\nALL_CART_ITEMS:", JSON.stringify(cart, null, 2));
  if (cerr) console.error("CART_ERR:", cerr);

  const { data: sizes, error: serr } = await sb.from("product_sizes").select("*");
  console.log("\nALL_SIZES:", JSON.stringify(sizes, null, 2));
  if (serr) console.error("SIZES_ERR:", serr);

  const { data: colors, error: cerr2 } = await sb.from("product_colors").select("*");
  console.log("\nALL_COLORS:", JSON.stringify(colors, null, 2));
  if (cerr2) console.error("COLORS_ERR:", cerr2);

  const { data: variants, error: verr } = await sb.from("product_variants").select("*, size:product_sizes(name), color:product_colors(name)").limit(50);
  console.log("\nALL_VARIANTS:", JSON.stringify(variants, null, 2));
  if (verr) console.error("VARIANTS_ERR:", verr);
})().catch(e => { console.error(e); process.exit(1); });