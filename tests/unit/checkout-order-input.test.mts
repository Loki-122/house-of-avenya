import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseCheckoutOrderInput } from '../../src/lib/checkout-order-input.ts';

test('checkout order input excludes browser-supplied shipping values', () => {
  const parsed = parseCheckoutOrderInput({
    addressId: 'address-1',
    idempotencyKey: 'checkout-1',
    shipping: 0,
    shippingCost: 0,
    total: 1,
  });

  assert.deepEqual(parsed, {
    ok: true,
    input: {
      addressId: 'address-1',
      idempotencyKey: 'checkout-1',
    },
  });
});
