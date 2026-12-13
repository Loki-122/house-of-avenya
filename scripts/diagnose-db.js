import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';

dotenv.config({ path: '.env.local' });

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

async function diagnose() {
  console.log('=== DIAGNOSING KAVERI ORGANZA SAREE ===\n');

  // 1. Find the product
  const { data: product, error: prodErr } = await supabase
    .from('products')
    .select('*')
    .ilike('name', '%kaveri%')
    .single();

  if (prodErr) {
    console.error('Product error:', prodErr);
    return;
  }
  console.log('PRODUCT:', JSON.stringify(product, null, 2));

  const productId = product.id;

  // 2. product_sizes for this product
  const { data: sizes, error: sizesErr } = await supabase
    .from('product_sizes')
    .select('*')
    .eq('product_id', productId);
  console.log('\nPRODUCT_SIZES:', JSON.stringify(sizes, null, 2));

  // 3. product_colors for this product
  const { data: colors, error: colorsErr } = await supabase
    .from('product_colors')
    .select('*')
    .eq('product_id', productId);
  console.log('\nPRODUCT_COLORS:', JSON.stringify(colors, null, 2));

  // 4. product_variants for this product
  const { data: variants, error: variantsErr } = await supabase
    .from('product_variants')
    .select('*, product_sizes(name), product_colors(name)')
    .eq('product_id', productId);
  console.log('\nPRODUCT_VARIANTS:', JSON.stringify(variants, null, 2));

  // 5. cart_items for this product (any user)
  const { data: cartItems, error: cartErr } = await supabase
    .from('cart_items')
    .select('*')
    .eq('product_id', productId);
  console.log('\nCART_ITEMS:', JSON.stringify(cartItems, null, 2));

  // 6. Test the extraction logic
  if (cartItems && cartItems.length > 0) {
    for (const item of cartItems) {
      console.log('\n--- CART ITEM DATA ANALYSIS ---');
      console.log('data column:', item.data);
      console.log('typeof data:', typeof item.data);
      console.log('data constructor:', item.data?.constructor?.name);
      
      // Test extraction methods
      const method1 = item.data?.size;
      const method2 = item.data?.color;
      console.log('Direct .size:', method1);
      console.log('Direct .color:', method2);

      if (typeof item.data === 'string') {
        try {
          const parsed = JSON.parse(item.data);
          console.log('JSON.parse .size:', parsed.size);
          console.log('JSON.parse .color:', parsed.color);
        } catch (e) {
          console.log('JSON.parse failed:', e.message);
        }
      }
      
      // Test #>> '{}' equivalent in JS
      if (item.data && typeof item.data === 'object') {
        const jsonStr = JSON.stringify(item.data);
        console.log('JSONB as string:', jsonStr);
      }
    }
  }
}

diagnose().catch(console.error);