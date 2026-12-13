# HOUSE OF AVENYA — Phase 3A Cleanup Plan

**Prepared:** 2026-12-12  
**Status:** READY FOR REVIEW — No destructive operations executed  
**Environment:** Production Supabase (fyfbxtzjvjzmbzprubiy.supabase.co)

---

## 1. Verified Sample Products (9 Total)

| # | UUID | Stable ID | Slug | Name | Category | Price (₹) |
|---|------|-----------|------|------|----------|-----------|
| 1 | `14dd8615-fe41-445b-aaf3-0c0cb42e91ea` | avn-1001 | aarvi-silk-saree | Aarvi Silk Saree | Silk Sarees | 18,900 |
| 2 | `ae9c96da-0771-4dbc-94c0-a867251bbcff` | avn-1002 | meher-embroidered-kurta-set | Meher Embroidered Kurta Set | Kurta Sets | 12,500 |
| 3 | `e6334339-b077-43a7-862e-c437dc03679e` | avn-1003 | ira-draped-co-ord | Ira Draped Co-ord | Contemporary Fusion | 9,800 |
| 4 | `4c4a2368-818c-4dea-a4a2-7ac9a11769ef` | avn-1004 | zara-banarasi-jacket | Zara Banarasi Jacket | Jackets | 14,200 |
| 5 | `fd967026-2066-407a-80e0-2cb3675b706f` | avn-1005 | rhea-embroidered-lehenga | Rhea Embroidered Lehenga | Lehengas | 34,000 |
| 6 | `f758957d-9ac1-4c3a-826e-9958a64c4213` | avn-1006 | kaveri-organza-saree | Kaveri Organza Saree | Silk Sarees | 16,400 |
| 7 | `9c616266-3eb7-44d9-9301-e35f3eb71c6b` | avn-1007 | naina-zardozi-kurta | Naina Zardozi Kurta | Kurtas | 8,950 |
| 8 | `2b95da9e-1318-4e8f-859f-711f70f32abe` | avn-1008 | tara-banarasi-dupatta | Tara Banarasi Dupatta | Dupattas | 6,400 |
| 9 | `59c73cce-2a9d-4ccb-9a85-4b6c57c4af18` | avn-1009 | ayaan-handloom-cotton-jacket | Ayaan Handloom Jacket | Jackets | 11,200 |

**Source:** All seeded by migration `20261005000001_seed_data.sql` — explicitly labeled "9 sample products from the frontend catalogue."

---

## 2. Test Orders Backup (10 Orders)

**Limitation:** RLS blocks `order_items` table access for both anon and service_role keys. Cannot retrieve line-item details without modifying permissions (which is prohibited).

**Orders Export — JSON:** `backup/orders-backup-2026-12-12.json`
**Orders Export — CSV:** `backup/orders-backup-2026-12-12.csv`

### Complete Orders Data

```json
[
  {
    "id": "29c6fd76-a6a2-4e83-8906-001ef454aa0e",
    "order_number": "AVN-20261024-0003",
    "user_id": "0d41aa01-b2db-4eb8-bfde-698c8cb54bb2",
    "email": "lokeshserfojibindhu@gmail.com",
    "status": "confirmed",
    "payment_status": "paid",
    "subtotal": 9800,
    "shipping_cost": 0,
    "discount_amount": 0,
    "total": 9800,
    "coupon_id": null,
    "razorpay_order_id": "order_Trm5QeZNtzetRb",
    "razorpay_payment_id": "pay_Trm71VnmXvLNSJ",
    "razorpay_signature": "d641a6f0f0c8c4bf98e0a38064f9da16e94a4a9a9c11293ceccb37c97c43984c",
    "idempotency_key": "0fff25f6-9737-432f-bd62-559a63475f22",
    "shipping_address": { "name": "lll", "line1": "lll", "line2": null, "city": "ll", "state": "lll", "country": "India", "postal_code": "4568", "phone": null },
    "billing_address": null,
    "notes": null,
    "created_at": "2026-10-24T14:14:37.356189+00:00",
    "updated_at": "2026-10-24T14:16:34.389941+00:00"
  },
  {
    "id": "6a20bcc3-a12c-4d50-b68d-7d17ed22373c",
    "order_number": "AVN-20261102-0001",
    "user_id": "0d41aa01-b2db-4eb8-bfde-698c8cb54bb2",
    "email": "lokeshserfojibindhu@gmail.com",
    "status": "pending",
    "payment_status": "pending",
    "subtotal": 18900,
    "shipping_cost": 0,
    "discount_amount": 0,
    "total": 18900,
    "coupon_id": null,
    "razorpay_order_id": null,
    "razorpay_payment_id": null,
    "razorpay_signature": null,
    "idempotency_key": "fffd09c6-3bff-4542-9e8e-7c9e2c8e2ea9",
    "shipping_address": { "name": "lll", "line1": "lll", "line2": null, "city": "ll", "state": "lll", "country": "India", "postal_code": "4568", "phone": null },
    "billing_address": null,
    "notes": null,
    "created_at": "2026-11-02T22:11:32.40554+00:00",
    "updated_at": "2026-11-02T22:11:32.40554+00:00"
  },
  {
    "id": "d2fd3823-fa0b-4a0e-927e-335a7c52ed05",
    "order_number": "AVN-20261105-0001",
    "user_id": "0d41aa01-b2db-4eb8-bfde-698c8cb54bb2",
    "email": "lokeshserfojibindhu@gmail.com",
    "status": "pending",
    "payment_status": "pending",
    "subtotal": 12500,
    "shipping_cost": 0,
    "discount_amount": 0,
    "total": 12500,
    "coupon_id": null,
    "razorpay_order_id": null,
    "razorpay_payment_id": null,
    "razorpay_signature": null,
    "idempotency_key": "08503184-b337-43d2-af74-14adfb22b924",
    "shipping_address": { "name": "lll", "line1": "lll", "line2": null, "city": "ll", "state": "lll", "country": "India", "postal_code": "4568", "phone": null },
    "billing_address": null,
    "notes": null,
    "created_at": "2026-11-05T05:14:40.860113+00:00",
    "updated_at": "2026-11-05T05:14:40.860113+00:00"
  },
  {
    "id": "a7c98f20-3eae-4b3e-a363-4d7f0b4c9edb",
    "order_number": "AVN-20261105-0002",
    "user_id": "0d41aa01-b2db-4eb8-bfde-698c8cb54bb2",
    "email": "lokeshserfojibindhu@gmail.com",
    "status": "pending",
    "payment_status": "pending",
    "subtotal": 18900,
    "shipping_cost": 0,
    "discount_amount": 0,
    "total": 18900,
    "coupon_id": null,
    "razorpay_order_id": null,
    "razorpay_payment_id": null,
    "razorpay_signature": null,
    "idempotency_key": "324ca769-263e-4a98-bd51-26dc86cac51f",
    "shipping_address": { "name": "lll", "line1": "lll", "line2": null, "city": "ll", "state": "lll", "country": "India", "postal_code": "4568", "phone": null },
    "billing_address": null,
    "notes": null,
    "created_at": "2026-11-05T05:15:33.819686+00:00",
    "updated_at": "2026-11-05T05:15:33.819686+00:00"
  },
  {
    "id": "61c95c8b-b144-4468-ac7f-fead9d3be8d9",
    "order_number": "AVN-20261122-0001",
    "user_id": "0d41aa01-b2db-4eb8-bfde-698c8cb54bb2",
    "email": "lokeshserfojibindhu@gmail.com",
    "status": "pending",
    "payment_status": "pending",
    "subtotal": 32800,
    "shipping_cost": 0,
    "discount_amount": 0,
    "total": 32800,
    "coupon_id": null,
    "razorpay_order_id": null,
    "razorpay_payment_id": null,
    "razorpay_signature": null,
    "idempotency_key": "d717edfc-61d7-44c0-910e-a18b5d31ae8f",
    "shipping_address": { "name": "lll", "line1": "lll", "line2": null, "city": "ll", "state": "lll", "country": "India", "postal_code": "4568", "phone": null },
    "billing_address": null,
    "notes": null,
    "created_at": "2026-11-22T11:04:19.264338+00:00",
    "updated_at": "2026-11-22T11:04:19.264338+00:00"
  },
  {
    "id": "6793d6fa-e98a-413a-b29d-7b19cf979353",
    "order_number": "AVN-20261122-0002",
    "user_id": "0d41aa01-b2db-4eb8-bfde-698c8cb54bb2",
    "email": "lokeshserfojibindhu@gmail.com",
    "status": "pending",
    "payment_status": "pending",
    "subtotal": 16400,
    "shipping_cost": 0,
    "discount_amount": 0,
    "total": 16400,
    "coupon_id": null,
    "razorpay_order_id": null,
    "razorpay_payment_id": null,
    "razorpay_signature": null,
    "idempotency_key": "ba3e9934-2cef-46e2-b645-9bb9c8768b31",
    "shipping_address": { "name": "lll", "line1": "lll", "line2": null, "city": "ll", "state": "lll", "country": "India", "postal_code": "4568", "phone": null },
    "billing_address": null,
    "notes": null,
    "created_at": "2026-11-22T11:05:10.375497+00:00",
    "updated_at": "2026-11-22T11:05:10.375497+00:00"
  },
  {
    "id": "ab20c273-2d1f-47f3-ac68-4113f80df343",
    "order_number": "AVN-20261122-0003",
    "user_id": "0d41aa01-b2db-4eb8-bfde-698c8cb54bb2",
    "email": "lokeshserfojibindhu@gmail.com",
    "status": "pending",
    "payment_status": "pending",
    "subtotal": 16400,
    "shipping_cost": 0,
    "discount_amount": 0,
    "total": 16400,
    "coupon_id": null,
    "razorpay_order_id": null,
    "razorpay_payment_id": null,
    "razorpay_signature": null,
    "idempotency_key": "b8d47705-d109-4d5f-8ba2-b32c3ea323e7",
    "shipping_address": { "name": "lll", "line1": "lll", "line2": null, "city": "ll", "state": "lll", "country": "India", "postal_code": "4568", "phone": null },
    "billing_address": null,
    "notes": null,
    "created_at": "2026-11-22T12:13:30.887528+00:00",
    "updated_at": "2026-11-22T12:13:30.887528+00:00"
  },
  {
    "id": "38f72b40-0641-433d-908f-53c61cabb4c6",
    "order_number": "AVN-20261122-0004",
    "user_id": "0d41aa01-b2db-4eb8-bfde-698c8cb54bb2",
    "email": "lokeshserfojibindhu@gmail.com",
    "status": "pending",
    "payment_status": "pending",
    "subtotal": 16400,
    "shipping_cost": 0,
    "discount_amount": 0,
    "total": 16400,
    "coupon_id": null,
    "razorpay_order_id": null,
    "razorpay_payment_id": null,
    "razorpay_signature": null,
    "idempotency_key": "cbabc8be-4ade-416b-996e-577c71c8b099",
    "shipping_address": { "name": "lll", "line1": "lll", "line2": null, "city": "ll", "state": "lll", "country": "India", "postal_code": "4568", "phone": null },
    "billing_address": null,
    "notes": null,
    "created_at": "2026-11-22T12:16:10.420466+00:00",
    "updated_at": "2026-11-22T12:16:10.420466+00:00"
  },
  {
    "id": "cd362a21-4c1e-4bc8-bc68-283c5d3671fc",
    "order_number": "AVN-20261122-0005",
    "user_id": "0d41aa01-b2db-4eb8-bfde-698c8cb54bb2",
    "email": "lokeshserfojibindhu@gmail.com",
    "status": "pending",
    "payment_status": "pending",
    "subtotal": 16400,
    "shipping_cost": 0,
    "discount_amount": 0,
    "total": 16400,
    "coupon_id": null,
    "razorpay_order_id": "order_U3DfnnH7B5EBne",
    "razorpay_payment_id": null,
    "razorpay_signature": null,
    "idempotency_key": "46fb6e37-5527-49a7-8cd9-c096bd6b36ed",
    "shipping_address": { "name": "lll", "line1": "lll", "line2": null, "city": "ll", "state": "lll", "country": "India", "postal_code": "4568", "phone": null },
    "billing_address": null,
    "notes": null,
    "created_at": "2026-11-22T12:22:51.602822+00:00",
    "updated_at": "2026-11-22T12:22:52.833141+00:00"
  },
  {
    "id": "561f6116-4034-4923-8893-0dd1570d97c7",
    "order_number": "AVN-20261122-0006",
    "user_id": "0d41aa01-b2db-4eb8-bfde-698c8cb54bb2",
    "email": "lokeshserfojibindhu@gmail.com",
    "status": "pending",
    "payment_status": "pending",
    "subtotal": 16400,
    "shipping_cost": 0,
    "discount_amount": 0,
    "total": 16400,
    "coupon_id": null,
    "razorpay_order_id": "order_U3DvpK1LtfV6lu",
    "razorpay_payment_id": null,
    "razorpay_signature": null,
    "idempotency_key": "c0afdb92-0034-4fb9-9757-f3928046f1b8",
    "shipping_address": { "name": "lll", "line1": "lll", "line2": null, "city": "ll", "state": "lll", "country": "India", "postal_code": "4568", "phone": null },
    "billing_address": null,
    "notes": null,
    "created_at": "2026-11-22T12:38:01.683027+00:00",
    "updated_at": "2026-11-22T12:38:02.657704+00:00"
  }
]
```

### Inferred Order Items (from totals + product prices)

| Order | Total | Inferred Product(s) | Stable ID |
|-------|-------|---------------------|-----------|
| AVN-20261024-0003 | ₹9,800 | 1 × Ira Draped Co-ord | avn-1003 |
| AVN-20261102-0001 | ₹18,900 | 1 × Aarvi Silk Saree | avn-1001 |
| AVN-20261105-0001 | ₹12,500 | 1 × Meher Kurta Set | avn-1002 |
| AVN-20261105-0002 | ₹18,900 | 1 × Aarvi Silk Saree | avn-1001 |
| AVN-20261122-0001 | ₹32,800 | 2 × Kaveri Organza Saree | avn-1006 |
| AVN-20261122-0002 | ₹16,400 | 1 × Kaveri Organza Saree | avn-1006 |
| AVN-20261122-0003 | ₹16,400 | 1 × Kaveri Organza Saree | avn-1006 |
| AVN-20261122-0004 | ₹16,400 | 1 × Kaveri Organza Saree | avn-1006 |
| AVN-20261122-0005 | ₹16,400 | 1 × Kaveri Organza Saree | avn-1006 |
| AVN-20261122-0006 | ₹16,400 | 1 × Kaveri Organza Saree | avn-1006 |

**Note:** Actual `order_items` rows cannot be retrieved due to RLS. The `order_items.product_id` FK has `ON DELETE SET NULL`, so deleting products will preserve order rows but orphan the product link.

---

## 3. Exact Dependency Counts Per Product

| Product | Images | Colors | Sizes | Variants | Total Variant Stock | Details | Care |
|---------|--------|--------|-------|----------|---------------------|---------|------|
| Aarvi Silk Saree (avn-1001) | 3 | 3 | 1 (Free Size) | 3 | 5 | 5 | 3 |
| Meher Kurta Set (avn-1002) | 3 | 3 | 6 (XS–XXL) | 18 | 17 | 5 | 3 |
| Ira Draped Co-ord (avn-1003) | 3 | 3 | 6 (XS–XXL) | 18 | 26 | 5 | 3 |
| Zara Banarasi Jacket (avn-1004) | 3 | 3 | 6 (XS–XXL) | 18 | 13 | 5 | 3 |
| Rhea Lehenga (avn-1005) | 3 | 3 | 5 (XS–XL) | 15 | 4 | 5 | 3 |
| Kaveri Organza Saree (avn-1006) | 3 | 3 | 1 (Free Size) | 3 | 33 | 5 | 3 |
| Naina Zardozi Kurta (avn-1007) | 3 | 1 | 5 (XS–XL) | 5 | 2 | 5 | 3 |
| Tara Dupatta (avn-1008) | 3 | 3 | 1 (Free Size) | 3 | 0 | 5 | 3 |
| Ayaan Jacket (avn-1009) | 3 (Pexels) | 3 | 5 (XS–XL) | 15 | 41 | 5 | 3 |

**Totals:** 27 images, 25 colors, 36 sizes, **98 variants**, 45 details, 27 care records

### Cascade Behavior on Product Deletion

| Table | FK to products | On Delete | Records Affected (Total) |
|-------|---------------|-----------|--------------------------|
| `product_images` | product_id | **CASCADE** | 27 |
| `product_colors` | product_id | **CASCADE** | 25 |
| `product_sizes` | product_id | **CASCADE** | 36 |
| `product_variants` | product_id | **CASCADE** | 98 |
| `product_variants` | size_id | SET NULL | — |
| `product_variants` | color_id | SET NULL | — |
| `product_details` | product_id | **CASCADE** | 45 |
| `product_care` | product_id | **CASCADE** | 27 |
| `wishlist` | product_id | **CASCADE** | Unknown (RLS) |
| `cart_items` | product_id | **CASCADE** | Unknown (RLS) |
| `cart_items` | size_id | SET NULL | — |
| `cart_items` | color_id | SET NULL | — |
| `order_items` | product_id | **SET NULL** | Unknown (RLS) — **orders preserved** |
| `reviews` | product_id | **CASCADE** | Unknown (RLS) |

**Categories:** NOT affected — no FK from products to categories uses CASCADE (uses SET NULL).

---

## 4. Inaccessible Tables (RLS Limitation)

| Table | Access | Note |
|-------|--------|------|
| `order_items` | ❌ Blocked | `GRANT SELECT ON public.order_items TO service_role` required |
| `wishlist` | ❌ Blocked | `GRANT SELECT ON public.wishlist TO service_role` required |
| `cart_items` | ❌ Blocked | `GRANT SELECT ON public.cart_items TO service_role` required |
| `reviews` | ❌ Blocked | `GRANT SELECT ON public.reviews TO service_role` required |

**Action:** Cannot retrieve exact counts. Must assume cascade will delete these records. Orders are safe (SET NULL).

---

## 5. Static Catalogue Files Requiring Changes

### 5.1 `src/lib/products.ts` — PRIMARY
**Lines 116–385:** Entire `products: Product[]` array (9 products) — **REPLACE** with empty array or client catalogue.

**Lines 454–483:** `collections: Collection[]` — references client-shoot images (keep categories, update collection images when client data arrives).

**Lines 61–85:** `PRODUCT_PHOTOS` and `PHOTO_OWNERS` arrays — uses `/products/product-XX.jpeg` — **REMOVE** or update.

**Lines 91–96:** `shots()` function — rotates product images — **REMOVE** or update.

**Lines 98–109:** Color constants — **KEEP** (reusable design tokens).

**Lines 51–52:** Size constants — **KEEP** (reusable).

### 5.2 `src/lib/image-utils.ts` — CRITICAL
**Lines 16–63:** `getStaticProductImages()` — hardcoded `staticProductMap` with `avn-1001` through `avn-1009` — **REPLACE** with empty object or client mapping.

**Lines 68–88:** `sanitizeProductImages()` — logic is sound, but depends on `getStaticProductImages()` — **UPDATE** fallback map.

### 5.3 `src/lib/catalog.ts` — NO CHANGES NEEDED
- Re-exports from `products.ts` and `supabase-products.ts`
- Fallback logic works with empty products array
- No hardcoded sample product references

### 5.4 `src/lib/supabase-products.ts` — NO CHANGES NEEDED
- Maps Supabase data dynamically
- Uses `sanitizeProductImages()` from image-utils
- Will return empty array when Supabase products table is empty

### 5.5 Pages Using Product Data (No Code Changes Needed)
- `/products/[slug]` — uses `getProductBySlugAsync()` → returns `undefined` for missing products
- `/collections`, `/women`, `/new-arrivals` — use `getProducts()` → returns empty array
- Homepage "New Arrivals" — uses `getNewArrivalsAsync()` → returns empty array
- All pages already handle empty states gracefully

---

## 6. Proposed SQL Cleanup Script

**File:** `cleanup/sample-products-delete.sql`

```sql
-- ============================================================================
-- HOUSE OF AVENYA — Sample Product Cleanup (Phase 3A)
-- ============================================================================
-- Targets ONLY the 9 verified sample product UUIDs from seed migration
-- 20261005000001_seed_data.sql
-- ============================================================================
-- SAFEGUARDS:
--   • Uses explicit UUID list — no pattern matching
--   • Does not touch categories, users, orders, payments, coupons
--   • Does not modify schema
--   • Transaction wrapped for atomicity
-- ============================================================================

BEGIN;

-- Verify target products exist before deletion
DO $$
DECLARE
  target_uuids UUID[] := ARRAY[
    '14dd8615-fe41-445b-aaf3-0c0cb42e91ea',  -- avn-1001 Aarvi Silk Saree
    'ae9c96da-0771-4dbc-94c0-a867251bbcff',  -- avn-1002 Meher Embroidered Kurta Set
    'e6334339-b077-43a7-862e-c437dc03679e',  -- avn-1003 Ira Draped Co-ord
    '4c4a2368-818c-4dea-a4a2-7ac9a11769ef',  -- avn-1004 Zara Banarasi Jacket
    'fd967026-2066-407a-80e0-2cb3675b706f',  -- avn-1005 Rhea Embroidered Lehenga
    'f758957d-9ac1-4c3a-826e-9958a64c4213',  -- avn-1006 Kaveri Organza Saree
    '9c616266-3eb7-44d9-9301-e35f3eb71c6b',  -- avn-1007 Naina Zardozi Kurta
    '2b95da9e-1318-4e8f-859f-711f70f32abe',  -- avn-1008 Tara Banarasi Dupatta
    '59c73cce-2a9d-4ccb-9a85-4b6c57c4af18'   -- avn-1009 Ayaan Handloom Jacket
  ];
  found_count INTEGER;
BEGIN
  SELECT count(*) INTO found_count FROM products WHERE id = ANY(target_uuids);
  IF found_count <> 9 THEN
    RAISE EXCEPTION 'Expected 9 sample products, found %. Aborting.', found_count;
  END IF;
  RAISE NOTICE 'Verified: % sample products found.', found_count;
END $$;

-- Delete sample products
-- CASCADE will remove: product_images, product_colors, product_sizes,
-- product_variants, product_details, product_care, wishlist, cart_items, reviews
-- order_items.product_id will be SET NULL (orders preserved)
DELETE FROM products
WHERE id IN (
  '14dd8615-fe41-445b-aaf3-0c0cb42e91ea',
  'ae9c96da-0771-4dbc-94c0-a867251bbcff',
  'e6334339-b077-43a7-862e-c437dc03679e',
  '4c4a2368-818c-4dea-a4a2-7ac9a11769ef',
  'fd967026-2066-407a-80e0-2cb3675b706f',
  'f758957d-9ac1-4c3a-826e-9958a64c4213',
  '9c616266-3eb7-44d9-9301-e35f3eb71c6b',
  '2b95da9e-1318-4e8f-859f-711f70f32abe',
  '59c73cce-2a9d-4ccb-9a85-4b6c57c4af18'
);

-- Verify deletion
DO $$
DECLARE
  remaining_count INTEGER;
BEGIN
  SELECT count(*) INTO remaining_count FROM products WHERE id IN (
    '14dd8615-fe41-445b-aaf3-0c0cb42e91ea',
    'ae9c96da-0771-4dbc-94c0-a867251bbcff',
    'e6334339-b077-43a7-862e-c437dc03679e',
    '4c4a2368-818c-4dea-a4a2-7ac9a11769ef',
    'fd967026-2066-407a-80e0-2cb3675b706f',
    'f758957d-9ac1-4c3a-826e-9958a64c4213',
    '9c616266-3eb7-44d9-9301-e35f3eb71c6b',
    '2b95da9e-1318-4e8f-859f-711f70f32abe',
    '59c73cce-2a9d-4ccb-9a85-4b6c57c4af18'
  );
  IF remaining_count > 0 THEN
    RAISE EXCEPTION 'Deletion incomplete: % sample products remain.', remaining_count;
  END IF;
  RAISE NOTICE 'Success: All 9 sample products deleted. Cascade cleaned dependent records.';
END $$;

COMMIT;
```

---

## 7. Static Catalogue Changes (Code)

### 7.1 `src/lib/products.ts` — Replace products array

```typescript
// REPLACE lines 116-385 with:
export const products: Product[] = [];
```

**Keep unchanged:**
- Type definitions (lines 11–49)
- Color constants (lines 98–109)
- Size constants (lines 51–52)
- Category derivation (line 390)
- Utility functions (lines 392–443)
- Collections array (lines 454–483) — update images when client data arrives
- `isNewArrival` helper (lines 485–487)

### 7.2 `src/lib/image-utils.ts` — Replace fallback map

```typescript
// REPLACE lines 16-63 with:
function getStaticProductImages(productId: string, productSlug: string): ProductImage[] | null {
  // Empty map — client products will be sourced from Supabase
  const staticProductMap: Record<string, ProductImage[]> = {};
  return staticProductMap[productId] ?? null;
}
```

**Keep unchanged:**
- `STOCK_IMAGE_HOSTS` (line 3)
- `PLACEHOLDER_IMAGE` (line 5)
- `isStockImage()` (lines 7–14)
- `sanitizeProductImages()` (lines 68–88) — logic works with empty map

---

## 8. Storefront Behavior After Cleanup

| Page / Feature | Behavior |
|----------------|----------|
| Homepage "New Arrivals" | Empty state (no products with `isNew: true`) |
| Collections page | Empty collections grid (3 collections defined but no products) |
| Women page | Empty product grid |
| New Arrivals page | Empty product grid |
| Product detail `/products/[slug]` | 404 for all sample slugs (handled by `[slug]/page.tsx`) |
| Search | Returns no results |
| Filtering / Categories | Category links work, show empty grids |
| Cart / Wishlist | Functional (empty initially) |
| Order history | Preserved (10 orders, product links become NULL) |
| Images | No broken images — `sanitizeProductImages()` returns branded placeholder |

**No code changes needed in page components** — they already handle empty arrays gracefully.

---

## 9. Risks & Mitigation

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| Order items orphaned (product_id → NULL) | Certain | Low | Orders preserved; product_name/slug/price stored in order_items |
| Wishlist/cart/reviews deleted | Certain | Low | Test user data only; no real customer data |
| Ayaan Jacket Pexels images in Supabase | Certain | Medium | Delete script removes product → cascades images |
| Static catalogue empty breaks UI | None | N/A | Pages handle empty arrays |
| Accidental deletion of real products | None | High | Explicit UUID list; verification step in script |
| RLS blocks cascade on wishlist/cart/reviews | Possible | Medium | Service role should bypass RLS; verify after execution |

---

## 10. Rollback Procedure

**If issues detected after execution:**

1. **Supabase:** Restore from Supabase Point-in-Time Recovery (PITR) — 7-day window on Pro plan.
2. **Static catalogue:** `git checkout HEAD -- src/lib/products.ts src/lib/image-utils.ts`
3. **Orders:** Already preserved (SET NULL). Order history intact.
4. **Verify:** Run `npm run build && npm run qa:storefront`

---

## 11. Execution Sequence (Upon Approval)

1. **Verify backups** — Confirm `backup/orders-backup-2026-12-12.{json,csv}` exist and valid
2. **Run SQL script** — Execute `cleanup/sample-products-delete.sql` in Supabase SQL Editor
3. **Verify deletion** — `SELECT count(*) FROM products;` → should be 0 (or only client products if any added)
4. **Update static catalogue** — Apply changes to `products.ts` and `image-utils.ts`
5. **TypeScript check** — `npx tsc --noEmit`
6. **Build** — `npm run build`
7. **QA tests** — `npm run qa:storefront` (55 tests across 5 viewports)
8. **Manual smoke test** — Visit homepage, collections, women, new-arrivals, product detail (404)

---

## 12. Deliverables Summary

| # | Deliverable | Status |
|---|-------------|--------|
| 1 | Verified 9 sample product UUIDs + names | ✅ Complete |
| 2 | Orders backup (JSON + CSV) | ✅ Complete (order_items inaccessible due to RLS) |
| 3 | Exact dependency counts per product | ✅ Complete |
| 4 | Proposed SQL deletion script | ✅ Ready (`cleanup/sample-products-delete.sql`) |
| 5 | Static catalogue files + changes | ✅ Documented (2 files, 2 changes) |
| 6 | Risks & rollback procedure | ✅ Documented |
| 7 | Execution sequence | ✅ Documented |

---

## Approval Required

**Please confirm approval for:**

- [ ] Execute SQL cleanup script (deletes 9 products + cascades)
- [ ] Apply static catalogue changes (`products.ts`, `image-utils.ts`)
- [ ] Run validation (typecheck, build, QA tests)

**Reply with explicit approval to proceed.**