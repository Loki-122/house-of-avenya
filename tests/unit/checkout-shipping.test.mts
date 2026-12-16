import { test } from 'node:test';
import assert from 'node:assert/strict';

import { FLAT_SHIPPING_RATE, shippingFor } from '../../src/lib/format.ts';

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

test('empty or invalid subtotals have no shipping charge', () => {
  assert.equal(shippingFor(0), 0);
  assert.equal(shippingFor(-500), 0);
  assert.equal(shippingFor(Number.NaN), 0);
  assert.equal(shippingFor(Number.POSITIVE_INFINITY), 0);
});

test('flat rate constant matches the per-order fee used in totals', () => {
  assert.equal(FLAT_SHIPPING_RATE, 100);
  for (const subtotal of [1, 749, 1999, 2000, 2399, 3249, 99999]) {
    assert.equal(shippingFor(subtotal), FLAT_SHIPPING_RATE);
  }
});

test('order totals convert to integer paise for payment without rounding drift', () => {
  const orders = [
    [{ price: 2399, quantity: 1 }],
    [{ price: 749, quantity: 2 }, { price: 849, quantity: 1 }],
    [{ price: 3249, quantity: 3 }],
  ];

  for (const items of orders) {
    const subtotal = subtotalFor(items);
    const total = subtotal + shippingFor(subtotal);
    assert.equal(Number.isInteger(total), true);
    assert.equal(total * 100, (subtotal + 100) * 100);
  }
});
