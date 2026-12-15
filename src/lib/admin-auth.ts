/**
 * Admin authentication and authorization.
 *
 * Model:
 *   1. A same-origin server endpoint verifies submitted email/password
 *      credentials through Supabase Auth and checks the user's admin role.
 *   2. The endpoint stores a signed eight-hour absolute session in an
 *      HttpOnly cookie; browser refresh tokens remain in memory only.
 *   3. On the server, the token is verified directly against
 *      Supabase Auth, and the caller's `profiles.role` is read under
 *      that user's Row Level Security context.
 *
 * The server-side check is the authority. A browser can never grant
 * itself admin access: the role is read through RLS as the signed-in
 * user, and the migration makes the role column immutable through
 * the public API. The service role key is never used in the app.
 */
import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { ADMIN_SESSION_COOKIE } from './admin-cookie';
import { verifyAdminSessionCookieValueDetailed } from './admin-session-cookie';
import { verifySupabaseAccessTokenDetailed } from './supabase-session';

export type AdminSession = {
  expiresAt: number;
  user: {
    id: string;
    email: string | null;
  };
  profile: {
    id: string;
    email: string;
    full_name: string | null;
    role: string;
  };
};

/* ------------------------------------------------------------------ */
/* Cookie helper — server side (next/headers)                          */
/* ------------------------------------------------------------------ */

async function readAdminSessionToken(): Promise<string | null> {
  const cookieStore = await cookies();
  return cookieStore.get(ADMIN_SESSION_COOKIE)?.value ?? null;
}

function logAdminAuthFailure(reason: string): void {
  if (process.env.NODE_ENV !== 'production') {
    console.warn(`[admin-auth] rejected reason=${reason}`);
  }
}

/**
 * Internal helper that returns the admin session together with the
 * raw access token, or null when the visitor is signed out, holds
 * an invalid token, or has no profile row (fail closed).
 */
async function _getAdminSessionWithToken(): Promise<
  (AdminSession & { accessToken: string }) | null
> {
  const cookieValue = await readAdminSessionToken();
  if (!cookieValue) {
    logAdminAuthFailure('admin_cookie_missing');
    return null;
  }

  const cookieVerification =
    verifyAdminSessionCookieValueDetailed(cookieValue);
  if (!cookieVerification.session) {
    logAdminAuthFailure(cookieVerification.reason);
    return null;
  }
  const adminCookie = cookieVerification.session;

  const supabaseVerification = await verifySupabaseAccessTokenDetailed(
    adminCookie.accessToken,
  );
  if (!supabaseVerification.session) {
    logAdminAuthFailure(supabaseVerification.reason);
    return null;
  }
  const verified = supabaseVerification.session;
  if (verified.user.id !== adminCookie.userId) {
    logAdminAuthFailure('cookie_user_mismatch');
    return null;
  }

  return {
    expiresAt: adminCookie.expiresAt,
    user: verified.user,
    profile: {
      id: verified.profile.id,
      email: verified.profile.email,
      full_name: verified.profile.full_name,
      role: verified.profile.role,
    },
    accessToken: adminCookie.accessToken,
  };
}

/**
 * The current request's admin session, or null when the visitor is
 * signed out, holds an invalid token, or has no profile row
 * (fail closed). The role is included so callers can distinguish
 * "signed out" from "signed in as a customer".
 */
export async function getAdminSession(): Promise<AdminSession | null> {
  const session = await _getAdminSessionWithToken();
  return session
    ? {
        expiresAt: session.expiresAt,
        user: session.user,
        profile: session.profile,
      }
    : null;
}

/**
 * Gate for every /admin page. Redirects to the login page when the
 * visitor is signed out, and to the login page with an
 * access-denied notice when a signed-in customer (non-admin) tries
 * to enter. Returns the verified admin session for rendering.
 *
 * This runs in a Server Component before any admin content is
 * rendered — it is the authoritative protection, not a
 * client-side redirect.
 */
export async function requireAdmin(): Promise<AdminSession> {
  const session = await getAdminSession();

  if (!session) {
    redirect('/admin/login');
  }

  if (session.profile.role !== 'admin') {
    logAdminAuthFailure('profile_role_not_admin');
    redirect('/admin/login?error=access_denied');
  }

  return session;
}

/**
 * Server-side authorization gate for admin server actions.
 *
 * Verifies the signed admin cookie and its expiry, checks the access
 * token with Supabase Auth, reads the caller's `profiles.role` under
 * Row Level Security, and throws a descriptive error when the caller is not an
 * admin. Returns the verified access token so callers can use the
 * user's own JWT for PostgREST requests — this is what makes RLS
 * resolve `auth.uid()` to the signed-in admin.
 *
 * This is the single canonical implementation shared by every admin
 * server action. The duplicated copies in admin-orders.ts and
 * admin-products.ts delegate to this function.
 */
export async function requireAdminToken(): Promise<string> {
  const session = await _getAdminSessionWithToken();

  if (!session) {
    throw new Error('Not authenticated');
  }

  if (session.profile.role !== 'admin') {
    logAdminAuthFailure('profile_role_not_admin');
    throw new Error('Forbidden — admin access required');
  }

  return session.accessToken;
}
