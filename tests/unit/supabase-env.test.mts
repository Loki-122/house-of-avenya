import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  getSupabasePublicConfig,
  isStagingSupabaseConfigured,
} from '../../src/lib/supabase-env.ts';

const PROD_URL = 'https://fyfbxtzjvjzmbzprubiy.supabase.co';
const STAGING_URL = 'https://stagingref1234567890ab.supabase.co';

function envSnapshot(): Record<string, string | undefined> {
  return {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    NEXT_PUBLIC_SUPABASE_STAGING_URL: process.env.NEXT_PUBLIC_SUPABASE_STAGING_URL,
    NEXT_PUBLIC_SUPABASE_STAGING_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_STAGING_ANON_KEY,
    SUPABASE_STAGING_SERVICE_ROLE_KEY: process.env.SUPABASE_STAGING_SERVICE_ROLE_KEY,
  };
}

function restoreEnv(snapshot: Record<string, string | undefined>): void {
  for (const [key, value] of Object.entries(snapshot)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}

function setEnv(values: Record<string, string>): void {
  for (const [key, value] of Object.entries(values)) {
    process.env[key] = value;
  }
}

test('without staging variables the production configuration is used unchanged', () => {
  const before = envSnapshot();
  try {
    setEnv({
      NEXT_PUBLIC_SUPABASE_URL: PROD_URL,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'prod-anon',
      SUPABASE_SERVICE_ROLE_KEY: 'prod-service',
    });
    delete process.env.NEXT_PUBLIC_SUPABASE_STAGING_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_STAGING_ANON_KEY;

    assert.deepEqual(getSupabasePublicConfig(), {
      url: PROD_URL,
      anonKey: 'prod-anon',
      staging: false,
    });
  } finally {
    restoreEnv(before);
  }
});

test('staging variables switch public config to the staging project', () => {
  const before = envSnapshot();
  try {
    setEnv({
      NEXT_PUBLIC_SUPABASE_URL: PROD_URL,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'prod-anon',
      NEXT_PUBLIC_SUPABASE_STAGING_URL: STAGING_URL,
      NEXT_PUBLIC_SUPABASE_STAGING_ANON_KEY: 'staging-anon',
    });
    assert.deepEqual(getSupabasePublicConfig(), {
      url: STAGING_URL,
      anonKey: 'staging-anon',
      staging: true,
    });
  } finally {
    restoreEnv(before);
  }
});

test('staging URL pointing at production is refused', () => {
  const before = envSnapshot();
  try {
    setEnv({
      NEXT_PUBLIC_SUPABASE_URL: PROD_URL,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'prod-anon',
      NEXT_PUBLIC_SUPABASE_STAGING_URL: PROD_URL,
      NEXT_PUBLIC_SUPABASE_STAGING_ANON_KEY: 'staging-anon',
    });
    assert.throws(() => getSupabasePublicConfig(), /production project/);
  } finally {
    restoreEnv(before);
  }
});

test('staging mode never falls back to production keys', () => {
  const before = envSnapshot();
  try {
    setEnv({
      NEXT_PUBLIC_SUPABASE_URL: PROD_URL,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'prod-anon',
      NEXT_PUBLIC_SUPABASE_STAGING_URL: STAGING_URL,
    });
    assert.throws(() => getSupabasePublicConfig(), /STAGING_ANON_KEY/);
  } finally {
    restoreEnv(before);
  }
});

test('missing production configuration still throws instead of silently defaulting', () => {
  const before = envSnapshot();
  try {
    for (const key of Object.keys(before)) {
      delete process.env[key];
    }
    assert.throws(() => getSupabasePublicConfig(), /Missing Supabase environment variables/);
  } finally {
    restoreEnv(before);
  }
});

test('isStagingSupabaseConfigured reports staging URL presence', () => {
  const before = envSnapshot();
  try {
    delete process.env.NEXT_PUBLIC_SUPABASE_STAGING_URL;
    assert.equal(isStagingSupabaseConfigured(), false);
    process.env.NEXT_PUBLIC_SUPABASE_STAGING_URL = STAGING_URL;
    assert.equal(isStagingSupabaseConfigured(), true);
  } finally {
    restoreEnv(before);
  }
});
