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
const svcKey = env.SUPABASE_SERVICE_ROLE_KEY;

function get(path, apiKey) {
  return new Promise((resolve, reject) => {
    const u = new URL(`${url}/rest/v1${path}`);
    const req = https.request(
      {
        hostname: u.hostname,
        path: u.pathname + u.search,
        method: "GET",
        headers: {
          apikey: apiKey,
          Authorization: `Bearer ${apiKey}`,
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

(async () => {
  console.log("=== ANON KEY: products ===");
  console.log(await get("/products?limit=3", anonKey));

  console.log("\n=== SVC KEY: products ===");
  console.log(await get("/products?limit=3", svcKey));

  console.log("\n=== SVC KEY: cart_items ===");
  console.log(await get("/cart_items?limit=5", svcKey));
})().catch((e) => { console.error(e); process.exit(1); });