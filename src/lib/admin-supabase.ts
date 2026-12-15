import { createClient } from '@supabase/supabase-js';

const ADMIN_AUTH_STORAGE_KEY = 'avenya-admin-auth';

function getSupabaseConfig(): { url: string; anonKey: string } {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error(
      'Missing Supabase environment variables. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.',
    );
  }
  return { url, anonKey };
}

const { url: supabaseUrl, anonKey: supabaseAnonKey } = getSupabaseConfig();

const memoryStorage = (() => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
})();

type AdminSupabaseClient = ReturnType<typeof createClient>;
type BrowserGlobal = typeof globalThis & {
  __avenyaAdminSupabase?: AdminSupabaseClient;
};

function createAdminSupabaseClient(): AdminSupabaseClient {
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      storageKey: ADMIN_AUTH_STORAGE_KEY,
      storage: memoryStorage,
    },
  });
}

function getAdminSupabaseClient(): AdminSupabaseClient {
  if (typeof window === 'undefined') {
    return createAdminSupabaseClient();
  }

  const browserGlobal = globalThis as BrowserGlobal;
  if (!browserGlobal.__avenyaAdminSupabase) {
    browserGlobal.__avenyaAdminSupabase = createAdminSupabaseClient();
  }
  return browserGlobal.__avenyaAdminSupabase;
}

export const adminSupabase = getAdminSupabaseClient();
