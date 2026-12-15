import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { ADMIN_SESSION_COOKIE } from '../../src/lib/admin-cookie.ts';
import { verifyAdminSessionCookieValue } from '../../src/lib/admin-session-cookie.ts';
import { middleware } from '../../src/middleware.ts';

test('admin login errors do not issue a session and valid login opens dashboard navigation', async () => {
  const originalSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const originalAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const originalAdminSecret = process.env.ADMIN_SESSION_SECRET;
  const originalFetch = globalThis.fetch;
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://avenya-test.supabase.co';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';
  process.env.ADMIN_SESSION_SECRET = 'test-admin-secret-with-more-than-thirty-two-bytes';

  const now = Math.floor(Date.now() / 1000);
  const tokenPayload = Buffer.from(
    JSON.stringify({
      sub: 'admin-user',
      exp: now + 3600,
      amr: [{ method: 'password', timestamp: now }],
    }),
  ).toString('base64url');
  const accessToken = `eyJhbGciOiJub25lIn0.${tokenPayload}.test`;
  const user = {
    id: 'admin-user',
    email: 'admin@example.invalid',
  };
  let credentialIsValid = true;
  let profileRole = 'admin';
  globalThis.fetch = async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.includes('/auth/v1/token')) {
      if (!credentialIsValid) {
        return new Response(
          JSON.stringify({
            code: 'invalid_credentials',
            msg: 'Invalid login credentials',
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          access_token: accessToken,
          refresh_token: 'test-refresh-token',
          token_type: 'bearer',
          expires_in: 3600,
          expires_at: now + 3600,
          user,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.endsWith('/auth/v1/user')) {
      return new Response(JSON.stringify(user), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/rest/v1/profiles')) {
      return new Response(
        JSON.stringify([
          {
            id: user.id,
            email: user.email,
            full_name: 'Admin User',
            phone: null,
            role: profileRole,
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('Unexpected mocked Supabase request', { status: 500 });
  };

  try {
    const { POST: adminLogin } = await import(
      '../../src/app/api/auth/admin-login/route.ts'
    );
    const request = () =>
      new NextRequest('http://localhost:3000/api/auth/admin-login', {
        method: 'POST',
        headers: {
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          email: user.email,
          password: 'test-password',
        }),
      });

    credentialIsValid = false;
    const invalidLogin = await adminLogin(request());
    assert.equal(invalidLogin.status, 401);
    assert.equal(invalidLogin.cookies.get(ADMIN_SESSION_COOKIE)?.maxAge, 0);

    credentialIsValid = true;
    profileRole = 'customer';
    const nonAdminLogin = await adminLogin(request());
    assert.equal(nonAdminLogin.status, 403);
    assert.equal(nonAdminLogin.cookies.get(ADMIN_SESSION_COOKIE)?.maxAge, 0);

    profileRole = 'admin';
    const successfulLogin = await adminLogin(request());
    assert.equal(successfulLogin.status, 200);
    const adminCookie = successfulLogin.cookies.get(ADMIN_SESSION_COOKIE);
    assert.ok(adminCookie?.value);
    assert.equal(adminCookie.httpOnly, true);
    assert.equal(adminCookie.path, '/');
    const verifiedCookie = verifyAdminSessionCookieValue(
      adminCookie.value,
      now,
    );
    assert.equal(verifiedCookie?.userId, user.id);
    assert.equal(verifiedCookie?.accessToken, accessToken);
    const setCookieHeader = successfulLogin.headers.get('set-cookie')?.toLowerCase();
    assert.ok(setCookieHeader?.includes(`${ADMIN_SESSION_COOKIE}=`));
    assert.ok(setCookieHeader?.includes('httponly'));
    assert.ok(setCookieHeader?.includes('samesite=lax'));
    assert.ok(setCookieHeader?.includes('max-age='));

    const dashboardFlight = middleware(
      new NextRequest('http://localhost:3000/admin?_rsc=browser-captured-flight', {
        headers: {
          cookie: `${ADMIN_SESSION_COOKIE}=${adminCookie.value}`,
        },
      }),
    );
    assert.equal(dashboardFlight.status, 200);
    assert.equal(dashboardFlight.headers.get('location'), null);
    assert.equal(dashboardFlight.cookies.get(ADMIN_SESSION_COOKIE), undefined);

    const unauthenticatedFlight = middleware(
      new NextRequest('http://localhost:3000/admin?_rsc=browser-captured-flight', {
        headers: {
          accept: '*/*',
          'next-router-state-tree':
            '%5B%22%22%2C%7B%22children%22%3A%5B%22__PAGE__%22%2C%7B%7D%2Cnull%2Cnull%2C0%5D%7D%2Cnull%2Cnull%2C16%5D',
          'next-url': '/admin/login',
          rsc: '1',
        },
      }),
    );
    assert.equal(unauthenticatedFlight.status, 307);
    assert.equal(
      new URL(unauthenticatedFlight.headers.get('location')!).pathname,
      '/admin/login',
    );
    assert.equal(
      unauthenticatedFlight.cookies.get(ADMIN_SESSION_COOKIE)?.maxAge,
      0,
    );

    const prefetch = middleware(
      new NextRequest('http://localhost:3000/admin?_rsc=prefetch', {
        headers: {
          rsc: '1',
          'next-router-prefetch': '1',
          'next-router-segment-prefetch': '/_tree',
          cookie: `${ADMIN_SESSION_COOKIE}=${adminCookie.value}`,
        },
      }),
    );
    assert.equal(prefetch.status, 200);

    const fullPageReload = middleware(
      new NextRequest('http://localhost:3000/admin', {
        headers: {
          'sec-fetch-dest': 'document',
          cookie: `${ADMIN_SESSION_COOKIE}=${adminCookie.value}`,
        },
      }),
    );
    assert.equal(fullPageReload.status, 307);
    assert.equal(
      new URL(fullPageReload.headers.get('location')!).pathname,
      '/admin/login',
    );
    assert.equal(fullPageReload.cookies.get(ADMIN_SESSION_COOKIE)?.maxAge, 0);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [name, value] of [
      ['NEXT_PUBLIC_SUPABASE_URL', originalSupabaseUrl],
      ['NEXT_PUBLIC_SUPABASE_ANON_KEY', originalAnonKey],
      ['ADMIN_SESSION_SECRET', originalAdminSecret],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
