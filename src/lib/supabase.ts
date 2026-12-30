/**
 * Supabase browser client.
 *
 * Uses the anon key, so it is safe to bundle into client code. Row Level
 * Security policies on the database decide what this client can actually see
 * and touch — the key alone grants nothing.
 */
import { createClient } from '@supabase/supabase-js';
import { getSupabasePublicConfig } from './supabase-env';

const { url: supabaseUrl, anonKey: supabaseAnonKey } = getSupabasePublicConfig();

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    flowType: 'implicit',
  },
});