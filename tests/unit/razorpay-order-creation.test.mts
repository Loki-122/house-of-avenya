import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  getOrCreateRazorpayOrder,
  parseRazorpayOrderCreationClaim,
  type ProviderOrderSnapshot,
  type RazorpayOrderCreationClaim,
  type RazorpayOrderCreationGateway,
  type RazorpayOrderCreationStore,
} from '../../src/lib/payments/razorpay-order-creation.ts';

const orderId = 'website-order-1';
const userId = 'customer-1';
const claim: RazorpayOrderCreationClaim = {
  status: 'claimed',
  claimToken: 'claim-token-1',
  amountPaise: 249900,
  receipt: 'website-order-1',
  legacyReceipt: 'AVN-20261214-0001',
  orderNumber: 'AVN-20261214-0001',
};
const activeClaim: RazorpayOrderCreationClaim = {
  status: 'in_progress',
  retryAfterSeconds: 30,
  recoveryRequired: false,
  claimToken: claim.claimToken,
  amountPaise: claim.amountPaise,
  receipt: claim.receipt,
  orderNumber: claim.orderNumber,
};
const expiredClaim: RazorpayOrderCreationClaim = {
  ...activeClaim,
  recoveryRequired: true,
};
const providerOrder: ProviderOrderSnapshot = {
  id: 'order_provider_1',
  amount: claim.amountPaise,
  currency: 'INR',
  receipt: claim.receipt,
  status: 'created',
  notes: { avenya_order_id: orderId },
};
const legacyProviderOrder: ProviderOrderSnapshot = {
  ...providerOrder,
  receipt: claim.legacyReceipt,
};

test('database claim responses are validated before use', () => {
  assert.deepEqual(
    parseRazorpayOrderCreationClaim({
      status: 'claimed',
      claim_token: 'claim-token-1',
      amount_paise: claim.amountPaise,
      receipt: claim.receipt,
      legacy_receipt: claim.legacyReceipt,
      order_number: claim.orderNumber,
    }),
    claim,
  );
  assert.equal(
    parseRazorpayOrderCreationClaim({
      status: 'existing',
      razorpay_order_id: providerOrder.id,
      amount_paise: claim.amountPaise,
      provider_receipt: claim.receipt,
      order_number: claim.orderNumber,
    })?.status,
    'existing',
  );
  assert.equal(
    parseRazorpayOrderCreationClaim({
      status: 'claimed',
      claim_token: 'claim-token-1',
      amount_paise: claim.amountPaise,
      receipt: claim.receipt,
      order_number: claim.orderNumber,
    }),
    null,
  );
  assert.deepEqual(
    parseRazorpayOrderCreationClaim({
      status: 'in_progress',
      retry_after_seconds: 30,
      recovery_required: true,
      claim_token: claim.claimToken,
      amount_paise: claim.amountPaise,
      receipt: claim.receipt,
      order_number: claim.orderNumber,
    }),
    expiredClaim,
  );
  assert.equal(
    parseRazorpayOrderCreationClaim({
      status: 'in_progress',
      retry_after_seconds: 30,
      recovery_required: true,
      amount_paise: claim.amountPaise,
      receipt: claim.receipt,
      order_number: claim.orderNumber,
    }),
    null,
  );
});

function makeStore(
  claimResult: RazorpayOrderCreationClaim = claim,
  onFinalize: () => void = () => {},
  onReconciliation: () => void = () => {},
): RazorpayOrderCreationStore {
  return {
    async claim() {
      return claimResult;
    },
    async finalize() {
      onFinalize();
    },
    async requireReconciliation() {
      onReconciliation();
    },
  };
}

function makeGateway(overrides: Partial<RazorpayOrderCreationGateway> = {}) {
  return {
    async fetchById() {
      return providerOrder;
    },
    async findByReceipt() {
      return [];
    },
    async create() {
      return providerOrder;
    },
    ...overrides,
  };
}

test('creates and persists one provider order for a database claim', async () => {
  let finalizeCalls = 0;
  let createCalls = 0;

  const result = await getOrCreateRazorpayOrder({
    orderId,
    userId,
    store: makeStore(claim, () => finalizeCalls++),
    gateway: makeGateway({
      async create() {
        createCalls++;
        return providerOrder;
      },
    }),
  });

  assert.deepEqual(result, {
    status: 'ready',
    razorpayOrderId: providerOrder.id,
    amountPaise: claim.amountPaise,
    orderNumber: claim.orderNumber,
  });
  assert.equal(createCalls, 1);
  assert.equal(finalizeCalls, 1);
});

test('a pending order created by the previous route is recovered by its legacy receipt', async () => {
  let createCalls = 0;
  let finalizedReceipt = '';
  const store: RazorpayOrderCreationStore = {
    async claim() {
      return claim;
    },
    async finalize(_orderId, _token, _providerId, providerReceipt) {
      finalizedReceipt = providerReceipt;
    },
    async requireReconciliation() {},
  };

  const result = await getOrCreateRazorpayOrder({
    orderId,
    userId,
    store,
    gateway: makeGateway({
      async findByReceipt(receipt) {
        return receipt === claim.legacyReceipt ? [legacyProviderOrder] : [];
      },
      async create() {
        createCalls++;
        return providerOrder;
      },
    }),
  });

  assert.equal(result.status, 'ready');
  assert.equal(finalizedReceipt, claim.legacyReceipt);
  assert.equal(createCalls, 0);
});

test('concurrent requests use one atomic claim and create only once', async () => {
  let claimTaken = false;
  let createCalls = 0;
  const store: RazorpayOrderCreationStore = {
    async claim() {
      if (claimTaken) {
        return activeClaim;
      }
      claimTaken = true;
      return claim;
    },
    async finalize() {},
    async requireReconciliation() {},
  };
  const gateway = makeGateway({
    async create() {
      createCalls++;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return providerOrder;
    },
  });

  const results = await Promise.all([
    getOrCreateRazorpayOrder({ orderId, userId, store, gateway }),
    getOrCreateRazorpayOrder({ orderId, userId, store, gateway }),
  ]);

  assert.equal(createCalls, 1);
  assert.deepEqual(
    results.map((result) => result.status).sort(),
    ['in_progress', 'ready'],
  );
});

test('an expired claim only adopts a matching order and never creates another', async () => {
  let finalizeToken = '';
  let createCalls = 0;
  const store: RazorpayOrderCreationStore = {
    async claim() {
      return expiredClaim;
    },
    async finalize(_orderId, claimToken) {
      finalizeToken = claimToken;
    },
    async requireReconciliation() {},
  };

  const result = await getOrCreateRazorpayOrder({
    orderId,
    userId,
    store,
    gateway: makeGateway({
      async findByReceipt(receipt) {
        return receipt === expiredClaim.receipt ? [providerOrder] : [];
      },
      async create() {
        createCalls++;
        return providerOrder;
      },
    }),
  });

  assert.equal(result.status, 'ready');
  assert.equal(finalizeToken, claim.claimToken);
  assert.equal(createCalls, 0);
});

test('an expired claim without provider evidence requires reconciliation', async () => {
  let createCalls = 0;
  const result = await getOrCreateRazorpayOrder({
    orderId,
    userId,
    store: makeStore(expiredClaim),
    gateway: makeGateway({
      async findByReceipt() {
        return [];
      },
      async create() {
        createCalls++;
        return providerOrder;
      },
    }),
  });

  assert.deepEqual(result, { status: 'reconciliation_required' });
  assert.equal(createCalls, 0);
});

test('a slow create remains single-dispatch after the claim recovery window', async () => {
  let firstClaimed = false;
  let createCalls = 0;
  let createStarted: () => void = () => {};
  let resolveCreate: (order: ProviderOrderSnapshot) => void = () => {};
  const started = new Promise<void>((resolve) => {
    createStarted = resolve;
  });
  const slowOrder = new Promise<ProviderOrderSnapshot>((resolve) => {
    resolveCreate = resolve;
  });
  const store: RazorpayOrderCreationStore = {
    async claim() {
      if (firstClaimed) return expiredClaim;
      firstClaimed = true;
      return claim;
    },
    async finalize() {},
    async requireReconciliation() {},
  };
  const gateway = makeGateway({
    async findByReceipt() {
      return [];
    },
    async create() {
      createCalls++;
      createStarted();
      return slowOrder;
    },
  });

  const originalRequest = getOrCreateRazorpayOrder({
    orderId,
    userId,
    store,
    gateway,
  });
  await started;

  const retryResult = await getOrCreateRazorpayOrder({
    orderId,
    userId,
    store,
    gateway,
  });
  assert.deepEqual(retryResult, { status: 'reconciliation_required' });
  assert.equal(createCalls, 1);

  resolveCreate(providerOrder);
  assert.equal((await originalRequest).status, 'ready');
});

test('a timed-out create can only be recovered on a later retry', async () => {
  let firstClaimed = false;
  let createCalls = 0;
  const store: RazorpayOrderCreationStore = {
    async claim() {
      if (firstClaimed) return expiredClaim;
      firstClaimed = true;
      return claim;
    },
    async finalize() {},
    async requireReconciliation() {},
  };
  const result = await getOrCreateRazorpayOrder({
    orderId,
    userId,
    store,
    gateway: makeGateway({
      async findByReceipt() {
        return [];
      },
      async create() {
        createCalls++;
        throw new Error('simulated provider timeout');
      },
    }),
  });
  assert.deepEqual(result, { status: 'retryable_error' });

  const retry = await getOrCreateRazorpayOrder({
    orderId,
    userId,
    store,
    gateway: makeGateway({
      async findByReceipt() {
        return [];
      },
      async create() {
        createCalls++;
        return providerOrder;
      },
    }),
  });

  assert.deepEqual(retry, { status: 'reconciliation_required' });
  assert.equal(createCalls, 1);
});

test('a provider timeout recovers the existing order by its stable receipt', async () => {
  let canonicalLookups = 0;
  let createCalls = 0;
  let finalizeCalls = 0;

  const result = await getOrCreateRazorpayOrder({
    orderId,
    userId,
    store: makeStore(claim, () => finalizeCalls++),
    gateway: makeGateway({
      async findByReceipt(receipt) {
        if (receipt === claim.legacyReceipt) return [];
        canonicalLookups++;
        return canonicalLookups === 1 ? [] : [providerOrder];
      },
      async create() {
        createCalls++;
        throw new Error('simulated lost provider response');
      },
    }),
  });

  assert.equal(result.status, 'ready');
  assert.equal(canonicalLookups, 2);
  assert.equal(createCalls, 1);
  assert.equal(finalizeCalls, 1);
});

test('a retry discovers an order created before the previous request was interrupted', async () => {
  let createCalls = 0;
  let finalizeCalls = 0;

  const result = await getOrCreateRazorpayOrder({
    orderId,
    userId,
    store: makeStore(claim, () => finalizeCalls++),
    gateway: makeGateway({
      async findByReceipt(receipt) {
        return receipt === claim.receipt ? [providerOrder] : [];
      },
      async create() {
        createCalls++;
        return providerOrder;
      },
    }),
  });

  assert.equal(result.status, 'ready');
  assert.equal(createCalls, 0);
  assert.equal(finalizeCalls, 1);
});

test('an existing database association is reused only when the provider order is payable and matches', async () => {
  let createCalls = 0;
  const existingClaim: RazorpayOrderCreationClaim = {
    status: 'existing',
    razorpayOrderId: providerOrder.id,
    amountPaise: claim.amountPaise,
    providerReceipt: claim.receipt,
    orderNumber: claim.orderNumber,
  };

  const result = await getOrCreateRazorpayOrder({
    orderId,
    userId,
    store: makeStore(existingClaim),
    gateway: makeGateway({
      async create() {
        createCalls++;
        return providerOrder;
      },
    }),
  });

  assert.equal(result.status, 'ready');
  assert.equal(createCalls, 0);
});

test('provider amount or receipt mismatches require reconciliation, never a new order', async () => {
  let reconciliationCalls = 0;
  let createCalls = 0;

  const result = await getOrCreateRazorpayOrder({
    orderId,
    userId,
    store: makeStore(claim, () => {}, () => reconciliationCalls++),
    gateway: makeGateway({
      async findByReceipt() {
        return [{ ...providerOrder, amount: providerOrder.amount + 100 }];
      },
      async create() {
        createCalls++;
        return providerOrder;
      },
    }),
  });

  assert.deepEqual(result, { status: 'reconciliation_required' });
  assert.equal(reconciliationCalls, 1);
  assert.equal(createCalls, 0);
});

test('provider failure does not abandon or release the claim', async () => {
  let createCalls = 0;
  let finalizeCalls = 0;

  const result = await getOrCreateRazorpayOrder({
    orderId,
    userId,
    store: makeStore(claim, () => finalizeCalls++),
    gateway: makeGateway({
      async findByReceipt() {
        return [];
      },
      async create() {
        createCalls++;
        throw new Error('simulated provider timeout');
      },
    }),
  });

  assert.deepEqual(result, { status: 'retryable_error' });
  assert.equal(createCalls, 1);
  assert.equal(finalizeCalls, 0);
});

test('ambiguous provider outcome cannot trigger another create request', async () => {
  let createCalls = 0;
  let finalizeCalls = 0;

  const result = await getOrCreateRazorpayOrder({
    orderId,
    userId,
    store: makeStore(claim, () => finalizeCalls++),
    gateway: makeGateway({
      async findByReceipt() {
        return [providerOrder, { ...providerOrder, id: 'order_provider_2' }];
      },
      async create() {
        createCalls++;
        return providerOrder;
      },
    }),
  });

  assert.deepEqual(result, { status: 'reconciliation_required' });
  assert.equal(createCalls, 0);
  assert.equal(finalizeCalls, 0);
});

test('provider failure with a delayed matching order recovers without a second create', async () => {
  let createCalls = 0;
  let finalizeCalls = 0;
  let lookups = 0;

  const result = await getOrCreateRazorpayOrder({
    orderId,
    userId,
    store: makeStore(claim, () => finalizeCalls++),
    gateway: makeGateway({
      async findByReceipt(receipt) {
        if (receipt !== claim.receipt) return [];
        lookups++;
        return lookups === 1 ? [] : [providerOrder];
      },
      async create() {
        createCalls++;
        throw new Error('simulated lost provider response');
      },
    }),
  });

  assert.equal(result.status, 'ready');
  assert.equal(createCalls, 1);
  assert.equal(finalizeCalls, 1);
  assert.equal(lookups, 2);
});
