# Production configuration — House of Avenya

Exact owner steps for Vercel and Razorpay production setup. No secret values
belong in this repository. After changing any environment variable in Vercel,
redeploy the affected environment for the change to take effect.

## 1. Required Vercel environment variables

Set these for the **Production** environment (Project Settings → Environment
Variables). Preview deployments need the same names with test-mode values
where noted.

| Variable | Public? | Production value | Notes |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Supabase Project URL | Safe in browser bundle. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes | Supabase anon/publishable key | Safe in browser bundle. |
| `SUPABASE_SERVICE_ROLE_KEY` | No | Supabase service role key | Server only. Never prefix with `NEXT_PUBLIC_`. |
| `ADMIN_SESSION_SECRET` | No | Random value, at least 32 bytes | Signs the 8-hour admin session cookie. |
| `NEXT_PUBLIC_RAZORPAY_KEY_ID` | Yes | `rzp_live_...` key ID | Must be a **live** key in Production; `rzp_test_...` in Preview/Development. The app rejects mismatched modes with HTTP 503. |
| `RAZORPAY_KEY_SECRET` | No | Secret matching the key ID above | Server only. The matching live/test pair must come from the same Razorpay mode. |
| `RAZORPAY_WEBHOOK_SECRET` | No | Webhook secret created in Razorpay Dashboard | Server only. Must be identical in both places (step 3). |
| `CRON_SECRET` | No | Random value, at least 32 bytes | Enables Vercel Cron authentication (step 4). |

`NODE_ENV` and `VERCEL_ENV` are set by Vercel automatically. Do not set them
manually. The app derives the required Razorpay mode from them: Production
requires live keys; Preview and Development require test keys.

Generate random secrets locally (never commit the output):

```powershell
# PowerShell — prints 64 hex characters
-join ((1..32) | ForEach-Object { '{0:x2}' -f (Get-Random -Maximum 256) })
```

```bash
# macOS/Linux
openssl rand -hex 32
```

## 2. Razorpay API keys

1. Razorpay Dashboard → switch to **Live mode** (top toggle) and complete
   live-account activation/KYC if not already done.
2. Settings → API Keys → generate a live key pair (or use the existing live
   key ID/secret).
3. In Vercel Production set:
   - `NEXT_PUBLIC_RAZORPAY_KEY_ID` = live key ID (`rzp_live_...`)
   - `RAZORPAY_KEY_SECRET` = matching live secret
4. Keep test keys (`rzp_test_...`) only in Vercel Preview / local `.env.local`.
   Never use test keys in Production — payments would not capture real money.

## 3. Razorpay webhook

1. Razorpay Dashboard (Live mode) → Settings → Webhooks → **Add webhook**.
2. URL: `https://<production-domain>/api/payments/razorpay/webhook`
3. Create a webhook secret in the dashboard.
4. Enable events: `payment.captured`, `payment.failed`, `order.paid`,
   `payment.authorized`, `refund.created`, `refund.failed`,
   `refund.processed`.
5. Set Vercel Production `RAZORPAY_WEBHOOK_SECRET` to exactly the dashboard
   secret (no quotes, no surrounding whitespace).
6. Redeploy Production. If the secret is missing, the endpoint returns 503
   and no payment state changes are applied.
7. Refund events are currently logged for manual reconciliation only
   (see `src/lib/payments/razorpay-webhook-core.ts` limitation note).

## 4. Vercel Cron (`CRON_SECRET`)

The stock-restore/payment-recovery job runs daily at 03:00 UTC
(`vercel.json`: `/api/payments/razorpay/restore-expired`, `0 3 * * *`).

1. Generate a random secret (step 1 commands).
2. Set Vercel Production `CRON_SECRET` to that value, then redeploy.
3. When `CRON_SECRET` exists, Vercel Cron automatically sends
   `Authorization: Bearer <CRON_SECRET>` to the endpoint. The endpoint is
   fail-closed: without a matching secret it returns 401 and does nothing.
4. Verify after deploy: Vercel Dashboard → Project → Cron Jobs shows the
   daily run; function logs show `razorpay.restore_expired` events with no
   `configuration_rejected` errors.
5. Manual smoke test (optional, Production):

   ```bash
   curl -X POST https://<production-domain>/api/payments/razorpay/restore-expired \
     -H "Authorization: Bearer <CRON_SECRET>"
   ```

   Expect HTTP 200 with `processed`/`results`. A wrong/missing secret
   returns 401.

## 5. Owner verification before enabling purchases

1. Confirm the production `create_order_from_cart` signature (Supabase SQL
   Editor, read-only):

   ```sql
   SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS arguments
   FROM pg_proc p
   JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'create_order_from_cart';
   ```

   Expected before the idempotency migration: one overload
   `(p_user_id uuid, p_address_id uuid)` with flat ₹100 shipping. After
   applying `20261215000001_checkout_idempotency_flat_shipping.sql` there
   are two overloads; the app calls the three-argument
   `(uuid, uuid, text)` form (with advisory-lock idempotency) and falls
   back to the two-argument form only while the migration is unapplied.
   Drop the two-argument overload in a follow-up after verification.
2. In the admin panel (Inventory), set real stock quantities per variant.
   All variants ship with stock `0` (sold out) until set.
3. Preview smoke test with test keys: place a test order end-to-end
   (checkout → Razorpay test payment → confirmation, order visible in
   admin Orders and Supabase `orders`).
4. Only then set live keys/webhook secret in Production and redeploy.

## 6. Secret hygiene

- Never commit `.env.local`, screenshots of dashboards showing secrets, or
  secret values in chat/tickets.
- If a secret is exposed, rotate it in the dashboard/provider first, then
  update Vercel and redeploy.

## 7. Staging environment (separate Supabase project)

Local `.env.local` points at the **production** Supabase project. Never run
checkout tests against it. Staging uses a separate hosted Supabase project
created by the owner (not by code/CI).

### Values to obtain from the staging Supabase dashboard

From the **staging** project → Project Settings → API:

| `.env.staging.local` variable | Dashboard source |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_STAGING_URL` | Project URL (`https://<staging-ref>.supabase.co`) |
| `NEXT_PUBLIC_SUPABASE_STAGING_ANON_KEY` | `anon` / publishable key |
| `SUPABASE_STAGING_SERVICE_ROLE_KEY` | `service_role` secret (server only) |

Also note the staging **project ref** (subdomain of the URL) for the CLI
commands below. Never copy production values into these fields: the app
and the `dev:staging` loader refuse to start in staging mode if the URL
host is the production host (`fyfbxtzjvjzmbzprubiy.supabase.co`), and
staging mode never falls back to production keys.

### Initialise a fresh staging database

Requires the Supabase CLI (`npm i -g supabase` or `npx supabase`). All
commands below target the staging ref explicitly:

```bash
# 1. Copy the template and fill in the staging values from the dashboard
cp .env.staging.example .env.staging.local   # Windows: Copy-Item .env.staging.example .env.staging.local

# 2. Link the CLI to the STAGING project (never production)
npx supabase link --project-ref <staging-ref>

# 3. Apply every migration in supabase/migrations/ in order.
#    This includes 20261215000001_checkout_idempotency_flat_shipping.sql,
#    the storage bucket + policies, all RPCs, and all triggers.
npx supabase db push

# 4. (Optional) verify
npx supabase migration list
```

Equivalent without the CLI: paste each file from `supabase/migrations/` in
filename order into the staging project's SQL Editor (30 files at time of
writing). The CLI path is preferred.

What the migrations create (no manual dashboard steps): tables + RLS
policies, `product-images` storage bucket with public-read/admin-write
policies (`20261006000002_product_images_storage.sql`), RPCs
(`create_order_from_cart`, `confirm_order_payment`, `fail_order_payment`,
`restore_order_stock`, `claim_razorpay_order_creation`,
`finalize_razorpay_order_creation`,
`mark_razorpay_order_creation_reconciliation_required`,
`claim_payment_recovery_batch`, `is_admin`, `handle_new_user`), and
triggers (`update_*_updated_at`, `on_auth_user_created`,
`protect_payment_fields_trigger`). Extensions `uuid-ossp`/`pgcrypto` are
enabled by the initial migration / built into hosted Postgres.

### Seed test data and run

```bash
# 5. Seed ONE labelled test product (TEST ONLY, stock 5/variant — test
#    inventory, not real stock). Run in the STAGING SQL Editor, or via CLI:
npx supabase db push   # already done in step 3
# then paste supabase/staging-seed.sql into the staging SQL Editor
# (it refuses to run unless the session sets avenya.staging_seed='yes').

# 6. Create a test customer in staging: Authentication → Users → Add user
#    (email + password, auto-confirm). Sign in with it in the app and add a
#    saved address before checkout.

# 7. Run the app against staging (test Razorpay keys stay in .env.local):
npm run dev:staging
```

Then perform the end-to-end test purchase with Razorpay test instruments
(card `4111 1111 1111 1111` or UPI `success@razorpay`) against the
`TEST ONLY — Staging Anarkali` product. Cleanup: delete the test product
(category `test-staging`) in the staging Table Editor when done; nothing
in staging touches production data.
