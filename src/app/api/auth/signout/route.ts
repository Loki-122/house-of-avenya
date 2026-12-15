import { NextResponse, type NextRequest } from 'next/server';
import { clearSessionCookies } from '@/lib/session-cookies';
import { isSameOriginRequest } from '@/lib/request-origin';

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

  const scope =
    typeof body === 'object' && body !== null && 'scope' in body
      ? body.scope
      : null;
  if (scope !== 'admin' && scope !== 'customer' && scope !== 'all') {
    return NextResponse.json({ error: 'Invalid session scope' }, { status: 400 });
  }

  const response = NextResponse.json({ ok: true });
  response.headers.set('Cache-Control', 'no-store');
  clearSessionCookies(response, scope);
  return response;
}
