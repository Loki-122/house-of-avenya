import type { NextResponse } from 'next/server';

/** Cookie name shared by the admin middleware and server-side auth checks. */
export const ADMIN_SESSION_COOKIE = 'avenya_admin_session';

export function clearAdminSessionCookie(response: NextResponse): void {
  response.cookies.set(ADMIN_SESSION_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
}
