import { test } from 'node:test';
import assert from 'node:assert/strict';

import { resolveRazorpayConfiguration } from '../../src/lib/payments/razorpay-config.ts';

const testSecret = 'test-secret-value';
const liveSecret = 'live-secret-value';

test('production rejects a Razorpay Test key', () => {
  const result = resolveRazorpayConfiguration({
    NODE_ENV: 'production',
    NEXT_PUBLIC_RAZORPAY_KEY_ID: 'rzp_test_validKey123',
    RAZORPAY_KEY_SECRET: testSecret,
  });

  assert.deepEqual(result, { ok: false, reason: 'mode_mismatch' });
});

test('production accepts a Razorpay Live key pair', () => {
  const result = resolveRazorpayConfiguration({
    NODE_ENV: 'production',
    NEXT_PUBLIC_RAZORPAY_KEY_ID: 'rzp_live_validKey123',
    RAZORPAY_KEY_SECRET: liveSecret,
  });

  assert.deepEqual(result, {
    ok: true,
    keyId: 'rzp_live_validKey123',
    keySecret: liveSecret,
  });
});

test('Vercel Preview continues to accept Razorpay Test credentials', () => {
  const result = resolveRazorpayConfiguration({
    NODE_ENV: 'production',
    VERCEL_ENV: 'preview',
    NEXT_PUBLIC_RAZORPAY_KEY_ID: 'rzp_test_validKey123',
    RAZORPAY_KEY_SECRET: testSecret,
  });

  assert.equal(result.ok, true);
});

test('local development continues to accept Razorpay Test credentials', () => {
  const result = resolveRazorpayConfiguration({
    NODE_ENV: 'development',
    NEXT_PUBLIC_RAZORPAY_KEY_ID: 'rzp_test_validKey123',
    RAZORPAY_KEY_SECRET: testSecret,
  });

  assert.equal(result.ok, true);
});

test('incomplete credentials are rejected without returning credential values', () => {
  const result = resolveRazorpayConfiguration({
    NODE_ENV: 'production',
    NEXT_PUBLIC_RAZORPAY_KEY_ID: 'rzp_live_validKey123',
  });

  assert.deepEqual(result, { ok: false, reason: 'missing_credentials' });
  assert.equal(JSON.stringify(result).includes('validKey123'), false);
});

test('malformed key IDs and placeholder secrets are rejected', () => {
  assert.deepEqual(
    resolveRazorpayConfiguration({
      NODE_ENV: 'development',
      NEXT_PUBLIC_RAZORPAY_KEY_ID: 'rzp_test_your_key_id_here',
      RAZORPAY_KEY_SECRET: testSecret,
    }),
    { ok: false, reason: 'invalid_credentials' },
  );
  assert.deepEqual(
    resolveRazorpayConfiguration({
      NODE_ENV: 'development',
      NEXT_PUBLIC_RAZORPAY_KEY_ID: 'rzp_test_validKey123',
      RAZORPAY_KEY_SECRET: 'your_razorpay_secret_here',
    }),
    { ok: false, reason: 'invalid_credentials' },
  );
});

test('an unknown Vercel deployment environment is rejected', () => {
  const result = resolveRazorpayConfiguration({
    NODE_ENV: 'production',
    VERCEL_ENV: 'staging',
    NEXT_PUBLIC_RAZORPAY_KEY_ID: 'rzp_live_validKey123',
    RAZORPAY_KEY_SECRET: liveSecret,
  });

  assert.deepEqual(result, {
    ok: false,
    reason: 'invalid_deployment_environment',
  });
});
