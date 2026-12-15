import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { parseExpiredRecoveryBatch } from '../../src/lib/payments/expired-recovery-batch.ts';

test('recovery migration serializes a finite, deterministic cursor cycle', async () => {
  const migration = await readFile(
    new URL(
      '../../supabase/migrations/20261214000004_payment_recovery_cursor.sql',
      import.meta.url,
    ),
    'utf8',
  );

  assert.match(migration, /FOR UPDATE/);
  assert.match(migration, /p_batch_limit > 100/);
  assert.match(migration, /cycle_through_created_at/);
  assert.match(migration, /\(o\.created_at, o\.id\) <= \(v_cycle_created, v_cycle_order\)/);
  assert.match(migration, /ORDER BY o\.created_at, o\.id/);
});

test('parses a 100-row recovery page in its supplied deterministic order', () => {
  const rows = Array.from({ length: 100 }, (_, index) => ({
    id: `order-${index + 1}`,
    razorpay_order_id: null,
    payment_status: 'pending',
    status: 'pending',
    total: 2500,
    created_at: new Date(Date.UTC(2026, 11, 1, 0, index)).toISOString(),
  }));

  const parsed = parseExpiredRecoveryBatch(rows);

  assert.equal(parsed?.length, 100);
  assert.equal(parsed?.[0].id, 'order-1');
  assert.equal(parsed?.[99].id, 'order-100');
});

test('rejects malformed or non-pending recovery records', () => {
  assert.equal(parseExpiredRecoveryBatch([{ id: 'order-1' }]), null);
  assert.equal(
    parseExpiredRecoveryBatch([
      {
        id: 'order-1',
        razorpay_order_id: null,
        payment_status: 'paid',
        status: 'confirmed',
        total: 2500,
      },
    ]),
    null,
  );
  assert.equal(
    parseExpiredRecoveryBatch([
      {
        id: 'order-1',
        razorpay_order_id: null,
        payment_status: 'pending',
        status: 'pending',
        total: Number.MAX_SAFE_INTEGER + 1,
      },
    ]),
    null,
  );
});
