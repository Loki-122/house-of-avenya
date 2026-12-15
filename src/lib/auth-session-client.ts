import { supabase } from './supabase';

export async function syncCustomerSessionCookie(
  accessToken: string,
): Promise<Response> {
  return fetch('/api/auth/customer-session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accessToken }),
  });
}

export async function syncAdminSessionCookie(
  accessToken: string,
): Promise<Response> {
  return fetch('/api/auth/admin-session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accessToken, action: 'refresh' }),
  });
}

export async function clearAuthSessionCookies(): Promise<Response> {
  return clearSessionCookies('all');
}

export async function clearAdminAuthSessionCookie(): Promise<Response> {
  return clearSessionCookies('admin');
}

export async function clearCustomerAuthSessionCookie(): Promise<Response> {
  return clearSessionCookies('customer');
}

function clearSessionCookies(
  scope: 'admin' | 'customer' | 'all',
): Promise<Response> {
  return fetch('/api/auth/signout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scope }),
  });
}

export async function signOutSupabaseSession(): Promise<boolean> {
  let revocationError: unknown;
  try {
    const { error } = await supabase.auth.signOut({ scope: 'global' });
    if (!error) return false;
    revocationError = error;
  } catch (error) {
    revocationError = error;
  }

  const { error: localSignOutError } = await supabase.auth.signOut({
    scope: 'local',
  });
  if (localSignOutError) {
    throw localSignOutError;
  }

  console.error(
    'Supabase could not revoke other active sessions; the local session was cleared.',
    revocationError,
  );
  return true;
}
