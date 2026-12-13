'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { supabase } from '@/lib/supabase';
import {
  createBrowserWishlistLock,
  createBrowserWishlistStorage,
  WISHLIST_STORAGE_KEY,
  WishlistSyncEngine,
  type WishlistDbError,
  type WishlistStore,
} from '@/lib/wishlist-sync';

export type WishlistContextValue = {
  ids: string[];
  count: number;
  isHydrated: boolean;
  isSaved: (productId: string) => boolean;
  toggle: (productId: string) => Promise<void>;
  remove: (productId: string) => Promise<void>;
  clear: () => Promise<void>;
  refresh: () => Promise<void>;
};

const WishlistContext = createContext<WishlistContextValue | null>(null);

function toWishlistError(error: {
  code?: string;
  message: string;
  details?: string | null;
}): WishlistDbError {
  return {
    code: error.code,
    message: error.message,
    details: error.details ?? undefined,
  };
}

function createSupabaseWishlistStore(): WishlistStore {
  return {
    async list(userId: string): Promise<string[]> {
      const { data, error } = await supabase
        .from('wishlist')
        .select('product_id')
        .eq('user_id', userId);

      if (error) {
        throw Object.assign(new Error(error.message), toWishlistError(error));
      }

      return (data ?? []).map((row) => row.product_id);
    },
    async insert(userId: string, productId: string): Promise<{ error: WishlistDbError | null }> {
      const { error } = await supabase.from('wishlist').insert({
        user_id: userId,
        product_id: productId,
      });
      return { error: error ? toWishlistError(error) : null };
    },
    async remove(userId: string, productId: string): Promise<{ error: WishlistDbError | null }> {
      const { error } = await supabase
        .from('wishlist')
        .delete()
        .eq('user_id', userId)
        .eq('product_id', productId);
      return { error: error ? toWishlistError(error) : null };
    },
    async clear(userId: string): Promise<{ error: WishlistDbError | null }> {
      const { error } = await supabase.from('wishlist').delete().eq('user_id', userId);
      return { error: error ? toWishlistError(error) : null };
    },
  };
}

export function WishlistProvider({ children }: { children: ReactNode }) {
  const [ids, setIds] = useState<string[]>([]);
  const [isHydrated, setIsHydrated] = useState(false);
  const engineRef = useRef<WishlistSyncEngine | null>(null);

  useEffect(() => {
    const engine = new WishlistSyncEngine({
      store: createSupabaseWishlistStore(),
      storage: createBrowserWishlistStorage(),
      lock: createBrowserWishlistLock(),
      onIdsChange: setIds,
      onHydratedChange: setIsHydrated,
      getSession: async () => {
        const { data } = await supabase.auth.getSession();
        return data.session?.user?.id ?? null;
      },
    });

    engineRef.current = engine;
    void engine.start();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      engine.handleIdentityChange(session?.user?.id ?? null);
    });

    const handleStorage = (event: StorageEvent) => {
      if (event.key === WISHLIST_STORAGE_KEY) engine.handleStorageChange();
    };

    const handleRetry = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        engine.retryPending();
      }
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener('online', handleRetry);
    document.addEventListener('visibilitychange', handleRetry);

    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('online', handleRetry);
      document.removeEventListener('visibilitychange', handleRetry);
      subscription.unsubscribe();
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  const toggle = useCallback(async (productId: string) => {
    if (!engineRef.current) throw new Error('Wishlist is not ready.');
    await engineRef.current.toggle(productId);
  }, []);

  const remove = useCallback(async (productId: string) => {
    if (!engineRef.current) throw new Error('Wishlist is not ready.');
    await engineRef.current.remove(productId);
  }, []);

  const clear = useCallback(async () => {
    if (!engineRef.current) throw new Error('Wishlist is not ready.');
    await engineRef.current.clear();
  }, []);

  const refresh = useCallback(async () => {
    if (!engineRef.current) throw new Error('Wishlist is not ready.');
    await engineRef.current.refresh();
  }, []);

  const value = useMemo<WishlistContextValue>(
    () => ({
      ids,
      count: ids.length,
      isHydrated,
      isSaved: (productId: string) => ids.includes(productId),
      toggle,
      remove,
      clear,
      refresh,
    }),
    [ids, isHydrated, toggle, remove, clear, refresh],
  );

  return <WishlistContext.Provider value={value}>{children}</WishlistContext.Provider>;
}

export function useWishlist(): WishlistContextValue {
  const context = useContext(WishlistContext);
  if (!context) throw new Error('useWishlist must be used inside a <WishlistProvider>.');
  return context;
}