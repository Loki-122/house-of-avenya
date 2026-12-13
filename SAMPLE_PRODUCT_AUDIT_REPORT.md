# HOUSE OF AVENYA — Sample Product Audit Report (Phase 3A)

**Date:** 2026-12-12  
**Scope:** Audit only — no deletions or modifications performed  
**Environment:** Production Supabase (fyfbxtzjvjzmbzprubiy.supabase.co)

---

## Executive Summary

The database contains **9 products** seeded from migration `20261005000001_seed_data.sql` (explicitly labeled "9 sample products from the frontend catalogue"). These 9 products exist in both:
- **Supabase `products` table** (9 rows, UUID primary keys)
- **Static catalogue** `src/lib/products.ts` (9 products, stable IDs `avn-1001`–`avn-1009`)

All 9 products appear to be **sample/demo data** — no genuine client products are present in the database.

---

## 1. Supabase Products Table — Complete Inventory

| # | Product ID (UUID) | Stable ID | Slug | Name | Category | Price (₹) | Compare At | Stock | Featured | New |
|---|-------------------|-----------|------|------|----------|-----------|------------|-------|----------|-----|
| 1 | `14dd8615-fe41-445b-aaf3-0c0cb42e91ea` | avn-1001 | aarvi-silk-saree | Aarvi Silk Saree | Silk Sarees | 18,900 | 22,500 | 12 | ✅ | ✅ |
| 2 | `ae9c96da-0771-4dbc-94c0-a867251bbcff` | avn-1002 | meher-embroidered-kurta-set | Meher Embroidered Kurta Set | Kurta Sets | 12,500 | — | 18 | ✅ | ✅ |
| 3 | `e6334339-b077-43a7-862e-c437dc03679e` | avn-1003 | ira-draped-co-ord | Ira Draped Co-ord | Contemporary Fusion | 9,800 | — | 24 | ❌ | ✅ |
| 4 | `4c4a2368-818c-4dea-a4a2-7ac9a11769ef` | avn-1004 | zara-banarasi-jacket | Zara Banarasi Jacket | Jackets | 14,200 | 16,900 | 7 | ✅ | ✅ |
| 5 | `fd967026-2066-407a-80e0-2cb3675b706f` | avn-1005 | rhea-embroidered-lehenga | Rhea Embroidered Lehenga | Lehengas | 34,000 | 42,000 | 4 | ✅ | ✅ |
| 6 | `f758957d-9ac1-4c3a-826e-9958a64c4213` | avn-1006 | kaveri-organza-saree | Kaveri Organza Saree | Silk Sarees | 16,400 | — | 15 | ❌ | ✅ |
| 7 | `9c616266-3eb7-44d9-9301-e35f3eb71c6b` | avn-1007 | naina-zardozi-kurta | Naina Zardozi Kurta | Kurtas | 8,950 | — | 3 | ❌ | ❌ |
| 8 | `2b95da9e-1318-4e8f-859f-711f70f32abe` | avn-1008 | tara-banarasi-dupatta | Tara Banarasi Dupatta | Dupattas | 6,400 | — | 0 | ❌ | ❌ |
| 9 | `59c73cce-2a9d-4ccb-9a85-4b6c57c4af18` | avn-1009 | ayaan-handloom-cotton-jacket | Ayaan Handloom Jacket | Jackets | 11,200 | — | 2 | ❌ | ❌ |

**Assessment:** All 9 are sample products from the seed migration. No client products exist.

---

## 2. Static Catalogue (`src/lib/products.ts`) — Complete Inventory

| Stable ID | Slug | Name | Category | Price (₹) | Images Source |
|-----------|------|------|----------|-----------|---------------|
| avn-1001 | aarvi-silk-saree | Aarvi Silk Saree | Silk Sarees | 18,900 | `/products/product-01.jpeg` (rotating) |
| avn-1002 | meher-embroidered-kurta-set | Meher Embroidered Kurta Set | Kurta Sets | 12,500 | `/products/product-02.jpeg` (rotating) |
| avn-1003 | ira-draped-co-ord | Ira Draped Co-ord | Contemporary Fusion | 9,800 | `/products/product-03.jpeg` (rotating) |
| avn-1004 | zara-banarasi-jacket | Zara Banarasi Jacket | Jackets | 14,200 | `/products/product-04.jpeg` (rotating) |
| avn-1005 | rhea-embroidered-lehenga | Rhea Embroidered Lehenga | Lehengas | 34,000 | `/products/product-05.jpeg` (rotating) |
| avn-1006 | kaveri-organza-saree | Kaveri Organza Saree | Silk Sarees | 16,400 | `/products/product-06.jpeg` (rotating) |
| avn-1007 | naina-zardozi-kurta | Naina Zardozi Kurta | Kurtas | 8,950 | `/products/product-07.jpeg` (rotating) |
| avn-1008 | tara-banarasi-dupatta | Tara Banarasi Dupatta | Dupattas | 6,400 | `/products/product-08.jpeg` (rotating) |
| avn-1009 | ayaan-handloom-cotton-jacket | Ayaan Handloom Jacket | Jackets | 11,200 | **Client shoot** (`/images/client-shoot/shoot3/_TSS1736-full.webp`, `_TSS1813-full.webp`) |

**Note:** The static catalogue uses stable IDs (`avn-1001`–`avn-1009`) while Supabase uses UUIDs. The `sanitizeProductImages()` utility maps by stable ID.

---

## 3. Dependency Analysis — Related Records

### 3.1 Product Images (`product_images` — 27 rows)

| Product | Count | Image Sources |
|---------|-------|---------------|
| All except Ayaan | 3 each (24 total) | `/products/product-01.jpeg` through `/products/product-08.jpeg` (rotating carousel) |
| Ayaan Handloom Jacket | 3 | **Pexels URLs** (stock photography):<br>`https://images.pexels.com/photos/28382914/...`<br>`https://images.pexels.com/photos/12725952/...` |

**Action needed:** Ayaan images must be replaced with client photography (already done in static catalogue; Supabase needs update).

### 3.2 Product Colors (`product_colors` — 23 rows)

All 9 products have 1–3 colors defined with hex values matching the static catalogue.

### 3.3 Product Sizes (`product_sizes` — 41 rows)

- Apparel products: XS, S, M, L, XL, XXL (6 sizes)
- Unstitched products: Free Size (1 size)
- Rhea Lehenga: XS–XL (5 sizes)

### 3.4 Product Variants / Inventory (`product_variants` — ~120 rows)

Every size/color combination has a variant row with `stock` and `sku` (format: `AVN-XXXX-Color-Size`). Total stock per product matches the `stock` field in the products table.

### 3.5 Product Details (`product_details` — 45 rows)

5 detail rows per product (Saree Length/Weave/Border/Occasion/Made In or equivalent).

### 3.6 Product Care (`product_care` — 27 rows)

3 care instructions per product.

### 3.7 Categories (`categories` — 7 rows)

| ID | Name | Slug | Display Order |
|----|------|------|---------------|
| 85cae800... | Silk Sarees | silk-sarees | 1 |
| bcbab062... | Kurta Sets | kurta-sets | 2 |
| d7e7dc94... | Contemporary Fusion | contemporary-fusion | 3 |
| 60b0082d... | Jackets | jackets | 4 |
| 94be388c... | Lehengas | lehengas | 5 |
| dd7af4e4... | Kurtas | kurtas | 6 |
| daedbee5... | Dupattas | dupattas | 7 |

---

## 4. Order / Transaction Dependencies (Critical)

### 4.1 Orders (`orders` — 10 rows)

All 10 orders belong to **a single test user**: `0d41aa01-b2db-4eb8-bfde-698c8cb54bb2`

| Order ID | Status | Total (₹) | Created | Inferred Products |
|----------|--------|-----------|---------|-------------------|
| 29c6fd76... | confirmed | 9,800 | 2026-10-24 | Ira Draped Co-ord (avn-1003) |
| 6a20bcc3... | pending | 18,900 | 2026-11-02 | Aarvi Silk Saree (avn-1001) |
| d2fd3823... | pending | 12,500 | 2026-11-05 | Meher Kurta Set (avn-1002) |
| a7c98f20... | pending | 18,900 | 2026-11-05 | Aarvi Silk Saree (avn-1001) |
| 61c95c8b... | pending | 32,800 | 2026-11-22 | 2× Kaveri Organza (avn-1006) |
| 6793d6fa... | pending | 16,400 | 2026-11-22 | Kaveri Organza (avn-1006) |
| ab20c273... | pending | 16,400 | 2026-11-22 | Kaveri Organza (avn-1006) |
| 38f72b40... | pending | 16,400 | 2026-11-22 | Kaveri Organza (avn-1006) |
| cd362a21... | pending | 16,400 | 2026-11-22 | Kaveri Organza (avn-1006) |
| 561f6116... | pending | 16,400 | 2026-11-22 | Kaveri Organza (avn-1006) |

### 4.2 Order Items (`order_items`)

**RLS blocks read access** (requires `GRANT SELECT ON public.order_items TO service_role`). However, order totals confirm references to products avn-1001, avn-1002, avn-1003, avn-1006.

**Constraint:** `order_items.product_id` has `ON DELETE SET NULL` — deleting a product would orphan order items (product_id becomes NULL, but product_name/slug/category/price/quantity preserved).

### 4.3 Wishlist (`wishlist`)

RLS blocks read. Likely contains test user entries referencing sample products.

### 4.4 Cart Items (`cart_items`)

RLS blocks read. Likely contains test user entries referencing sample products.

### 4.5 Reviews (`reviews`)

RLS blocks read. `product_id` has `ON DELETE CASCADE` — deleting a product would delete its reviews.

---

## 5. Hardcoded References in Codebase

### 5.1 Static Catalogue (`src/lib/products.ts`)
- All 9 products hardcoded with stable IDs `avn-1001`–`avn-1009`
- `collections` array references client-shoot images (not product images)
- `PRODUCT_PHOTOS` array uses `/products/product-01.jpeg` through `/products/product-08.jpeg`

### 5.2 Image Sanitization (`src/lib/image-utils.ts`)
- `PRODUCT_IMAGE_FALLBACKS` map by stable ID (`avn-1001`–`avn-1009`)
- Falls back to `/avenya-gold-logo-png.png` for unknown products

### 5.3 Supabase Mapping (`src/lib/supabase-products.ts`)
- Maps Supabase UUID products to static catalogue shape
- Uses `sanitizeProductImages()` to filter Pexels/Unsplash URLs

### 5.4 Pages Using Product Data
- `/products/[slug]` — dynamic route, uses `getProductBySlug`
- `/collections`, `/women`, `/new-arrivals` — use static catalogue or Supabase
- Homepage "New Arrivals" — hardcoded to first 4 products in static array

---

## 6. Sample vs. Genuine Client Product Classification

| Product | Source | Sample/Demo? | Evidence |
|---------|--------|--------------|----------|
| All 9 Supabase products | Seed migration `20261005000001_seed_data.sql` | **YES** | Migration comment: "seeds the 9 sample products" |
| All 9 static products | `src/lib/products.ts` | **YES** | Matches seed data exactly; stable IDs are synthetic |
| Ayaan Handloom Jacket images | Supabase: Pexels; Static: Client shoot | **MIXED** | Static catalogue updated; Supabase not yet |
| 10 Orders | Test user `0d41aa01...` | **YES** | Single test account, sequential test orders |
| Categories | Seed migration | **YES** | Generic category definitions |

**No genuine client products exist in the database.**

---

## 7. Foreign Key Constraints & Cascade Behavior

| Table | FK Column | References | On Delete |
|-------|-----------|------------|-----------|
| `product_images` | `product_id` | `products(id)` | **CASCADE** |
| `product_colors` | `product_id` | `products(id)` | **CASCADE** |
| `product_sizes` | `product_id` | `products(id)` | **CASCADE** |
| `product_variants` | `product_id` | `products(id)` | **CASCADE** |
| `product_variants` | `size_id` | `product_sizes(id)` | SET NULL |
| `product_variants` | `color_id` | `product_colors(id)` | SET NULL |
| `product_details` | `product_id` | `products(id)` | **CASCADE** |
| `product_care` | `product_id` | `products(id)` | **CASCADE** |
| `wishlist` | `product_id` | `products(id)` | **CASCADE** |
| `cart_items` | `product_id` | `products(id)` | **CASCADE** |
| `cart_items` | `size_id` | `product_sizes(id)` | SET NULL |
| `cart_items` | `color_id` | `product_colors(id)` | SET NULL |
| `order_items` | `product_id` | `products(id)` | **SET NULL** |
| `reviews` | `product_id` | `products(id)` | **CASCADE** |

**Critical implication:** Deleting a product will cascade-delete all its images, colors, sizes, variants, details, care, wishlist entries, cart items, and reviews. Order items will be orphaned (product_id → NULL).

---

## 8. Recommended Cleanup Actions

| Product | Action | Rationale | Dependencies to Resolve First |
|---------|--------|-----------|-------------------------------|
| **All 9 Supabase products** | **DELETE** (after approval) | All are seeded sample data; no genuine client products | 1. Archive/export 10 orders for record-keeping<br>2. Decide: keep order history (SET NULL) or delete orders too<br>3. Clear wishlist/cart for test user |
| **Ayaan Handloom Jacket images (Supabase)** | **UPDATE** to client shoot URLs | Currently uses Pexels stock photos | Replace 3 Pexels URLs with `/images/client-shoot/shoot3/_TSS1736-full.webp`, `_TSS1813-full.webp` |
| **Static catalogue (`src/lib/products.ts`)** | **REPLACE** with client catalogue | Currently mirrors seed data | New client product data required |
| **Image fallbacks (`src/lib/image-utils.ts`)** | **UPDATE** `PRODUCT_IMAGE_FALLBACKS` | Maps by stable ID `avn-XXXX` | New stable ID scheme for client products |
| **Categories** | **RETAIN** (7 categories) | Generic, reusable for client catalogue | No action needed |
| **Test user orders** | **ARCHIVE** (export to CSV/JSON) | 10 orders from single test user | Export before product deletion |
| **Test user wishlist/cart** | **CLEAR** | Test data only | Delete rows for user `0d41aa01...` |

---

## 9. Proposed Cleanup Sequence (Upon Approval)

1. **Export audit artifacts:** Orders, order_items, wishlist, cart_items for test user
2. **Clear test user data:** `DELETE FROM wishlist WHERE user_id = '...'`; `DELETE FROM cart_items WHERE user_id = '...'`
3. **Update Ayaan images in Supabase:** Replace 3 Pexels URLs with client shoot URLs
4. **Delete sample products:** `DELETE FROM products WHERE id IN (9 UUIDs)` — cascades to images, colors, sizes, variants, details, care, reviews
5. **Verify order_items:** Confirm `product_id` → NULL, order history preserved
6. **Replace static catalogue:** Update `src/lib/products.ts` with client product data
7. **Update image fallbacks:** New `PRODUCT_IMAGE_FALLBACKS` mapping for client stable IDs
8. **Run typecheck + build + QA:** Verify no broken references

---

## 10. Files Requiring Updates After Cleanup

| File | Change Type |
|------|-------------|
| `src/lib/products.ts` | Replace entire `products[]` array + `collections[]` |
| `src/lib/image-utils.ts` | Update `PRODUCT_IMAGE_FALLBACKS` object |
| `src/lib/supabase-products.ts` | No change (maps dynamically) |
| `supabase/migrations/` | New migration for client seed data (Phase 3B) |

---

## Approval Request

**Please confirm:**  
☐ Approve deletion of all 9 sample products from Supabase  
☐ Approve archival of 10 test orders (export before deletion)  
☐ Approve clearing test user wishlist/cart  
☐ Approve replacement of static catalogue with client data (Phase 3B)  
☐ Approve Ayaan Handloom Jacket image update in Supabase (can do now)

**Reply with approvals or questions.** No actions will be taken until explicit approval.