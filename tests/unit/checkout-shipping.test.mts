import { test } from 'node:test';
import assert from 'node:assert/strict';

import { FLAT_SHIPPING_RATE, FREE_SHIPPING_THRESHOLD, shippingFor } from '../../src/lib/format.ts';

function subtotalFor(items: { price: number; quantity: number }[]): number {
  return items.reduce((subtotal, item) => subtotal + item.price * item.quantity, 0);
}

test('a single-item order below ₹2,000 has one flat shipping fee', () => {
  const subtotal = subtotalFor([{ price: 1599, quantity: 1 }]);

  assert.equal(shippingFor(subtotal), 75);
});

test('a multi-item, multi-quantity order below ₹2,000 has one flat shipping fee', () => {
  const subtotal = subtotalFor([
    { price: 749, quantity: 2 },
    { price: 499, quantity: 1 },
  ]);

  assert.equal(shippingFor(subtotal), 75);
});

test('multiple quantities do not multiply the flat shipping fee', () => {
  const subtotal = subtotalFor([{ price: 499, quantity: 3 }]);

  assert.equal(shippingFor(subtotal), 75);
});

test('orders below ₹2,000 pay ₹75 shipping', () => {
  assert.equal(shippingFor(1999), 75);
  assert.equal(shippingFor(1000), 75);
  assert.equal(shippingFor(1), 75);
});

test('orders at or above ₹2,000 have free shipping', () => {
  assert.equal(shippingFor(2000), 0);
  assert.equal(shippingFor(2001), 0);
  assert.equal(shippingFor(5000), 0);
  assert.equal(shippingFor(99999), 0);
});

test('one item, multiple items, and quantities all add shipping once to the total below threshold', () => {
  const orders = [
    [{ price: 1599, quantity: 1 }],
    [{ price: 749, quantity: 1 }, { price: 749, quantity: 1 }],
    [{ price: 499, quantity: 2 }],
  ];

  for (const items of orders) {
    const subtotal = subtotalFor(items);
    assert.equal(subtotal + shippingFor(subtotal), subtotal + 75);
  }
});

test('empty or invalid subtotals have no shipping charge', () => {
  assert.equal(shippingFor(0), 0);
  assert.equal(shippingFor(-500), 0);
  assert.equal(shippingFor(Number.NaN), 0);
  assert.equal(shippingFor(Number.POSITIVE_INFINITY), 0);
});

test('flat rate constant matches the per-order fee used in totals', () => {
  assert.equal(FLAT_SHIPPING_RATE, 75);
  for (const subtotal of [1, 749, 1999]) {
    assert.equal(shippingFor(subtotal), FLAT_SHIPPING_RATE);
  }
});

test('free shipping threshold constant is ₹2,000', () => {
  assert.equal(FREE_SHIPPING_THRESHOLD, 2000);
});

test('order totals convert to integer paise for payment without rounding drift', () => {
  const orders = [
    [{ price: 1599, quantity: 1 }],
    [{ price: 749, quantity: 2 }, { price: 499, quantity: 1 }],
    [{ price: 1249, quantity: 1 }],
  ];

  for (const items of orders) {
    const subtotal = subtotalFor(items);
    const total = subtotal + shippingFor(subtotal);
    assert.equal(Number.isInteger(total), true);
    assert.equal(total * 100, (subtotal + 75) * 100);
  }
});

test('orders above free-shipping threshold total equals subtotal', () => {
  const orders = [
    [{ price: 2000, quantity: 1 }],
    [{ price: 1000, quantity: 2 }],
    [{ price: 5000, quantity: 1 }],
  ];

  for (const items of orders) {
    const subtotal = subtotalFor(items);
    const total = subtotal + shippingFor(subtotal);
    assert.equal(total, subtotal);
  }
});
