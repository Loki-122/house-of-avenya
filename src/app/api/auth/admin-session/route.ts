import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { ADMIN_SESSION_COOKIE } from '@/lib/admin-cookie';
import {
  refreshAdminSessionCookieValue,
  verifyAdminSessionCookieValue,
} from '@/lib/admin-session-cookie';
import { isSameOriginRequest } from '@/lib/request-origin';
import {
  setAdminSessionCookie,
} from '@/lib/session-cookies';
import { verifySupabaseAccessToken } from '@/lib/supabase-session';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  if (
    !isRecord(body) ||
    typeof body.accessToken !== 'string' ||
    !body.accessToken ||
    body.action !== 'refresh'
  ) {
    return NextResponse.json({ error: 'Invalid session request' }, { status: 400 });
  }
  const accessToken = body.accessToken;

  const verified = await verifySupabaseAccessToken(accessToken);
  if (!verified) {
    return NextResponse.json({ error: 'Invalid session' }, { status: 401 });
  }
  if (verified.profile.role !== 'admin') {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }

  const cookieStore = await cookies();
  const currentValue = cookieStore.get(ADMIN_SESSION_COOKIE)?.value;
  const currentSession = currentValue
    ? verifyAdminSessionCookieValue(currentValue)
    : null;
  const cookieValue = currentValue
    ? refreshAdminSessionCookieValue(
        currentValue,
        accessToken,
        verified.user.id,
      )
    : null;
  if (!cookieValue) {
    return NextResponse.json(
      { error: 'Admin session expired; sign in again' },
      { status: 401 },
    );
  }
  const cookieMaxAge = Math.max(
    0,
    (currentSession?.expiresAt ?? 0) - Math.floor(Date.now() / 1000),
  );
  if (cookieMaxAge === 0) {
    return NextResponse.json(
      { error: 'Admin session expired; sign in again' },
      { status: 401 },
    );
  }

  const response = NextResponse.json({ ok: true });
  response.headers.set('Cache-Control', 'no-store');
  setAdminSessionCookie(response, cookieValue, cookieMaxAge);
  return response;
}
