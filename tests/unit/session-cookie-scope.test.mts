import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NextResponse } from 'next/server';

import { ADMIN_SESSION_COOKIE } from '../../src/lib/admin-cookie.ts';
import { CUSTOMER_SESSION_COOKIE } from '../../src/lib/customer-cookie.ts';
import { clearSessionCookies } from '../../src/lib/session-cookies.ts';

function responseWithBothSessions(): NextResponse {
  const response = NextResponse.json({ ok: true });
  response.cookies.set(ADMIN_SESSION_COOKIE, 'admin-session');
  response.cookies.set(CUSTOMER_SESSION_COOKIE, 'customer-session');
  return response;
}

test('clearing an admin session preserves the customer session cookie', () => {
  const response = responseWithBothSessions();

  clearSessionCookies(response, 'admin');

  assert.equal(response.cookies.get(ADMIN_SESSION_COOKIE)?.value, '');
  assert.equal(response.cookies.get(ADMIN_SESSION_COOKIE)?.maxAge, 0);
  assert.equal(
    response.cookies.get(CUSTOMER_SESSION_COOKIE)?.value,
    'customer-session',
  );
});

test('clearing a customer session preserves the admin session cookie', () => {
  const response = responseWithBothSessions();

  clearSessionCookies(response, 'customer');

  assert.equal(response.cookies.get(CUSTOMER_SESSION_COOKIE)?.value, '');
  assert.equal(response.cookies.get(CUSTOMER_SESSION_COOKIE)?.maxAge, 0);
  assert.equal(response.cookies.get(ADMIN_SESSION_COOKIE)?.value, 'admin-session');
});

test('clearing all sessions removes both cookies for explicit full sign-out', () => {
  const response = responseWithBothSessions();

  clearSessionCookies(response, 'all');

  assert.equal(response.cookies.get(ADMIN_SESSION_COOKIE)?.maxAge, 0);
  assert.equal(response.cookies.get(CUSTOMER_SESSION_COOKIE)?.maxAge, 0);
});
