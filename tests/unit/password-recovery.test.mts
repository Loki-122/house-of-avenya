import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyRecoveryError,
  prepareRecoverySession,
  submitRecoveryPassword,
  type RecoveryAuthClient,
  type RecoverySessionLike,
} from '../../src/lib/password-recovery.ts';
import type { RecoveryCredentials } from '../../src/lib/recovery-link.ts';
import { fingerprintAccessToken, fingerprintRecoveryCredentials } from '../../src/lib/recovery-link.ts';
import type { RecoveryMarker } from '../../src/lib/recovery-marker.ts';

function session(userId: string, accessToken = 'access-token'): RecoverySessionLike {
  return {
    access_token: accessToken,
    refresh_token: 'refresh-token',
    user: { id: userId, email: `${userId}@example.invalid` },
  };
}

function implicitCredentials(
  accessToken = 'access-token',
  refreshToken = 'refresh-token',
): RecoveryCredentials {
  return { kind: 'implicit', accessToken, refreshToken };
}

async function signedMarker(
  credentials: RecoveryCredentials,
  userId: string,
  accessToken = 'access-token',
): Promise<RecoveryMarker> {
  return {
    fingerprint: await fingerprintRecoveryCredentials(credentials),
    userId,
    sessionFingerprint: await fingerprintAccessToken(accessToken),
    createdAt: Date.now(),
  };
}

function authClient(overrides: Partial<RecoveryAuthClient> = {}): RecoveryAuthClient {
  return {
    exchangeCodeForSession: async () => ({
      session: null,
      error: { message: 'unexpected exchange' },
    }),
    setSession: async () => ({
      session: null,
      error: { message: 'unexpected set session' },
    }),
    getSession: async () => ({ session: null }),
    updateUser: async () => ({ error: null }),
    ...overrides,
  };
}

test('prepares an implicit recovery session and syncs the customer cookie', async () => {
  const credentials = implicitCredentials();
  const recoverySession = session('user-1');
  const establishCalls: RecoveryCredentials[] = [];
  const syncedTokens: string[] = [];

  const result = await prepareRecoverySession({
    credentials,
    marker: null,
    existingSession: null,
    establish: async (credentials) => {
      establishCalls.push(credentials);
      return { session: recoverySession, error: null };
    },
    syncCookie: async (value) => {
      syncedTokens.push(value.access_token);
      return true;
    },
  });

  assert.deepEqual(establishCalls, [credentials]);
  assert.deepEqual(syncedTokens, ['access-token']);
  assert.equal(result.status, 'ready');
  if (result.status === 'ready') {
    assert.equal(result.marker.userId, 'user-1');
  }
});

test('prepares a PKCE recovery code through exchangeCodeForSession', async () => {
  const credentials: RecoveryCredentials = { kind: 'pkce', code: 'code-123' };
  const recoverySession = session('user-2');
  const exchangeCalls: string[] = [];

  const result = await prepareRecoverySession({
    credentials,
    marker: null,
    existingSession: null,
    establish: async (value) => {
      if (value.kind !== 'pkce') throw new Error('expected pkce');
      exchangeCalls.push(value.code);
      return { session: recoverySession, error: null };
    },
    syncCookie: async () => true,
  });

  assert.deepEqual(exchangeCalls, ['code-123']);
  assert.equal(result.status, 'ready');
});

test('rejects a normal session when the URL has no recovery link', async () => {
  let establishCalled = false;
  let synced = false;

  const result = await prepareRecoverySession({
    credentials: null,
    marker: null,
    existingSession: session('user-3'),
    establish: async () => {
      establishCalled = true;
      return { session: session('user-3'), error: null };
    },
    syncCookie: async () => {
      synced = true;
      return true;
    },
  });

  assert.equal(result.status, 'invalid');
  assert.equal(result.reason, 'missing_link');
  assert.equal(establishCalled, false);
  assert.equal(synced, false);
});

test('rejects a marker belonging to another user', async () => {
  const result = await prepareRecoverySession({
    credentials: null,
    marker: await signedMarker(implicitCredentials(), 'user-4'),
    existingSession: session('user-5'),
    establish: async () => ({ session: null, error: { message: 'unused' } }),
    syncCookie: async () => true,
  });

  assert.equal(result.status, 'invalid');
  assert.equal(result.reason, 'session_mismatch');
});

test('rejects a normal same-user session because the marker session fingerprint differs', async () => {
  const credentials = implicitCredentials();
  const marker = await signedMarker(
    credentials,
    'user-14',
    'access-token-from-recovery',
  );
  let establishCalled = false;

  const result = await prepareRecoverySession({
    credentials: null,
    marker,
    existingSession: session('user-14', 'access-token-from-normal-login'),
    establish: async () => {
      establishCalled = true;
      return { session: null, error: { message: 'unused' } };
    },
    syncCookie: async () => true,
  });

  assert.equal(result.status, 'invalid');
  assert.equal(result.reason, 'session_mismatch');
  assert.equal(establishCalled, false);
});

test('uses the marker to resume a reload without URL credentials', async () => {
  const credentials = implicitCredentials();
  const recoverySession = session('user-6');
  const marker = await signedMarker(credentials, 'user-6');
  let establishCalled = false;

  const result = await prepareRecoverySession({
    credentials: null,
    marker,
    existingSession: recoverySession,
    establish: async () => {
      establishCalled = true;
      return { session: null, error: { message: 'unused' } };
    },
    syncCookie: async () => true,
  });

  assert.equal(result.status, 'ready');
  assert.equal(establishCalled, false);
});

test('resumes a completed exchange without re-exchanging the PKCE code', async () => {
  const credentials: RecoveryCredentials = { kind: 'pkce', code: 'reused-code' };
  const recoverySession = session('user-7');
  const marker = await signedMarker(credentials, 'user-7');
  let establishCalled = false;

  const result = await prepareRecoverySession({
    credentials,
    marker,
    existingSession: recoverySession,
    establish: async () => {
      establishCalled = true;
      return { session: null, error: { message: 'Invalid auth code' } };
    },
    syncCookie: async () => true,
  });

  assert.equal(result.status, 'ready');
  assert.equal(establishCalled, false);
});

test('classifies expired links', async () => {
  const result = await prepareRecoverySession({
    credentials: implicitCredentials(),
    marker: null,
    existingSession: null,
    establish: async () => ({
      session: null,
      error: { message: 'OTP expired. Request a new link.' },
    }),
    syncCookie: async () => true,
  });

  assert.equal(result.status, 'invalid');
  assert.equal(result.reason, 'expired_link');
});

test('classifies reused links', async () => {
  const result = await prepareRecoverySession({
    credentials: implicitCredentials(),
    marker: null,
    existingSession: null,
    establish: async () => ({
      session: null,
      error: { message: 'Auth code has already been used' },
    }),
    syncCookie: async () => true,
  });

  assert.equal(result.status, 'invalid');
  assert.equal(result.reason, 'reused_link');
});

test('classifies invalid links', async () => {
  const result = await prepareRecoverySession({
    credentials: implicitCredentials(),
    marker: null,
    existingSession: null,
    establish: async () => ({
      session: null,
      error: { message: 'Invalid auth code' },
    }),
    syncCookie: async () => true,
  });

  assert.equal(result.status, 'invalid');
  assert.equal(result.reason, 'invalid_link');
});

test('does not show the form when session cookie synchronisation fails', async () => {
  const result = await prepareRecoverySession({
    credentials: implicitCredentials(),
    marker: null,
    existingSession: null,
    establish: async () => ({ session: session('user-8'), error: null }),
    syncCookie: async () => false,
  });

  assert.equal(result.status, 'invalid');
  assert.equal(result.reason, 'cookie_sync_failed');
});

test('classifies known Supabase error messages', () => {
  assert.equal(
    classifyRecoveryError('Token expired'),
    'expired_link',
  );
  assert.equal(
    classifyRecoveryError('Auth code has already been used'),
    'reused_link',
  );
  assert.equal(
    classifyRecoveryError('Invalid auth code'),
    'invalid_link',
  );
  assert.equal(
    classifyRecoveryError('Auth session missing!'),
    'session_unavailable',
  );
  assert.equal(classifyRecoveryError(null), 'invalid_link');
});

test('submits the new password and clears the marker on success', async () => {
  const recoverySession = session('user-9');
  let updatedPassword: string | null = null;
  let cleared = false;

  const result = await submitRecoveryPassword({
    marker: await signedMarker(implicitCredentials(), 'user-9'),
    auth: authClient({
      getSession: async () => ({ session: recoverySession }),
      updateUser: async ({ password }) => {
        updatedPassword = password;
        return { error: null };
      },
    }),
    password: 'new-password',
    confirmPassword: 'new-password',
    clearMarker: () => {
      cleared = true;
    },
  });

  assert.equal(result.status, 'success');
  assert.equal(updatedPassword, 'new-password');
  assert.equal(cleared, true);
});

test('does not call updateUser for a short password or mismatched confirmation', async () => {
  let updateCalls = 0;
  const fakeAuth = authClient({
    getSession: async () => ({ session: session('user-10') }),
    updateUser: async () => {
      updateCalls += 1;
      return { error: null };
    },
  });

  const short = await submitRecoveryPassword({
    marker: await signedMarker(implicitCredentials(), 'user-10'),
    auth: fakeAuth,
    password: 'short',
    confirmPassword: 'short',
    clearMarker: () => {},
  });

  const mismatch = await submitRecoveryPassword({
    marker: await signedMarker(implicitCredentials(), 'user-10'),
    auth: fakeAuth,
    password: 'new-password',
    confirmPassword: 'different-password',
    clearMarker: () => {},
  });

  assert.equal(short.status, 'invalid');
  assert.equal(mismatch.status, 'invalid');
  assert.equal(updateCalls, 0);
});

test('rejects submission when the session no longer belongs to the marker user', async () => {
  let updated = false;
  let cleared = false;

  const result = await submitRecoveryPassword({
    marker: await signedMarker(implicitCredentials(), 'user-11'),
    auth: authClient({
      getSession: async () => ({ session: session('user-12') }),
      updateUser: async () => {
        updated = true;
        return { error: null };
      },
    }),
    password: 'new-password',
    confirmPassword: 'new-password',
    clearMarker: () => {
      cleared = true;
    },
  });

  assert.equal(result.status, 'error');
  assert.equal(updated, false);
  assert.equal(cleared, true);
});

test('maps update errors without leaking raw Supabase messages', async () => {
  const result = await submitRecoveryPassword({
    marker: await signedMarker(implicitCredentials(), 'user-13'),
    auth: authClient({
      getSession: async () => ({ session: session('user-13') }),
      updateUser: async () => ({
        error: { message: 'New password should be different from the old password' },
      }),
    }),
    password: 'new-password',
    confirmPassword: 'new-password',
    clearMarker: () => {},
  });

  assert.equal(result.status, 'error');
  if (result.status === 'error') {
    assert.equal(
      result.message,
      'Please choose a password different from your current one.',
    );
  }
});