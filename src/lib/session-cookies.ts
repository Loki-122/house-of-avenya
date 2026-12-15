import type { NextResponse } from 'next/server';
import {
  ADMIN_SESSION_COOKIE,
  clearAdminSessionCookie,
} from './admin-cookie';
import { CUSTOMER_SESSION_COOKIE } from './customer-cookie';

const secure = process.env.NODE_ENV === 'production';

export { clearAdminSessionCookie } from './admin-cookie';

export function setCustomerSessionCookie(
  response: NextResponse,
  accessToken: string,
  maxAge: number,
): void {
  response.cookies.set(CUSTOMER_SESSION_COOKIE, accessToken, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge,
  });
}

export function setAdminSessionCookie(
  response: NextResponse,
  value: string,
  maxAge: number,
): void {
  response.cookies.set(ADMIN_SESSION_COOKIE, value, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge,
  });
}

export function clearAuthSessionCookies(response: NextResponse): void {
  clearSessionCookies(response, 'all');
}

export type SessionCookieScope = 'admin' | 'customer' | 'all';

export function clearSessionCookies(
  response: NextResponse,
  scope: SessionCookieScope,
): void {
  if (scope === 'admin') {
    clearAdminSessionCookie(response);
    return;
  }
  if (scope === 'customer') {
    clearCustomerSessionCookie(response);
    return;
  }

  clearAdminSessionCookie(response);
  clearCustomerSessionCookie(response);
}

export function clearCustomerSessionCookie(response: NextResponse): void {
  response.cookies.set(CUSTOMER_SESSION_COOKIE, '', {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
}

export function getAccessTokenExpiry(accessToken: string): number | null {
  const parts = accessToken.split('.');
  if (parts.length !== 3) return null;

  try {
    const payload = JSON.parse(
      Buffer.from(parts[1], 'base64url').toString('utf8'),
    ) as { exp?: unknown };
    return typeof payload.exp === 'number' && Number.isInteger(payload.exp)
      ? payload.exp
      : null;
  } catch {
    return null;
  }
}
