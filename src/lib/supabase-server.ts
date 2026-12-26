/**
 * Supabase server client.
 */
import { createClient } from '@supabase/supabase-js';
import { getSupabasePublicConfig } from './supabase-env';

const { url: supabaseUrl, anonKey: supabaseAnonKey } = getSupabasePublicConfig();

export function createSupabaseServerClient(accessToken?: string) {
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    global: {
      fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }),
      headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
    },
  });
}
