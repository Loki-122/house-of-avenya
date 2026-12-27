import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * Atomic cancel_order stock-restoration tests.
 *
 * NOTE ON SCOPE:
 *   A PostgreSQL test instance is not available in this environment and
 *   Production writes are forbidden, so the following are STATIC/DESIGN
 *   assertions over the migration text plus pure invariants. They verify the
 *   implementation's structure and ordering. True transactional tests
 *   (restore-exactly-once, rollback-on-failed-restore, concurrent-confirm
 *   consistency) require a live PostgreSQL and are NOT executed here.
 */

const migration = readFileSync(
  new URL('../../supabase/migrations/20261227000002_atomic_cancel_order.sql', import.meta.url),
  'utf8',
);

const restorationMigration = readFileSync(
  new URL('../../supabase/migrations/20261113000002_restoration_ledger.sql', import.meta.url),
  'utf8',
);

const restoreCancelMigration = readFileSync(
  new URL('../../supabase/migrations/20261227000003_restore_order_stock_accepts_cancel_reason.sql', import.meta.url),
  'utf8',
);

// The cancel_order function body only (excludes the header comment).
const bodyStart = migration.indexOf('AS $$');
const bodyEnd = migration.lastIndexOf('$$;');
const body = bodyStart > -1 && bodyEnd > bodyStart ? migration.slice(bodyStart, bodyEnd + 3) : '';

// ---------------------------------------------------------------------------
// Static: stock restoration is present and ordered after cancellation
// ---------------------------------------------------------------------------

test('cancel_order calls restore_order_stock(p_order_id, cancelled)', () => {
  assert.ok(
    migration.includes("restore_order_stock(p_order_id, 'cancelled')"),
    'cancel_order must restore stock with reason cancelled',
  );
});

test('stock restoration happens AFTER the guarded cancellation UPDATE', () => {
  const updateIdx = body.indexOf("SET status = 'cancelled'");
  const restoreIdx = body.indexOf("v_restore := public.restore_order_stock(p_order_id, 'cancelled')");
  assert.ok(updateIdx > -1, 'guarded status UPDATE must exist');
  assert.ok(restoreIdx > updateIdx, 'restore must follow the cancellation UPDATE (same tx)');
});

test('cancel_order does not decrement stock directly (delegates to restore_order_stock)', () => {
  // Restoration must go through the ledger-guarded restore_order_stock, which
  // increments stock (stock = stock + qty). No direct decrement here.
  assert.ok(
    !migration.includes('stock = stock -'),
    'cancel_order must not decrement stock directly',
  );
});

// ---------------------------------------------------------------------------
// Static: restoration failure rolls back the whole transaction
// ---------------------------------------------------------------------------

test('restoration failure is not swallowed (no EXCEPTION handler in function body)', () => {
  // restore_order_stock is called and its result captured; any raised error
  // propagates, rolling back the status UPDATE and the audit insert. There is
  // deliberately no EXCEPTION block that would swallow the failure.
  assert.ok(
    body.includes('v_restore := public.restore_order_stock('),
    'restore result must be captured in v_restore',
  );
  assert.ok(
    !body.includes('EXCEPTION'),
    'cancel_order function body must not contain an EXCEPTION handler that swallows restoration failure',
  );
});

test('audit event is inserted only after restoration and records the outcome', () => {
  const restoreIdx = migration.indexOf("restore_order_stock(p_order_id, 'cancelled')");
  const eventIdx = migration.indexOf("'cancelled_by_user'");
  assert.ok(restoreIdx > -1, 'restore call must exist');
  assert.ok(eventIdx > restoreIdx, 'audit event must follow restoration');
  assert.ok(
    migration.includes("INSERT INTO public.order_payment_events(order_id, event, actor, detail)"),
    'cancellation must write an audit event',
  );
  assert.ok(
    migration.includes("'restoration_status', v_restore ->> 'status'"),
    'audit detail must record the restoration outcome',
  );
});

// ---------------------------------------------------------------------------
// Static: non-cancellable guarantees preserved (paid/refunded/authorised/captured)
// ---------------------------------------------------------------------------

test('paid/refunded, terminal, and authorised/captured orders remain non-cancellable', () => {
  assert.ok(
    migration.includes("'already_paid_or_refunded'"),
    'paid/refunded must be non-cancellable',
  );
  assert.ok(
    migration.includes("'terminal_order_status'"),
    'terminal order status must be non-cancellable',
  );
  assert.ok(
    migration.includes("'authorised_or_captured'"),
    'authorised/captured/confirmed must be non-cancellable',
  );
  assert.ok(
    migration.includes("'authorized',"),
    'authorised event must block cancellation',
  );
  assert.ok(
    migration.includes("'authorized_hold',"),
    'authorized_hold event must block cancellation',
  );
  assert.ok(
    migration.includes("'captured',"),
    'captured event must block cancellation',
  );
  assert.ok(
    migration.includes("'captured_use_confirm',"),
    'captured_use_confirm event must block cancellation',
  );
  assert.ok(
    migration.includes("'confirmed'"),
    'confirmed event must block cancellation',
  );
});

// ---------------------------------------------------------------------------
// Static: row locking preserved against confirm/fail
// ---------------------------------------------------------------------------

test('cancel_order locks the order row FOR UPDATE', () => {
  assert.ok(
    migration.includes('FOR UPDATE'),
    'cancel_order must lock the order row FOR UPDATE',
  );
});

// ---------------------------------------------------------------------------
// Static: permissions / idempotency / ledger reliance
// ---------------------------------------------------------------------------

test('cancel_order is SECURITY INVOKER, service_role-only, with restore privileges', () => {
  assert.ok(
    migration.includes('SECURITY INVOKER'),
    'cancel_order must be SECURITY INVOKER',
  );
  assert.ok(
    migration.includes('GRANT EXECUTE ON FUNCTION public.cancel_order(uuid) TO service_role;'),
    'cancel_order must be executable by service_role',
  );
  assert.ok(
    migration.includes('REVOKE EXECUTE ON FUNCTION public.cancel_order(uuid) FROM authenticated;'),
    'cancel_order must not be executable by authenticated clients',
  );
  // restore_order_stock privileges (needed by the in-function call)
  for (const tbl of [
    'public.order_items',
    'public.product_variants',
    'public.order_stock_restorations',
    'public.order_item_restorations',
    'public.order_restoration_discrepancies',
  ]) {
    assert.ok(
      new RegExp(`GRANT .+ ON TABLE ${tbl} TO service_role`).test(migration),
      `missing service_role grant for ${tbl}`,
    );
  }
});

test('duplicate cancellation cannot re-restore (terminality + idempotent restore)', () => {
  // After a successful cancel the order is 'cancelled' -> terminal -> the next
  // cancel_order returns not_cancellable (terminal_order_status). Additionally
  // restore_order_stock is ledger-guarded/idempotent per item, so even a
  // repeated restore cannot increment stock twice.
  assert.ok(
    migration.includes("'cancelled'") && migration.includes("terminal_order_status"),
    'cancelled status must be terminal (re-cancel blocked)',
  );
  assert.ok(
    migration.includes('restore_order_stock(p_order_id, \'cancelled\')'),
    'restoration relies on the idempotent restore_order_stock',
  );
});

// ---------------------------------------------------------------------------
// Tests 18-21: Partial stock restoration cannot be reported as successful cancel
// ---------------------------------------------------------------------------

test('cancel_order restores stock with reason cancelled', () => {
  assert.ok(
    migration.includes("restore_order_stock(p_order_id, 'cancelled')"),
    'cancel_order must restore stock with reason cancelled',
  );
});

test('cancel_order returns reconciliation_required (not cancelled) when restoration is partial', () => {
  const partialCheck =
    migration.includes("'status', 'reconciliation_required'") &&
    migration.includes("'reason', 'partial_stock_restoration'") &&
    migration.includes("'cancelled_partial_restoration'");
  assert.ok(
    partialCheck,
    'cancel_order must report partial restoration as reconciliation_required, not cancelled',
  );
});

test('cancel_order returns cancelled only when restoration is fully_restored', () => {
  assert.ok(
    migration.includes("v_restore ->> 'status'") &&
      migration.includes("'fully_restored'"),
    'cancel_order must treat fully_restored as successful cancellation',
  );
});

test('cancel_order audit records partial restoration as reconciliation_required', () => {
  assert.ok(
    migration.includes("'reconciliation_required', true"),
    'cancel_order partial restoration audit must flag reconciliation_required',
  );
  assert.ok(
    migration.includes("'restoration_status', v_restore ->> 'status'"),
    'cancel_order audit must record restoration_status detail',
  );
});

// ---------------------------------------------------------------------------
// Tests 22-24: restore_order_stock accepts 'cancelled' reason (ledger guard)
// ---------------------------------------------------------------------------

test('restore_order_stock accepts cancelled reason', () => {
  assert.ok(
    restoreCancelMigration.includes("ELSIF p_reason = 'cancelled' THEN"),
    'restore_order_stock must accept cancelled reason',
  );
});

test('restore_order_stock requires order status cancelled for reason cancelled', () => {
  assert.ok(
    restoreCancelMigration.includes("v_order.status IS DISTINCT FROM 'cancelled'"),
    'restore_order_stock must require cancelled order status for reason cancelled',
  );
});

test('restore_order_stock does not double-restore on repeated cancel (ledger guarded)', () => {
  assert.ok(
    restoreCancelMigration.includes("ON CONFLICT (order_id) DO UPDATE"),
    'restore_order_stock marker uses ON CONFLICT DO UPDATE for idempotency',
  );
  assert.ok(
    migration.includes("'cancelled_by_user'"),
    'cancel_order writes cancellation audit event after restoration',
  );
});

// ---------------------------------------------------------------------------
// Tests 25-30: Forward migration ordering and historical preservation
// ---------------------------------------------------------------------------

test('forward migration 20261227000003 exists and updates restore_order_stock', () => {
  assert.ok(
    restoreCancelMigration.includes("CREATE OR REPLACE FUNCTION public.restore_order_stock("),
    'forward migration must redefine restore_order_stock',
  );
  assert.ok(
    restoreCancelMigration.includes("ELSIF p_reason = 'cancelled' THEN"),
    'forward migration must add cancelled reason',
  );
});

test('forward migration preserves item-level ledger idempotency', () => {
  assert.ok(
    restoreCancelMigration.includes("ON CONFLICT (order_item_id) DO NOTHING"),
    'forward migration must preserve item-level ledger ON CONFLICT',
  );
  assert.ok(
    restoreCancelMigration.includes("ON CONFLICT (order_id) DO UPDATE"),
    'forward migration must preserve order-level marker ON CONFLICT',
  );
});

test('forward migration preserves service_role permissions', () => {
  assert.ok(
    restoreCancelMigration.includes("GRANT EXECUTE ON FUNCTION public.restore_order_stock(uuid, text) TO service_role;"),
    'forward migration must grant service_role execute',
  );
  assert.ok(
    restoreCancelMigration.includes("REVOKE EXECUTE ON FUNCTION public.restore_order_stock(uuid, text) FROM PUBLIC;"),
    'forward migration must revoke public execute',
  );
});

test('historical migration 20261113000002 is preserved (no cancelled reason)', () => {
  assert.ok(
    !restorationMigration.includes("ELSIF p_reason = 'cancelled' THEN"),
    'historical migration must remain unchanged (no cancelled reason)',
  );
  assert.ok(
    restorationMigration.includes("ELSIF p_reason = 'expired' THEN"),
    'historical migration must retain expired reason',
  );
});

test('cancel_order migration references cancelled reason handled by forward migration', () => {
  assert.ok(
    migration.includes("restore_order_stock(p_order_id, 'cancelled')"),
    'cancel_order must call restore_order_stock with cancelled reason',
  );
  assert.ok(
    migration.includes("'status', 'reconciliation_required'") &&
      migration.includes("'reason', 'partial_stock_restoration'"),
    'cancel_order must handle partial restoration as reconciliation_required',
  );
});
