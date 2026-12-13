import { test } from 'node:test';
import assert from 'node:assert/strict';

import { isRetryableDbError, rpcWithRetries } from '../../src/lib/payments/db-retry.ts';

test('isRetryableDbError recognises transient errors', () => {
  assert.equal(isRetryableDbError({ code: '40P01' }), true);
  assert.equal(isRetryableDbError({ code: '40001' }), true);
  assert.equal(isRetryableDbError({ message: 'deadlock detected' }), true);
  assert.equal(isRetryableDbError({ message: 'serialization failure' }), true);
});

test('isRetryableDbError rejects permanent errors', () => {
  assert.equal(isRetryableDbError({ code: '23505', message: 'duplicate key' }), false);
  assert.equal(isRetryableDbError({ message: 'permission denied' }), false);
  assert.equal(isRetryableDbError(null), false);
  assert.equal(isRetryableDbError('40P01'), false);
});

test('rpcWithRetries retries transient errors then succeeds', async () => {
  let calls = 0;
  const result = await rpcWithRetries(
    async () => {
      calls += 1;
      if (calls < 3) return { data: null, error: { code: '40P01' } };
      return { data: { status: 'ok' }, error: null };
    },
    3,
    1,
  );
  assert.equal(calls, 3);
  assert.deepEqual(result, { data: { status: 'ok' }, error: null });
});

test('rpcWithRetries does not retry permanent errors', async () => {
  let calls = 0;
  const result = await rpcWithRetries(
    async () => {
      calls += 1;
      return { data: null, error: { code: '23505', message: 'duplicate' } };
    },
    3,
    1,
  );
  assert.equal(calls, 1);
  assert.equal(result.error?.code, '23505');
});

test('rpcWithRetries stops after exhausting attempts', async () => {
  let calls = 0;
  const result = await rpcWithRetries(
    async () => {
      calls += 1;
      return { data: null, error: { code: '40001' } };
    },
    3,
    1,
  );
  assert.equal(calls, 3);
  assert.equal(result.error?.code, '40001');
});