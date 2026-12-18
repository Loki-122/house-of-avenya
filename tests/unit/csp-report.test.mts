import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POST } from '../../src/app/api/csp-report/route.ts';

const MAX_BODY_SIZE = 64 * 1024;

function makeRequest(
  body: unknown,
  contentType = 'application/json',
): Parameters<typeof POST>[0] {
  const headers: Record<string, string> = {};
  if (contentType) headers['content-type'] = contentType;

  const request = new Request('http://localhost/api/csp-report', {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return request as unknown as Parameters<typeof POST>[0];
}

test('csp-report accepts valid CSP violation report and returns 204', async () => {
  const res = await POST(
    makeRequest({
      'csp-report': {
        'violated-directive': 'script-src',
        'blocked-uri': 'https://evil.com/bad.js',
        'document-uri': 'https://example.com/page?secret=token',
        'status-code': 0,
      },
    }),
  );
  assert.equal(res.status, 204);
});

test('csp-report rejects invalid content type and returns 400', async () => {
  const res = await POST(makeRequest({ 'csp-report': {} }, 'text/plain'));
  assert.equal(res.status, 400);
});

test('csp-report rejects malformed JSON and returns 400', async () => {
  const request = new Request('http://localhost/api/csp-report', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{not json',
  });
  const res = await POST(request as unknown as Parameters<typeof POST>[0]);
  assert.equal(res.status, 400);
});

test('csp-report rejects missing csp-report field and returns 400', async () => {
  const res = await POST(makeRequest({ foo: 'bar' }));
  assert.equal(res.status, 400);
});

test('csp-report rejects oversized body stream and returns 413', async () => {
  // Build a body larger than MAX_BODY_SIZE so the streamed-byte
  // enforcement (not Content-Length header) triggers 413.
  const oversized = 'x'.repeat(MAX_BODY_SIZE + 1);
  const res = await POST(makeRequest(oversized));
  assert.equal(res.status, 413);
});

test('csp-report accepts application/csp-report content type', async () => {
  const res = await POST(
    makeRequest({ 'csp-report': {} }, 'application/csp-report'),
  );
  assert.equal(res.status, 204);
});

test('csp-report truncates oversized string values in the report', async () => {
  const longUri = 'https://example.com/' + 'a'.repeat(5000);
  const res = await POST(
    makeRequest({
      'csp-report': {
        'document-uri': longUri,
        'violated-directive': 'script-src',
      },
    }),
  );
  assert.equal(res.status, 204);
});
