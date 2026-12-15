import { test } from 'node:test';
import assert from 'node:assert/strict';

test('admin Auth uses a distinct browser storage key and one client singleton', async () => {
  const originalSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const originalAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const originalFetch = globalThis.fetch;
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://avenya-test.supabase.co';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalLocalStorage = Object.getOwnPropertyDescriptor(
    globalThis,
    'localStorage',
  );

  const values = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: localStorage,
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      location: { href: 'http://localhost/' },
    },
  });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      visibilityState: 'visible',
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    },
  });

  const warnings: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...args) => {
    warnings.push(args.join(' '));
  };

  let customerAuth: { dispose: () => Promise<void> } | undefined;
  let adminAuth: { dispose: () => Promise<void> } | undefined;
  try {
    const user = {
      id: 'test-user',
      aud: 'authenticated',
      role: 'authenticated',
      email: 'test@example.invalid',
      app_metadata: { provider: 'email', providers: ['email'] },
      user_metadata: {},
      created_at: new Date().toISOString(),
    };
    const tokenPayload = Buffer.from(
      JSON.stringify({
        sub: user.id,
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
    ).toString('base64url');
    const accessToken = `eyJhbGciOiJub25lIn0.${tokenPayload}.test`;
    globalThis.fetch = async () =>
      new Response(JSON.stringify(user), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    const { supabase } = await import('../../src/lib/supabase.ts');
    const { adminSupabase: firstAdminClient } = await import(
      '../../src/lib/admin-supabase.ts?first'
    );
    const { adminSupabase: secondAdminClient } = await import(
      '../../src/lib/admin-supabase.ts?second'
    );

    customerAuth = supabase.auth;
    adminAuth = firstAdminClient.auth;
    const customerSession = await supabase.auth.setSession({
      access_token: accessToken,
      refresh_token: 'customer-refresh-token',
    });
    const adminSession = await firstAdminClient.auth.setSession({
      access_token: accessToken,
      refresh_token: 'admin-refresh-token',
    });

    assert.notEqual(firstAdminClient, supabase);
    assert.equal(firstAdminClient, secondAdminClient);
    assert.equal(customerSession.error, null);
    assert.equal(adminSession.error, null);
    assert.ok(
      values.has('sb-avenya-test-auth-token'),
      `customer localStorage keys: ${[...values.keys()].join(', ')}`,
    );
    assert.equal(values.has('avenya-admin-auth'), false);
    assert.equal(
      (await secondAdminClient.auth.getSession()).data.session?.refresh_token,
      'admin-refresh-token',
    );
    assert.equal(
      warnings.some((warning) =>
        warning.includes('Multiple GoTrueClient instances detected'),
      ),
      false,
    );
  } finally {
    console.warn = originalWarn;
    await Promise.all([
      customerAuth?.dispose(),
      adminAuth?.dispose(),
    ]);
    globalThis.fetch = originalFetch;
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
    if (originalDocument) {
      Object.defineProperty(globalThis, 'document', originalDocument);
    } else {
      Reflect.deleteProperty(globalThis, 'document');
    }
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
    if (originalSupabaseUrl === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_URL = originalSupabaseUrl;
    }
    if (originalAnonKey === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = originalAnonKey;
    }
  }
});
