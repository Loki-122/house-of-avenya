export type CheckoutOrderInput = {
  addressId: string;
  idempotencyKey: string;
};

export type CheckoutOrderInputResult =
  | { ok: true; input: CheckoutOrderInput }
  | { ok: false; error: 'address_required' | 'idempotency_key_required' };

export function parseCheckoutOrderInput(value: unknown): CheckoutOrderInputResult {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, error: 'address_required' };
  }

  const body = value as Record<string, unknown>;
  if (typeof body.addressId !== 'string' || !body.addressId) {
    return { ok: false, error: 'address_required' };
  }
  if (typeof body.idempotencyKey !== 'string' || !body.idempotencyKey) {
    return { ok: false, error: 'idempotency_key_required' };
  }

  return {
    ok: true,
    input: {
      addressId: body.addressId,
      idempotencyKey: body.idempotencyKey,
    },
  };
}
