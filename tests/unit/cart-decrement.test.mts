import { test } from 'node:test';
import assert from 'node:assert/strict';

import { shippingFor } from '../../src/lib/format.ts';

const MAX_LINE_QUANTITY = 10;

/** Line identity: same product in a different size or colour is a different line. */
function lineKey(productId: string, size: string | null, color: string | null): string {
  return `${productId}::${size ?? '-'}::${color ?? '-'}`;
}

function clampQuantity(quantity: number, maxQuantity: number): number {
  const ceiling = Math.min(MAX_LINE_QUANTITY, Math.floor(maxQuantity));
  if (ceiling < 1) return 0;
  return Math.min(Math.max(1, Math.floor(quantity)), ceiling);
}

interface CartLine {
  productId: string;
  size: string | null;
  color: string | null;
  price: number;
  quantity: number;
  maxQuantity: number;
}

function cartReducer(state: CartLine[], action: { type: string; key?: string; quantity?: number; item?: CartLine }): CartLine[] {
  switch (action.type) {
    case 'setQuantity': {
      if (action.quantity !== undefined && action.quantity <= 0) {
        return state.filter((line) => lineKey(line.productId, line.size, line.color) !== action.key);
      }
      return state.map((line) => {
        if (lineKey(line.productId, line.size, line.color) !== action.key) return line;
        const clamped = clampQuantity(action.quantity ?? 0, line.maxQuantity);
        return clamped > 0 ? { ...line, quantity: clamped } : line;
      });
    }
    case 'remove':
      return state.filter((line) => lineKey(line.productId, line.size, line.color) !== action.key);
    default:
      return state;
  }
}

function makeItem(overrides: Partial<CartLine> = {}): CartLine {
  return {
    productId: 'prod-1',
    size: 'M',
    color: 'Red',
    price: 1000,
    quantity: 1,
    maxQuantity: 10,
    ...overrides,
  };
}

function keyOf(item: CartLine): string {
  return lineKey(item.productId, item.size, item.color);
}

function totalsFor(items: CartLine[]): { subtotal: number; shipping: number; total: number } {
  const subtotal = items.reduce((total, line) => total + line.price * line.quantity, 0);
  const shipping = shippingFor(subtotal);
  return { subtotal, shipping, total: subtotal + shipping };
}

console.log('=== cart decrement / remove-at-one tests ===');

test('decrementing quantity greater than 1 reduces it by one', () => {
  const items = [makeItem({ quantity: 3 })];
  const result = cartReducer(items, { type: 'setQuantity', key: keyOf(items[0]), quantity: items[0].quantity - 1 });
  assert.equal(result.length, 1);
  assert.equal(result[0].quantity, 2);
});

test('decrementing quantity of 2 leaves a single unit', () => {
  const items = [makeItem({ quantity: 2 })];
  const result = cartReducer(items, { type: 'setQuantity', key: keyOf(items[0]), quantity: items[0].quantity - 1 });
  assert.equal(result.length, 1);
  assert.equal(result[0].quantity, 1);
});

test('decrementing quantity of 1 removes the item entirely', () => {
  const items = [makeItem({ quantity: 1 })];
  const result = cartReducer(items, { type: 'setQuantity', key: keyOf(items[0]), quantity: items[0].quantity - 1 });
  assert.equal(result.length, 0, 'Item at quantity 1 should be removed, not left at 0');
});

test('decrement removes only the targeted variant line', () => {
  const items = [
    makeItem({ quantity: 1, size: 'M', color: 'Red' }),
    makeItem({ quantity: 5, size: 'L', color: 'Red' }),
  ];
  const result = cartReducer(items, { type: 'setQuantity', key: keyOf(items[0]), quantity: items[0].quantity - 1 });
  assert.equal(result.length, 1);
  assert.equal(result[0].size, 'L');
  assert.equal(result[0].quantity, 5);
});

test('removing the last item recalculates subtotal, shipping and total to zero', () => {
  const items = [makeItem({ quantity: 1, price: 1500 })];
  const after = cartReducer(items, { type: 'setQuantity', key: keyOf(items[0]), quantity: 0 });
  assert.equal(after.length, 0);
  const { subtotal, shipping, total } = totalsFor(after);
  assert.equal(subtotal, 0);
  assert.equal(shipping, 0);
  assert.equal(total, 0);
});

test('decrementing a multi-item cart recalculates totals correctly', () => {
  const items = [
    makeItem({ quantity: 2, price: 1000 }),
    makeItem({ quantity: 1, price: 500, size: 'L' }),
  ];
  const before = totalsFor(items);
  assert.equal(before.subtotal, 2500);
  assert.equal(before.total, 2600);

  const after = cartReducer(items, { type: 'setQuantity', key: keyOf(items[0]), quantity: items[0].quantity - 1 });
  assert.equal(after.length, 2);
  assert.equal(after[0].quantity, 1);
  const { subtotal, shipping, total } = totalsFor(after);
  assert.equal(subtotal, 1500);
  assert.equal(shipping, 100);
  assert.equal(total, 1600);
});

console.log('=== cart decrement tests complete ===');
