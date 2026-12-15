import { test } from 'node:test';
import assert from 'node:assert/strict';

import { shippingFor } from '../../src/lib/format.ts';

function subtotalFor(items: { price: number; quantity: number }[]): number {
  return items.reduce((subtotal, item) => subtotal + item.price * item.quantity, 0);
}

test('a single-item order has one flat shipping fee', () => {
  const subtotal = subtotalFor([{ price: 2399, quantity: 1 }]);

  assert.equal(shippingFor(subtotal), 100);
});

test('a multi-item, multi-quantity order still has one flat shipping fee', () => {
  const subtotal = subtotalFor([
    { price: 2399, quantity: 2 },
    { price: 3249, quantity: 3 },
    ...Array.from({ length: 8 }, () => ({ price: 1599, quantity: 1 })),
  ]);

  assert.equal(shippingFor(subtotal), 100);
});

test('multiple quantities do not multiply the flat shipping fee', () => {
  const subtotal = subtotalFor([{ price: 1299, quantity: 10 }]);

  assert.equal(shippingFor(subtotal), 100);
});

test('one item, multiple items, and quantities all add shipping once to the total', () => {
  const orders = [
    [{ price: 2399, quantity: 1 }],
    [{ price: 2399, quantity: 1 }, { price: 3249, quantity: 1 }],
    [{ price: 1299, quantity: 10 }],
  ];

  for (const items of orders) {
    const subtotal = subtotalFor(items);
    assert.equal(subtotal + shippingFor(subtotal), subtotal + 100);
  }
});

test('orders below ₹2,000 pay ₹100 shipping (no free shipping)', () => {
  assert.equal(shippingFor(1999), 100);
  assert.equal(shippingFor(1000), 100);
  assert.equal(shippingFor(1), 100);
});

test('orders above ₹2,000 pay ₹100 shipping (no free shipping threshold)', () => {
  assert.equal(shippingFor(2001), 100);
  assert.equal(shippingFor(5000), 100);
  assert.equal(shippingFor(99999), 100);
});

test('no free-shipping threshold remains at ₹2,000', () => {
  assert.equal(shippingFor(2000), 100);
  assert.equal(shippingFor(2001), 100);
  assert.notEqual(shippingFor(2000), 0);
  assert.notEqual(shippingFor(2001), 0);
});
