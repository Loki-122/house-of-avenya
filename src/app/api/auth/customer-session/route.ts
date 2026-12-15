import { NextResponse, type NextRequest } from 'next/server';
import { verifySupabaseAccessToken } from '@/lib/supabase-session';
import { isSameOriginRequest } from '@/lib/request-origin';
import {
  getAccessTokenExpiry,
  setCustomerSessionCookie,
} from '@/lib/session-cookies';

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
    !body.accessToken
  ) {
    return NextResponse.json({ error: 'Missing access token' }, { status: 400 });
  }
  const accessToken = body.accessToken;

  const session = await verifySupabaseAccessToken(accessToken);
  if (!session) {
    return NextResponse.json({ error: 'Invalid session' }, { status: 401 });
  }
  if (session.profile.role === 'admin') {
    return NextResponse.json({ error: 'Customer access required' }, { status: 403 });
  }

  const tokenExpiresAt = getAccessTokenExpiry(accessToken);
  const maxAge = tokenExpiresAt
    ? Math.floor(tokenExpiresAt - Date.now() / 1000)
    : 0;
  if (maxAge <= 0) {
    return NextResponse.json({ error: 'Expired session' }, { status: 401 });
  }

  const response = NextResponse.json({ ok: true });
  response.headers.set('Cache-Control', 'no-store');
  setCustomerSessionCookie(response, accessToken, maxAge);
  return response;
}
