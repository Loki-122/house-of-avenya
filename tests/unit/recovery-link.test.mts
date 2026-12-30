import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  fingerprintRecoveryCredentials,
  parseRecoveryLink,
  stripRecoveryCredentials,
} from '../../src/lib/recovery-link.ts';

test('parses a PKCE recovery code from the query string', () => {
  const result = parseRecoveryLink({
    search: '?code=recovery-code-123',
    hash: '',
  });

  assert.deepEqual(result, {
    status: 'credentials',
    credentials: { kind: 'pkce', code: 'recovery-code-123' },
  });
});

test('parses implicit recovery tokens from the fragment with type recovery', () => {
  const result = parseRecoveryLink({
    search: '',
    hash: '#access_token=access-token-value&refresh_token=refresh-token-value&type=recovery',
  });

  assert.deepEqual(result, {
    status: 'credentials',
    credentials: {
      kind: 'implicit',
      accessToken: 'access-token-value',
      refreshToken: 'refresh-token-value',
    },
  });
});

test('decodes URL-encoded implicit tokens', () => {
  const result = parseRecoveryLink({
    search: '',
    hash:
      '#access_token=abc%2Bdef%2Fghi&refresh_token=jkl%3Dmn&type=recovery',
  });

  assert.deepEqual(result, {
    status: 'credentials',
    credentials: {
      kind: 'implicit',
      accessToken: 'abc+def/ghi',
      refreshToken: 'jkl=mn',
    },
  });
});

test('rejects implicit tokens that are not recovery links', () => {
  const result = parseRecoveryLink({
    search: '',
    hash: '#access_token=at&refresh_token=rt&type=',
  });

  assert.equal(result.status, 'invalid');
});

test('rejects implicit tokens with a non-recovery type', () => {
  const result = parseRecoveryLink({
    search: '',
    hash: '#access_token=at&refresh_token=rt&type=email',
  });

  assert.equal(result.status, 'invalid');
});

test('rejects an implicit link missing either token', () => {
  const missingRefresh = parseRecoveryLink({
    search: '',
    hash: '#access_token=at&type=recovery',
  });
  const missingAccess = parseRecoveryLink({
    search: '',
    hash: '#refresh_token=rt&type=recovery',
  });

  assert.equal(missingRefresh.status, 'invalid');
  assert.equal(missingAccess.status, 'invalid');
});

test('returns missing when the URL has no recovery credentials', () => {
  assert.equal(parseRecoveryLink({ search: '', hash: '' }).status, 'missing');
  assert.equal(
    parseRecoveryLink({ search: '?next=/account', hash: '' }).status,
    'missing',
  );
});

test('surfaces provider errors from the query or fragment', () => {
  const queryError = parseRecoveryLink({
    search: '?error=access_denied&error_description=The+user+denied+the+request',
    hash: '',
  });
  const hashError = parseRecoveryLink({
    search: '',
    hash: '#error=access_denied&error_description=Denied',
  });

  assert.equal(queryError.status, 'invalid');
  assert.equal(hashError.status, 'invalid');
  assert.match(queryError.message, /denied/);
});

test('prefers a PKCE code when both code and tokens are present', () => {
  const result = parseRecoveryLink({
    search: '?code=code-value',
    hash: '#access_token=at&refresh_token=rt&type=recovery',
  });

  assert.deepEqual(result, {
    status: 'credentials',
    credentials: { kind: 'pkce', code: 'code-value' },
  });
});

test('fingerprinting is stable and distinct for different credentials', async () => {
  const pkce = { kind: 'pkce' as const, code: 'one' };
  const implicit = {
    kind: 'implicit' as const,
    accessToken: 'access',
    refreshToken: 'refresh',
  };

  assert.equal(
    await fingerprintRecoveryCredentials(pkce),
    await fingerprintRecoveryCredentials(pkce),
  );
  assert.notEqual(
    await fingerprintRecoveryCredentials(pkce),
    await fingerprintRecoveryCredentials(implicit),
  );
});

test('strips recovery credentials while preserving other query parameters', () => {
  const url = new URL(
    'https://example.test/reset-password?code=code-value&utm_source=email#access_token=at&refresh_token=rt&type=recovery',
  );

  stripRecoveryCredentials(url);

  assert.equal(url.searchParams.get('code'), null);
  assert.equal(url.searchParams.get('utm_source'), 'email');
  assert.equal(url.hash, '');
});