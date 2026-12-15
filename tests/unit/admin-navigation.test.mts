import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyAdminNavigation,
  requiresFreshAdminLogin,
} from '../../src/lib/admin-navigation.ts';

test('a full document visit requires fresh credentials despite a cookie', () => {
  const headers = new Headers({
    accept: 'text/html',
    'sec-fetch-dest': 'document',
    'sec-fetch-mode': 'navigate',
  });

  assert.equal(
    requiresFreshAdminLogin(headers, true, new URL('http://localhost/admin')),
    true,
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

test('a document destination always requires credentials even with RSC markers', () => {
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
    true,
  );
});

test('unclassified non-document requests continue to server-side authorization', () => {
  const headers = new Headers({
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'cors',
  });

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
