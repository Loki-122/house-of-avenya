import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

import {
  ADMIN_SESSION_MAX_AGE_SECONDS,
  createAdminSessionCookieValue,
  getRecentPasswordAuthenticationTime,
  refreshAdminSessionCookieValue,
  verifyAdminSessionCookieValueDetailed,
  verifyAdminSessionCookieValue,
} from '../../src/lib/admin-session-cookie.ts';

const TEST_SECRET = 'test-secret-with-at-least-32-bytes';
process.env.ADMIN_SESSION_SECRET = TEST_SECRET;

const NOW = 1_800_000_000;

function makeToken(claims: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString(
    'base64url',
  );
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${header}.${payload}.test-signature`;
}

function signPayload(payload: string): string {
  const encodedPayload = Buffer.from(payload).toString('base64url');
  const signature = createHmac('sha256', TEST_SECRET)
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

test('admin session has a fixed eight-hour absolute expiry', () => {
  const value = createAdminSessionCookieValue('initial-token', 'refresh-token', 'admin-1', NOW);
  const session = verifyAdminSessionCookieValue(value, NOW);

  assert.ok(session);
  assert.equal(session.issuedAt, NOW);
  assert.equal(session.expiresAt, NOW + ADMIN_SESSION_MAX_AGE_SECONDS);
});

test('cookie verifier returns safe reason codes for accepted and rejected cookies', () => {
  const valid = createAdminSessionCookieValue('initial-token', 'refresh-token', 'admin-1', NOW);
  const validResult = verifyAdminSessionCookieValueDetailed(valid, NOW);
  assert.equal(validResult.reason, null);
  assert.equal(validResult.session?.userId, 'admin-1');

  const changedSignature = `${valid.slice(0, -1)}${
    valid.endsWith('A') ? 'B' : 'A'
  }`;
  assert.equal(
    verifyAdminSessionCookieValueDetailed(changedSignature, NOW).reason,
    'signature_invalid',
  );
  assert.equal(
    verifyAdminSessionCookieValueDetailed('not-a-cookie', NOW).reason,
    'cookie_malformed',
  );

  const expired = createAdminSessionCookieValue(
    'initial-token',
    'refresh-token',
    'admin-1',
    NOW - ADMIN_SESSION_MAX_AGE_SECONDS,
  );
  assert.equal(
    verifyAdminSessionCookieValueDetailed(expired, NOW).reason,
    'session_expired',
  );
  assert.equal(
    verifyAdminSessionCookieValueDetailed(signPayload('{invalid-json'), NOW)
      .reason,
    'payload_invalid',
  );
  assert.equal(
    verifyAdminSessionCookieValueDetailed(signPayload('{"version":2}'), NOW)
      .reason,
    'payload_shape_invalid',
  );
});

test('token refresh preserves the original admin session expiry', () => {
  const initial = createAdminSessionCookieValue('initial-token', 'refresh-token', 'admin-1', NOW);
  const refreshed = refreshAdminSessionCookieValue(
    initial,
    'refreshed-token',
    'admin-1',
    NOW + 60,
  );
  const session = refreshed
    ? verifyAdminSessionCookieValue(refreshed, NOW + 60)
    : null;

  assert.ok(session);
  assert.equal(session.accessToken, 'refreshed-token');
  assert.equal(session.issuedAt, NOW);
  assert.equal(session.expiresAt, NOW + ADMIN_SESSION_MAX_AGE_SECONDS);
});

test('expired, tampered, and different-user admin sessions cannot be refreshed', () => {
  const initial = createAdminSessionCookieValue('initial-token', 'refresh-token', 'admin-1', NOW);

  assert.equal(
    verifyAdminSessionCookieValue(initial, NOW + ADMIN_SESSION_MAX_AGE_SECONDS),
    null,
  );
  assert.equal(
    refreshAdminSessionCookieValue(initial, 'new-token', 'admin-2', NOW + 60),
    null,
  );
  assert.equal(
    verifyAdminSessionCookieValue(`${initial}tampered`, NOW + 60),
    null,
  );
});

test('only recent password authentication can establish an admin session', () => {
  assert.equal(
    getRecentPasswordAuthenticationTime(
      makeToken({ amr: [{ method: 'password', timestamp: NOW }] }),
      NOW + 60,
    ),
    NOW,
  );
  assert.equal(
    getRecentPasswordAuthenticationTime(
      makeToken({ amr: [{ method: 'password', timestamp: NOW - 301 }] }),
      NOW,
    ),
    null,
  );
  assert.equal(
    getRecentPasswordAuthenticationTime(
      makeToken({ amr: [{ method: 'token_refresh', timestamp: NOW }] }),
      NOW,
    ),
    null,
  );
});
