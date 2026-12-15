/**
 * Customer authentication and authorization.
 *
 * Model:
 *   1. Supabase Auth (auth.users) is the identity — email/password
 *      sign-in happens in the browser with the publishable anon key.
 *   2. A same-origin server endpoint stores the access token in an
 *      HttpOnly cookie so the server can see the session on customer requests.
 *   3. On the server, the token is verified directly against
 *      Supabase Auth, and the caller's `profiles.role` is read under
 *      that user's Row Level Security context.
 *
 * The server-side check is the authority. Authorization is never
 * decided client-side.
 */

import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { CUSTOMER_SESSION_COOKIE } from './customer-cookie';
import { verifySupabaseAccessToken } from './supabase-session';

export type CustomerSession = {
  user: {
    id: string;
    email: string | null;
  };
  profile: {
    id: string;
    email: string;
    full_name: string | null;
    phone: string | null;
    role: string;
  };
};

async function readCustomerSessionToken(): Promise<string | null> {
  const cookieStore = await cookies();
  return cookieStore.get(CUSTOMER_SESSION_COOKIE)?.value ?? null;
}

/**
 * Check if a profile has admin role.
 */
function isAdminProfile(profile: CustomerSession['profile']): boolean {
  return profile.role === 'admin';
}

export async function getCustomerSession(): Promise<CustomerSession | null> {
  const session = await getCustomerSessionWithToken();
  return session ? { user: session.user, profile: session.profile } : null;
}

/**
 * Variant of getCustomerSession that also returns the raw access token.
 *
 * The token is needed by checkout route handlers and any other server-side
 * code that must query Supabase with the caller's own JWT so Row Level
 * Security resolves auth.uid() to the signed-in customer. Without it the
 * server client runs as `anon`, where auth.uid() is NULL and every
 * `auth.uid() = …` policy evaluates to false.
 *
 * The token is never written to the response body or logs.
 */
export async function getCustomerSessionWithToken(): Promise<
  (CustomerSession & { accessToken: string }) | null
> {
  const accessToken = await readCustomerSessionToken();
  if (!accessToken) return null;

  const verified = await verifySupabaseAccessToken(accessToken);
  if (!verified) return null;

  // Admin users must never be treated as customer accounts.
  if (isAdminProfile(verified.profile)) {
    return null;
  }

  return {
    user: verified.user,
    profile: verified.profile,
    accessToken,
  };
}

/**
 * Gate for every customer account page. Redirects to the login
 * page when the visitor is signed out, holds an invalid token,
 * or is an admin (admins are never customer accounts).
 *
 * Returns the verified session including the raw access token,
 * so server-side data layers can query Supabase with the
 * caller's own JWT and have Row Level Security resolve
 * auth.uid() to the signed-in customer. The token is never
 * written to the response body or logs.
 */
export async function requireCustomer(): Promise<
  CustomerSession & { accessToken: string }
> {
  const session = await getCustomerSessionWithToken();
  if (!session) {
    redirect('/login');
  }
  return session;
}
