import { test } from 'node:test';
import assert from 'node:assert/strict';

test('Supabase access-token verification reports failure codes and accepts a verified profile', async () => {
  const originalUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const originalAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const originalFetch = globalThis.fetch;
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://avenya-test.supabase.co';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';

  const user = { id: 'user-1', email: 'user@example.invalid' };
  let authStatus = 200;
  let profileStatus = 200;
  let profileRows: unknown[] = [
    {
      id: user.id,
      email: user.email,
      full_name: 'Test User',
      phone: null,
      role: 'customer',
    },
  ];
  globalThis.fetch = async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith('/auth/v1/user')) {
      return new Response(
        authStatus === 200 ? JSON.stringify(user) : '{}',
        { status: authStatus, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('/rest/v1/profiles')) {
      return new Response(JSON.stringify(profileRows), {
        status: profileStatus,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('Unexpected mocked Supabase request', { status: 500 });
  };

  try {
    const { verifySupabaseAccessTokenDetailed } = await import(
      '../../src/lib/supabase-session.ts'
    );

    authStatus = 401;
    assert.equal(
      (await verifySupabaseAccessTokenDetailed('test-token')).reason,
      'access_token_rejected',
    );

    authStatus = 200;
    profileStatus = 503;
    assert.equal(
      (await verifySupabaseAccessTokenDetailed('test-token')).reason,
      'supabase_profile_unavailable',
    );

    profileStatus = 200;
    profileRows = [];
    assert.equal(
      (await verifySupabaseAccessTokenDetailed('test-token')).reason,
      'supabase_profile_missing',
    );

    profileRows = [
      {
        id: user.id,
        email: user.email,
        full_name: 'Test User',
        phone: null,
        role: 'customer',
      },
    ];
    const verified = await verifySupabaseAccessTokenDetailed('test-token');
    assert.equal(verified.reason, null);
    assert.equal(verified.session?.profile.role, 'customer');
  } finally {
    globalThis.fetch = originalFetch;
    for (const [name, value] of [
      ['NEXT_PUBLIC_SUPABASE_URL', originalUrl],
      ['NEXT_PUBLIC_SUPABASE_ANON_KEY', originalAnonKey],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
