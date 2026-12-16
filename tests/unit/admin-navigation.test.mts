import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyAdminNavigation,
  requiresFreshAdminLogin,
} from '../../src/lib/admin-navigation.ts';

function documentHeaders(): Headers {
  return new Headers({
    accept: 'text/html',
    'sec-fetch-dest': 'document',
    'sec-fetch-mode': 'navigate',
  });
}

function nondocHeaders(): Headers {
  return new Headers({
    accept: 'text/x-component',
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'cors',
  });
}

test('document request with a valid admin cookie is not redirected', () => {
  const headers = documentHeaders();
  assert.equal(
    requiresFreshAdminLogin(headers, true, new URL('http://localhost/admin/inventory')),
    false,
  );
});

test('document request without a cookie is not redirected by middleware', () => {
  const headers = documentHeaders();
  assert.equal(
    requiresFreshAdminLogin(headers, false, new URL('http://localhost/admin/inventory')),
    false,
  );
});

test('post-login RSC navigation is not mistaken for a document by fetch metadata', () => {
  const headers = new Headers({
    accept: 'text/html',
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'navigate',
  });
  const url = new URL('http://localhost/admin?_rsc=flight');

  assert.deepEqual(classifyAdminNavigation(headers, url), {
    isDocumentRequest: false,
    condition: 'rsc_query_parameter',
  });
  assert.equal(requiresFreshAdminLogin(headers, true, url), false);
});

test('Next.js RSC headers preserve the cookie for server-side authorization', () => {
  const headers = new Headers({
    accept: 'text/x-component',
    rsc: '1',
    'next-router-state-tree': '["",{"children":["admin",{}]}]',
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'cors',
  });

  assert.equal(
    requiresFreshAdminLogin(
      headers,
      true,
      new URL('http://localhost/admin?_rsc=flight'),
    ),
    false,
  );
});

test('an RSC request without an admin cookie is still rejected', () => {
  const headers = new Headers({
    rsc: '1',
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'cors',
  });

  assert.equal(
    requiresFreshAdminLogin(
      headers,
      false,
      new URL('http://localhost/admin?_rsc=flight'),
    ),
    true,
  );
});

test('document destination with RSC markers is handled by server-side guard', () => {
  const headers = new Headers({
    accept: 'text/x-component',
    rsc: '1',
    'sec-fetch-dest': 'document',
    'sec-fetch-mode': 'navigate',
  });

  assert.equal(
    requiresFreshAdminLogin(
      headers,
      true,
      new URL('http://localhost/admin?_rsc=flight'),
    ),
    false,
  );
  assert.equal(
    requiresFreshAdminLogin(
      headers,
      false,
      new URL('http://localhost/admin?_rsc=flight'),
    ),
    false,
  );
});

test('unclassified non-document requests continue to server-side authorization', () => {
  const headers = nondocHeaders();

  assert.equal(
    requiresFreshAdminLogin(headers, true, new URL('http://localhost/admin')),
    false,
  );
  assert.equal(
    requiresFreshAdminLogin(headers, false, new URL('http://localhost/admin')),
    true,
  );
});

test('server action requests without an admin cookie are rejected', () => {
  const headers = new Headers({
    accept: 'text/x-component',
    'next-action': 'action-id',
    'next-router-state-tree': '["",{"children":["admin",{}]}]',
  });

  assert.equal(
    requiresFreshAdminLogin(headers, false, new URL('http://localhost/admin')),
    true,
  );
});

test('navigation classification behaviour remains correct', () => {
  assert.deepEqual(classifyAdminNavigation(documentHeaders(), new URL('http://localhost/admin')), {
    isDocumentRequest: true,
    condition: 'document_destination',
  });

  assert.deepEqual(classifyAdminNavigation(nondocHeaders(), new URL('http://localhost/admin')), {
    isDocumentRequest: false,
    condition: 'rsc_accept_header',
  });

  const navHeaders = new Headers({ 'sec-fetch-mode': 'navigate' });
  assert.deepEqual(classifyAdminNavigation(navHeaders, new URL('http://localhost/admin')), {
    isDocumentRequest: true,
    condition: 'navigation_mode',
  });
});
