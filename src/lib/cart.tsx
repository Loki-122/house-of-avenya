'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useReducer, type ReactNode } from 'react';
import { shippingFor } from './format';
import {
  clearStoredCart,
  lineKey,
  readCart,
  writeCart,
  type CartItem,
} from './cart-storage';
import { supabase } from '@/lib/supabase';
import {
  loadCartFromSupabase,
  upsertCartItem,
  updateCartItemQuantity,
  deleteCartItem,
  clearCartFromSupabase,
  syncLocalToSupabase,
} from './cart-sync';

export type { CartItem };

export type AddToCartInput = Omit<CartItem, 'quantity'> & { quantity?: number };

type CartAction =
  | { type: 'hydrate'; items: CartItem[] }
  | { type: 'add'; item: CartItem }
  | { type: 'setQuantity'; key: string; quantity: number }
  | { type: 'remove'; key: string }
  | { type: 'clear' };

export const MAX_LINE_QUANTITY = 10;

function clampQuantity(quantity: number, maxQuantity: number): number {
  if (!Number.isFinite(quantity) || !Number.isFinite(maxQuantity) || maxQuantity <= 0) {
    return 0;
  }
  const ceiling = Math.min(MAX_LINE_QUANTITY, Math.floor(maxQuantity));
  if (ceiling < 1) return 0;
  return Math.min(Math.max(1, Math.floor(quantity)), ceiling);
}

function cartReducer(state: CartItem[], action: CartAction): CartItem[] {
  switch (action.type) {
    case 'hydrate':
      return action.items;

    case 'add': {
      const key = lineKey(action.item.productId, action.item.size, action.item.color);
      const existing = state.find(
        (line) => lineKey(line.productId, line.size, line.color) === key,
      );
      const addedQuantity = clampQuantity(action.item.quantity, action.item.maxQuantity);
      if (addedQuantity <= 0) {
        return existing
          ? state.filter((line) => lineKey(line.productId, line.size, line.color) !== key)
          : state;
      }

      if (!existing) {
        return [...state, { ...action.item, quantity: addedQuantity }];
      }

      return state.map((line) =>
        lineKey(line.productId, line.size, line.color) === key
          ? { ...line, quantity: clampQuantity(line.quantity + addedQuantity, line.maxQuantity) }
          : line,
      );
    }

    case 'setQuantity': {
      if (action.quantity <= 0) {
        return state.filter((line) => lineKey(line.productId, line.size, line.color) !== action.key);
      }

      return state.flatMap((line) => {
        if (lineKey(line.productId, line.size, line.color) !== action.key) return [line];
        const clamped = clampQuantity(action.quantity, line.maxQuantity);
        return clamped > 0 ? [{ ...line, quantity: clamped }] : [];
      });
    }

    case 'remove':
      return state.filter((line) => lineKey(line.productId, line.size, line.color) !== action.key);

    case 'clear':
      return [];

    default:
      return state;
  }
}

export type CartContextValue = {
  items: CartItem[];
  itemCount: number;
  subtotal: number;
  shipping: number;
  total: number;
  isOpen: boolean;
  isHydrated: boolean;
  addItem: (input: AddToCartInput) => Promise<void>;
  setQuantity: (productId: string, size: string | null, color: string | null, quantity: number) => Promise<void>;
  removeItem: (productId: string, size: string | null, color: string | null) => Promise<void>;
  clearCart: () => Promise<void>;
  openCart: () => void;
  closeCart: () => void;
};

const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, dispatch] = useReducer(cartReducer, []);
  const [isOpen, setIsOpen] = useState(false);
  const [isHydrated, setIsHydrated] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);

  // Ref keeps the latest userId available synchronously inside async callbacks.
  // React may batch setUserId, so state can lag — the ref never does.
  const userIdRef = useRef<string | null>(null);
  const itemsRef = useRef<CartItem[]>([]);
  const syncGenerationRef = useRef(0);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

   // Single initialization + auth state handling.
   //
   // Supabase's onAuthStateChange fires synchronously on subscription with the
   // current session (if any). This is the single source of truth for auth
   // state — we deliberately do NOT call getSession() separately because it
   // races with session hydration: on a fresh page load after refresh, the
   // session may not be available yet when getSession() resolves, while
   // onAuthStateChange's initial fire reliably carries the real session.
   //
   // Previously, an init() effect called getSession() and a separate
   // onAuthStateChange effect skipped its initial fire with isInitialFire.
   // If getSession() resolved first (returning null during hydration), the
   // cart was set to empty localStorage. The real session in the skipped
   // onAuthStateChange initial fire was then never processed.
   useEffect(() => {
     let active = true;

     const {
       data: { subscription },
     } = supabase.auth.onAuthStateChange(async (_event, session) => {
       if (!active) return;
       const generation = ++syncGenerationRef.current;

       if (session?.user) {
         const newUserId = session.user.id;
         userIdRef.current = newUserId;
         setUserId(newUserId);

         try {
           await syncLocalToSupabase(newUserId);
         } catch {
           // Preserve guest cart on sync failure.
         }
         try {
           const dbItems = await loadCartFromSupabase(newUserId);
           if (active && generation === syncGenerationRef.current) dispatch({ type: 'hydrate', items: dbItems });
         } catch {
           // Keep existing cart state if Supabase load fails.
         }
       } else {
         userIdRef.current = null;
         setUserId(null);
         if (active && generation === syncGenerationRef.current) dispatch({ type: 'hydrate', items: readCart() });
       }

       if (active && generation === syncGenerationRef.current) setIsHydrated(true);
     });

     return () => {
       active = false;
       subscription.unsubscribe();
     };
   }, []);

  // Write to localStorage for guests whenever items change.
  // Authenticated users sync to Supabase instead.
  useEffect(() => {
    if (!isHydrated || userId) return;
    writeCart(items);
  }, [items, isHydrated, userId]);

  const addItem = useCallback(async (input: AddToCartInput) => {
    if (!Number.isFinite(input.maxQuantity) || input.maxQuantity <= 0) {
      throw new Error('This item is sold out.');
    }
    const currentUserId = userIdRef.current;
    const item: CartItem = {
      ...input,
      quantity: clampQuantity(input.quantity ?? 1, input.maxQuantity),
    };
    if (item.quantity <= 0) {
      throw new Error('This item is sold out.');
    }

    try {
      if (currentUserId) {
        await upsertCartItem(currentUserId, item);
      }
      dispatch({ type: 'add', item });
    } catch (err) {
      // Reconcile with persisted state instead of leaving stale UI.
      if (currentUserId) {
        try {
          const dbItems = await loadCartFromSupabase(currentUserId);
          dispatch({ type: 'hydrate', items: dbItems });
        } catch {
          // Keep current state if reconciliation fails.
        }
      } else {
        dispatch({ type: 'hydrate', items: readCart() });
      }
      throw err;
    }
  }, []);

  const setQuantity = useCallback(
    async (productId: string, size: string | null, color: string | null, quantity: number) => {
      const currentUserId = userIdRef.current;
      const line = itemsRef.current.find(
        (item) => lineKey(item.productId, item.size, item.color) === lineKey(productId, size, color),
      );
      const effectiveQuantity = quantity > 0 && line
        ? clampQuantity(quantity, line.maxQuantity)
        : quantity;
      try {
        if (currentUserId) {
          await updateCartItemQuantity(currentUserId, productId, size, color, effectiveQuantity, line?.maxQuantity);
        }
        dispatch({ type: 'setQuantity', key: lineKey(productId, size, color), quantity: effectiveQuantity });
      } catch (err) {
        if (currentUserId) {
          try {
            const dbItems = await loadCartFromSupabase(currentUserId);
            dispatch({ type: 'hydrate', items: dbItems });
          } catch {
            // keep state
          }
        } else {
          dispatch({ type: 'hydrate', items: readCart() });
        }
        throw err;
      }
    },
    [],
  );

  const removeItem = useCallback(
    async (productId: string, size: string | null, color: string | null) => {
      const currentUserId = userIdRef.current;
      try {
        if (currentUserId) {
          await deleteCartItem(currentUserId, productId, size, color);
        }
        dispatch({ type: 'remove', key: lineKey(productId, size, color) });
      } catch (err) {
        if (currentUserId) {
          try {
            const dbItems = await loadCartFromSupabase(currentUserId);
            dispatch({ type: 'hydrate', items: dbItems });
          } catch {
            // keep state
          }
        } else {
          dispatch({ type: 'hydrate', items: readCart() });
        }
        throw err;
      }
    },
    [],
  );

  const clearCart = useCallback(async () => {
    const currentUserId = userIdRef.current;
    try {
      if (currentUserId) {
        await clearCartFromSupabase(currentUserId);
      } else {
        clearStoredCart();
      }
      dispatch({ type: 'clear' });
    } catch (err) {
      if (currentUserId) {
        try {
          const dbItems = await loadCartFromSupabase(currentUserId);
          dispatch({ type: 'hydrate', items: dbItems });
        } catch {
          // keep state
        }
      } else {
        dispatch({ type: 'hydrate', items: readCart() });
      }
      throw err;
    }
  }, []);

  const openCart = useCallback(() => setIsOpen(true), []);
  const closeCart = useCallback(() => setIsOpen(false), []);

  const value = useMemo<CartContextValue>(() => {
    const itemCount = items.reduce((total, line) => total + line.quantity, 0);
    const subtotal = items.reduce((total, line) => total + line.price * line.quantity, 0);
    const shipping = shippingFor(subtotal);

    return {
      items,
      itemCount,
      subtotal,
      shipping,
      total: subtotal + shipping,
      isOpen,
      isHydrated,
      addItem,
      setQuantity,
      removeItem,
      clearCart,
      openCart,
      closeCart,
    };
  }, [items, isOpen, isHydrated, addItem, setQuantity, removeItem, clearCart, openCart, closeCart]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const context = useContext(CartContext);
  if (!context) throw new Error('useCart must be used inside a <CartProvider>.');
  return context;
}
