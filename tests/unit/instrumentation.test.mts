import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  shouldLogError,
  sanitizePath,
  onRequestError,
} from '../../src/instrumentation.ts';

test('sanitizePath strips query string', () => {
  assert.equal(
    sanitizePath('/admin/products?id=123&secret=abc'),
    '/admin/products',
  );
});

test('sanitizePath strips hash', () => {
  assert.equal(sanitizePath('/checkout#section'), '/checkout');
});

test('sanitizePath strips query and hash together', () => {
  assert.equal(sanitizePath('/api/pay?x=1#frag'), '/api/pay');
});

test('sanitizePath preserves plain path', () => {
  assert.equal(sanitizePath('/admin/products'), '/admin/products');
});

test('shouldLogError returns a boolean', () => {
  assert.ok(typeof shouldLogError() === 'boolean');
});

test('onRequestError logs safe fields and strips sensitive data', async () => {
  const logged: unknown[] = [];
  const originalError = console.error;
  console.error = (...args: unknown[]) => {
    logged.push(args);
  };

  try {
    const error = new Error('Server Components render failed') as Error & {
      digest?: string;
    };
    error.digest = '987654321';

    await onRequestError({
      error,
      request: new Request(
        'http://localhost/admin/products?token=secret&key=val',
        { method: 'GET' },
      ) as unknown as Parameters<typeof onRequestError>[0]['request'],
      event: {},
    });

    assert.equal(logged.length, 1);
    const logMessage = JSON.stringify(logged[0]);
    assert.ok(logMessage.includes('[server-error]'));
    assert.ok(logMessage.includes('Server Components render failed'));
    assert.ok(logMessage.includes('987654321'));
    assert.ok(logMessage.includes('GET'));
    assert.ok(logMessage.includes('/admin/products'));
    assert.ok(!logMessage.includes('token=secret'));
    assert.ok(!logMessage.includes('key=val'));
    assert.ok(!logMessage.includes('secret'));
  } finally {
    console.error = originalError;
  }
});

test('onRequestError does not log stack or request body', async () => {
  const logged: unknown[] = [];
  const originalError = console.error;
  console.error = (...args: unknown[]) => {
    logged.push(args);
  };

  try {
    const error = new Error('Boom') as Error & { digest?: string };
    error.digest = 'digest-1';

    await onRequestError({
      error,
      request: new Request('http://localhost/checkout', { method: 'POST' }) as unknown as Parameters<typeof onRequestError>[0]['request'],
      event: {},
    });

    const logMessage = JSON.stringify(logged[0]);
    assert.ok(!logMessage.includes('stack'));
    assert.ok(!logMessage.includes('body'));
    assert.ok(logMessage.includes('/checkout'));
  } finally {
    console.error = originalError;
  }
});
