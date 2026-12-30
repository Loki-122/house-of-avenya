import { test } from 'node:test';
import assert from 'node:assert/strict';

import { getAuthRedirect } from '../../src/lib/auth-redirect.ts';

test('uses window.location.origin in browser', () => {
  const originalWindow = globalThis.window;
  // @ts-expect-error test shim
  globalThis.window = { location: { origin: 'https://example.com' } };
  try {
    assert.equal(getAuthRedirect('/reset-password'), 'https://example.com/reset-password');
  } finally {
    globalThis.window = originalWindow;
  }
});

test('falls back to env/localhost without window', () => {
  const originalWindow = globalThis.window;
  // @ts-expect-error test shim
  delete globalThis.window;
  try {
    assert.equal(getAuthRedirect('/reset-password'), 'http://localhost:3000/reset-password');
  } finally {
    if (originalWindow) globalThis.window = originalWindow;
  }
});

test('rejects non-single-slash paths', () => {
  assert.throws(() => getAuthRedirect('reset-password'));
  assert.throws(() => getAuthRedirect('//evil.com'));
});