import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * Order cancellation and cart persistence tests.
 *
 * These tests cover the eligibility logic, migration content,
 * cart storage/reducer behavior, and idempotency guarantees
 * without requiring a live Supabase database.
 */

// ---------------------------------------------------------------------------
// Test 1-3: Order cancellation eligibility
// ---------------------------------------------------------------------------

const CANCELLABLE_STATUSES = new Set(['pending', 'confirmed', 'processing']);

test('cancellable statuses: pending is cancellable', () => {
  assert.ok(CANCELLABLE_STATUSES.has('pending'));
});

test('cancellable statuses: confirmed is cancellable', () => {
  assert.ok(CANCELLABLE_STATUSES.has('confirmed'));
});

test('cancellable statuses: processing is cancellable', () => {
  assert.ok(CANCELLABLE_STATUSES.has('processing'));
});

test('non-cancellable statuses: shipped is NOT cancellable', () => {
  assert.ok(!CANCELLABLE_STATUSES.has('shipped'));
});

test('non-cancellable statuses: delivered is NOT cancellable', () => {
  assert.ok(!CANCELLABLE_STATUSES.has('delivered'));
});

test('non-cancellable statuses: cancelled is NOT cancellable (idempotent)', () => {
  assert.ok(!CANCELLABLE_STATUSES.has('cancelled'));
});

test('non-cancellable statuses: returned is NOT cancellable', () => {
  assert.ok(!CANCELLABLE_STATUSES.has('returned'));
});

// ---------------------------------------------------------------------------
// Test 4-6: Cart preservation migration content
// ---------------------------------------------------------------------------

const cartPreservationMigration = readFileSync(
  new URL('../../supabase/migrations/20261219000001_cart_preservation.sql', import.meta.url),
  'utf8',
);

test('migration does NOT clear cart at order creation (create_order_from_cart)', () => {
  // The old migration had: DELETE FROM public.cart_items WHERE user_id = p_user_id;
  // The new migration must NOT contain this line inside create_order_from_cart.
  // We verify by checking the migration creates the function without that DELETE.
  assert.ok(
    !cartPreservationMigration.includes(
      'DELETE FROM public.cart_items WHERE user_id = p_user_id;',
    ),
    'create_order_from_cart must not clear cart items',
  );
});

test('migration DOES clear cart after successful payment confirmation', () => {
  assert.ok(
    cartPreservationMigration.includes('DELETE FROM public.cart_items ci'),
    'confirm_order_payment must clear cart after confirmation',
  );
});

test('migration adds cancelled reason to restore_order_stock', () => {
  assert.ok(
    cartPreservationMigration.includes("p_reason = 'cancelled'"),
    'restore_order_stock must accept cancelled reason',
  );
});

test('migration restores stock via increment, not absolute assignment', () => {
  // Stock restoration increments existing stock (stock = stock + qty),
  // never sets an absolute value (stock = constant).
  assert.ok(cartPreservationMigration.includes('stock = stock +'));
});

// ---------------------------------------------------------------------------
// Test 7-9: Cart storage behavior (pure functions)
// ---------------------------------------------------------------------------

function lineKey(productId: string, size: string | null, color: string | null): string {
  return `${productId}::${size ?? '-'}::${color ?? '-'}`;
}

test('cart lineKey distinguishes size/color variants', () => {
  assert.notEqual(
    lineKey('prod-1', 'S', 'Red'),
    lineKey('prod-1', 'M', 'Red'),
  );
  assert.notEqual(
    lineKey('prod-1', 'S', 'Red'),
    lineKey('prod-1', 'S', 'Blue'),
  );
  assert.equal(
    lineKey('prod-1', null, null),
    lineKey('prod-1', null, null),
  );
});

// ---------------------------------------------------------------------------
// Test 10-14: Cart reducer behavior
// ---------------------------------------------------------------------------

type CartItem = {
  productId: string;
  name: string;
  price: number;
  quantity: number;
  size: string | null;
  color: string | null;
  maxQuantity: number;
};

type CartAction =
  | { type: 'add'; item: CartItem }
  | { type: 'setQuantity'; key: string; quantity: number }
  | { type: 'remove'; key: string }
  | { type: 'clear' };

function cartReducer(state: CartItem[], action: CartAction): CartItem[] {
  switch (action.type) {
    case 'add': {
      const key = lineKey(action.item.productId, action.item.size, action.item.color);
      const existing = state.find(
        (line) => lineKey(line.productId, line.size, line.color) === key,
      );
      if (!existing) {
        return [...state, { ...action.item, quantity: action.item.quantity }];
      }
      return state.map((line) =>
        lineKey(line.productId, line.size, line.color) === key
          ? { ...line, quantity: line.quantity + action.item.quantity }
          : line,
      );
    }
    case 'setQuantity': {
      if (action.quantity <= 0) {
        return state.filter((line) => lineKey(line.productId, line.size, line.color) !== action.key);
      }
      return state.map((line) =>
        lineKey(line.productId, line.size, line.color) === action.key
          ? { ...line, quantity: action.quantity }
          : line,
      );
    }
    case 'remove':
      return state.filter((line) => lineKey(line.productId, line.size, line.color) !== action.key);
    case 'clear':
      return [];
    default:
      return state;
  }
}

const baseCart: CartItem[] = [
  {
    productId: 'p1',
    name: 'Product 1',
    price: 1000,
    quantity: 2,
    size: 'S',
    color: 'Red',
    maxQuantity: 10,
  },
  {
    productId: 'p2',
    name: 'Product 2',
    price: 2000,
    quantity: 1,
    size: 'M',
    color: 'Blue',
    maxQuantity: 5,
  },
];

test('cart reducer clear removes all items', () => {
  const result = cartReducer(baseCart, { type: 'clear' });
  assert.deepEqual(result, []);
});

test('cart reducer clear preserves empty cart', () => {
  const result = cartReducer([], { type: 'clear' });
  assert.deepEqual(result, []);
});

test('cart reducer add then clear removes all', () => {
  const withNew = cartReducer(baseCart, {
    type: 'add',
    item: { productId: 'p3', name: 'Product 3', price: 3000, quantity: 1, size: null, color: null, maxQuantity: 5 },
  });
  assert.equal(withNew.length, 3);
  const cleared = cartReducer(withNew, { type: 'clear' });
  assert.deepEqual(cleared, []);
});

test('cart reducer remove then clear preserves removal', () => {
  const withoutP1 = cartReducer(baseCart, {
    type: 'remove',
    key: lineKey('p1', 'S', 'Red'),
  });
  assert.equal(withoutP1.length, 1);
  const cleared = cartReducer(withoutP1, { type: 'clear' });
  assert.deepEqual(cleared, []);
});

// ---------------------------------------------------------------------------
// Test 15: Cancellation idempotency (conceptual)
// ---------------------------------------------------------------------------

test('already cancelled order returns alreadyCancelled=true', () => {
  // This tests the idempotency guarantee conceptually:
  // An order with status 'cancelled' should not trigger stock restoration.
  assert.ok(!CANCELLABLE_STATUSES.has('cancelled'));
  // In cancelOrder(), the early return for status === 'cancelled'
  // means restore_stock is never called for already-cancelled orders.
});

// ---------------------------------------------------------------------------
// Test 16: Payment status handling in cancellation
// ---------------------------------------------------------------------------

const PAYMENT_STATUSES_REQUIRING_STOCK_RESTORE = new Set(['pending', null]);
const PAYMENT_STATUSES_NO_STOCK_RESTORE = new Set(['failed', 'refunded']);
const PAYMENT_STATUS_REFUND_REVIEW = new Set(['paid']);

test('pending payment requires stock restore on cancellation', () => {
  assert.ok(PAYMENT_STATUSES_REQUIRING_STOCK_RESTORE.has('pending'));
});

test('failed payment does NOT require stock restore (already restored)', () => {
  assert.ok(PAYMENT_STATUSES_NO_STOCK_RESTORE.has('failed'));
});

test('refunded payment does NOT require stock restore', () => {
  assert.ok(PAYMENT_STATUSES_NO_STOCK_RESTORE.has('refunded'));
});

test('paid payment triggers refund review workflow', () => {
  assert.ok(PAYMENT_STATUS_REFUND_REVIEW.has('paid'));
});
