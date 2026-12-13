/**
 * Supabase cart synchronization — the server-side backend for authenticated carts.
 */
import { supabase } from '@/lib/supabase';
import { lineKey, readCart, clearStoredCart, type CartItem } from './cart-storage';

const MAX_RETRIES = 3;
const RETRY_BASE_MS = 200;

async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < MAX_RETRIES - 1) {
        await new Promise((r) => setTimeout(r, RETRY_BASE_MS * Math.pow(2, attempt)));
      }
    }
  }
  throw lastErr;
}

export async function loadCartFromSupabase(userId: string): Promise<CartItem[]> {
  return withRetry(async () => {
    const { data, error } = await supabase
      .from('cart_items')
      .select('data, quantity')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) throw new Error(`Failed to load cart from Supabase: ${error.message}`);

    return (data ?? []).map((row: { data: unknown; quantity: number }) => {
      const rawData = row.data ?? {};
      const item = (typeof rawData === 'string' ? JSON.parse(rawData) : rawData) as CartItem;
      return { ...item, quantity: row.quantity };
    });
  });
}

export async function upsertCartItem(userId: string, item: CartItem): Promise<void> {
  return withRetry(async () => {
    const key = lineKey(item.productId, item.size, item.color);

    const { data: existing, error: checkError } = await supabase
      .from('cart_items')
      .select('quantity')
      .eq('user_id', userId)
      .eq('line_key', key)
      .maybeSingle();

    if (checkError) throw new Error(`Failed to check cart item: ${checkError.message}`);

    if (existing) {
      const { error } = await supabase
        .from('cart_items')
        .update({ quantity: existing.quantity + item.quantity, data: item })
        .eq('user_id', userId)
        .eq('line_key', key);
      if (error) throw new Error(`Failed to update cart item: ${error.message}`);
    } else {
      const { error } = await supabase.from('cart_items').insert({
        user_id: userId,
        line_key: key,
        product_id: item.productId,
        quantity: item.quantity,
        data: item,
      });
      if (error) throw new Error(`Failed to add cart item: ${error.message}`);
    }
  });
}

export async function updateCartItemQuantity(
  userId: string,
  productId: string,
  size: string | null,
  color: string | null,
  quantity: number,
): Promise<void> {
  return withRetry(async () => {
    const key = lineKey(productId, size, color);
    if (quantity <= 0) {
      const { error } = await supabase.from('cart_items').delete().eq('user_id', userId).eq('line_key', key);
      if (error) throw new Error(`Failed to remove cart item: ${error.message}`);
    } else {
      const { error } = await supabase
        .from('cart_items')
        .update({ quantity })
        .eq('user_id', userId)
        .eq('line_key', key);
      if (error) throw new Error(`Failed to update quantity: ${error.message}`);
    }
  });
}

export async function deleteCartItem(
  userId: string,
  productId: string,
  size: string | null,
  color: string | null,
): Promise<void> {
  return withRetry(async () => {
    const key = lineKey(productId, size, color);
    const { error } = await supabase.from('cart_items').delete().eq('user_id', userId).eq('line_key', key);
    if (error) throw new Error(`Failed to remove cart item: ${error.message}`);
  });
}

export async function clearCartFromSupabase(userId: string): Promise<void> {
  return withRetry(async () => {
    const { error } = await supabase.from('cart_items').delete().eq('user_id', userId);
    if (error) throw new Error(`Failed to clear cart: ${error.message}`);
  });
}

export async function syncLocalToSupabase(userId: string): Promise<void> {
  const localItems = readCart();
  if (localItems.length === 0) return;
  for (const item of localItems) {
    await upsertCartItem(userId, item);
  }
  clearStoredCart();
}