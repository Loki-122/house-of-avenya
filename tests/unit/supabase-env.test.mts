import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  getSupabasePublicConfig,
  getSupabaseServiceConfig,
} from '../../src/lib/supabase-env.ts';

const PROD_URL = 'https://fyfbxtzjvjzmbzprubiy.supabase.co';
const STAGING_URL = 'https://stagingref1234567890ab.supabase.co';
const PROD_ENV = {
  NEXT_PUBLIC_SUPABASE_URL: PROD_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'prod-anon',
  SUPABASE_SERVICE_ROLE_KEY: 'prod-service',
};

test('without staging variables the production configuration is used unchanged', () => {
  assert.deepEqual(getSupabasePublicConfig(PROD_ENV), {
    url: PROD_URL,
    anonKey: 'prod-anon',
    staging: false,
  });
  assert.deepEqual(getSupabaseServiceConfig(PROD_ENV), {
    url: PROD_URL,
    serviceRoleKey: 'prod-service',
    staging: false,
  });
});

test('staging variables switch public and service configs to the staging project', () => {
  const env = {
    ...PROD_ENV,
    NEXT_PUBLIC_SUPABASE_STAGING_URL: STAGING_URL,
    NEXT_PUBLIC_SUPABASE_STAGING_ANON_KEY: 'staging-anon',
    SUPABASE_STAGING_SERVICE_ROLE_KEY: 'staging-service',
  };
  assert.deepEqual(getSupabasePublicConfig(env), {
    url: STAGING_URL,
    anonKey: 'staging-anon',
    staging: true,
  });
  assert.deepEqual(getSupabaseServiceConfig(env), {
    url: STAGING_URL,
    serviceRoleKey: 'staging-service',
    staging: true,
  });
});

test('staging URL pointing at production is refused', () => {
  const env = {
    ...PROD_ENV,
    NEXT_PUBLIC_SUPABASE_STAGING_URL: PROD_URL,
    NEXT_PUBLIC_SUPABASE_STAGING_ANON_KEY: 'staging-anon',
    SUPABASE_STAGING_SERVICE_ROLE_KEY: 'staging-service',
  };
  assert.throws(() => getSupabasePublicConfig(env), /production project/);
  assert.throws(() => getSupabaseServiceConfig(env), /production project/);
});

test('staging mode never falls back to production keys', () => {
  const withoutAnon = {
    ...PROD_ENV,
    NEXT_PUBLIC_SUPABASE_STAGING_URL: STAGING_URL,
  };
  assert.throws(() => getSupabasePublicConfig(withoutAnon), /STAGING_ANON_KEY/);

  const withoutService = {
    ...PROD_ENV,
    NEXT_PUBLIC_SUPABASE_STAGING_URL: STAGING_URL,
    NEXT_PUBLIC_SUPABASE_STAGING_ANON_KEY: 'staging-anon',
  };
  assert.throws(() => getSupabaseServiceConfig(withoutService), /STAGING_SERVICE_ROLE_KEY/);
});

test('missing production configuration still throws instead of silently defaulting', () => {
  assert.throws(() => getSupabasePublicConfig({}), /Missing Supabase environment variables/);
  assert.throws(() => getSupabaseServiceConfig({}), /Missing Supabase service-role/);
});
