import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildContentSecurityPolicy,
  CSP_REPORT_URI,
  RAZORPAY_API,
  RAZORPAY_CHECKOUT_SCRIPT,
  RAZORPAY_LUMBERJACK,
} from '../../src/lib/csp.ts';

const SUPABASE_URL = 'https://fyfbxtzjvjzmbzprubiy.supabase.co';

function directiveValue(csp: string, directive: string): string | null {
  const match = csp.match(new RegExp(`${directive}\\s+([^;]+)(?:;|$)`));
  return match ? match[1].trim() : null;
}

test('production CSP includes checkout.razorpay.com in script-src', () => {
  const csp = buildContentSecurityPolicy(false);
  const scriptSrc = directiveValue(csp, 'script-src');
  assert.ok(scriptSrc?.includes(RAZORPAY_CHECKOUT_SCRIPT));
});

test('production CSP does not include unsafe-eval', () => {
  const csp = buildContentSecurityPolicy(false);
  const scriptSrc = directiveValue(csp, 'script-src');
  assert.ok(!scriptSrc?.includes("'unsafe-eval'"));
});

test('production CSP includes api.razorpay.com in frame-src', () => {
  const csp = buildContentSecurityPolicy(false);
  const frameSrc = directiveValue(csp, 'frame-src');
  assert.ok(frameSrc?.includes(RAZORPAY_API));
});

test('production CSP includes checkout.razorpay.com in frame-src', () => {
  const csp = buildContentSecurityPolicy(false);
  const frameSrc = directiveValue(csp, 'frame-src');
  assert.ok(frameSrc?.includes(RAZORPAY_CHECKOUT_SCRIPT));
});

test('production CSP includes lumberjack.razorpay.com in connect-src', () => {
  const csp = buildContentSecurityPolicy(false);
  const connectSrc = directiveValue(csp, 'connect-src');
  assert.ok(connectSrc?.includes(RAZORPAY_LUMBERJACK));
});

test('production CSP includes api.razorpay.com in connect-src', () => {
  const csp = buildContentSecurityPolicy(false);
  const connectSrc = directiveValue(csp, 'connect-src');
  assert.ok(connectSrc?.includes(RAZORPAY_API));
});

test('production CSP includes Supabase URL in connect-src', () => {
  const csp = buildContentSecurityPolicy(false);
  const connectSrc = directiveValue(csp, 'connect-src');
  assert.ok(connectSrc?.includes(SUPABASE_URL));
});

test('production CSP includes Supabase URL in img-src', () => {
  const csp = buildContentSecurityPolicy(false);
  const imgSrc = directiveValue(csp, 'img-src');
  assert.ok(imgSrc?.includes(SUPABASE_URL));
});

test('production CSP sets frame-ancestors none', () => {
  const csp = buildContentSecurityPolicy(false);
  const frameAncestors = directiveValue(csp, 'frame-ancestors');
  assert.equal(frameAncestors, "'none'");
});

test('production CSP sets object-src none', () => {
  const csp = buildContentSecurityPolicy(false);
  const objectSrc = directiveValue(csp, 'object-src');
  assert.equal(objectSrc, "'none'");
});

test('production CSP does not use wildcards', () => {
  const csp = buildContentSecurityPolicy(false);
  assert.ok(!csp.includes('*'));
});

test('production CSP does not disable CSP', () => {
  const csp = buildContentSecurityPolicy(false);
  assert.ok(csp.length > 0);
  assert.ok(csp.includes("default-src 'self'"));
});

test('development CSP includes unsafe-eval', () => {
  const csp = buildContentSecurityPolicy(true);
  const scriptSrc = directiveValue(csp, 'script-src');
  assert.ok(scriptSrc?.includes("'unsafe-eval'"));
});

test('development CSP still includes Razorpay origins', () => {
  const csp = buildContentSecurityPolicy(true);
  assert.ok(csp.includes(RAZORPAY_CHECKOUT_SCRIPT));
  assert.ok(csp.includes(RAZORPAY_API));
  assert.ok(csp.includes(RAZORPAY_LUMBERJACK));
});

test('CSP contains no duplicate Content-Security-Policy headers issue — single policy string', () => {
  const csp = buildContentSecurityPolicy(false);
  // The policy should be a single semicolon-separated string, not duplicated
  const cspCount = (csp.match(/default-src/g) || []).length;
  assert.equal(cspCount, 1);
});

test('production CSP includes report-uri pointing at /api/csp-report', () => {
  const csp = buildContentSecurityPolicy(false);
  const reportUri = directiveValue(csp, 'report-uri');
  assert.equal(reportUri, CSP_REPORT_URI);
});
