export type RazorpayOrderCreationClaim =
  | {
      status: 'claimed';
      claimToken: string;
      amountPaise: number;
      receipt: string;
      legacyReceipt: string;
      orderNumber: string;
    }
  | {
      status: 'existing';
      razorpayOrderId: string;
      amountPaise: number;
      providerReceipt: string;
      orderNumber: string;
    }
  | {
      status: 'in_progress';
      retryAfterSeconds: number;
      recoveryRequired: boolean;
      claimToken: string;
      amountPaise: number;
      receipt: string;
      orderNumber: string;
    }
  | { status: 'reconciliation_required' }
  | { status: 'not_found' | 'not_owned' | 'not_payable' | 'stock_restored' | 'invalid_amount' };

export type ProviderOrderSnapshot = {
  id: string;
  amount: number;
  currency: string;
  receipt: string | null | undefined;
  status: string;
  notes?: Record<string, string | number | null> | null;
};

export interface RazorpayOrderCreationStore {
  claim(orderId: string, userId: string): Promise<RazorpayOrderCreationClaim>;
  finalize(
    orderId: string,
    claimToken: string,
    razorpayOrderId: string,
    providerReceipt: string,
  ): Promise<void>;
  requireReconciliation(orderId: string, claimToken: string): Promise<void>;
}

export interface RazorpayOrderCreationGateway {
  fetchById(razorpayOrderId: string): Promise<ProviderOrderSnapshot>;
  findByReceipt(receipt: string): Promise<ProviderOrderSnapshot[]>;
  create(input: {
    amount: number;
    currency: 'INR';
    receipt: string;
    orderId: string;
    orderNumber: string;
  }): Promise<ProviderOrderSnapshot>;
}

export type RazorpayOrderCreationResult =
  | {
      status: 'ready';
      razorpayOrderId: string;
      amountPaise: number;
      orderNumber: string;
    }
  | { status: 'in_progress'; retryAfterSeconds: number }
  | {
      status:
        | 'reconciliation_required'
        | 'retryable_error'
        | 'not_found'
        | 'not_owned'
        | 'not_payable'
        | 'stock_restored'
        | 'invalid_amount';
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function positiveSafeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && typeof value === 'number' && value > 0;
}

export function parseRazorpayOrderCreationClaim(
  value: unknown,
): RazorpayOrderCreationClaim | null {
  if (!isRecord(value) || typeof value.status !== 'string') return null;

  if (
    value.status === 'not_found' ||
    value.status === 'not_owned' ||
    value.status === 'not_payable' ||
    value.status === 'stock_restored' ||
    value.status === 'invalid_amount' ||
    value.status === 'reconciliation_required'
  ) {
    return { status: value.status };
  }

  if (value.status === 'in_progress') {
    const retryAfterSeconds = value.retry_after_seconds;
    const amountPaise = value.amount_paise;
    if (
      !Number.isSafeInteger(retryAfterSeconds) ||
      typeof retryAfterSeconds !== 'number' ||
      typeof value.recovery_required !== 'boolean' ||
      typeof value.claim_token !== 'string' ||
      !value.claim_token ||
      !positiveSafeInteger(amountPaise) ||
      typeof value.receipt !== 'string' ||
      !value.receipt ||
      typeof value.order_number !== 'string' ||
      !value.order_number
    ) {
      return null;
    }
    return {
      status: 'in_progress',
      retryAfterSeconds: Math.max(1, retryAfterSeconds),
      recoveryRequired: value.recovery_required,
      claimToken: value.claim_token,
      amountPaise,
      receipt: value.receipt,
      orderNumber: value.order_number,
    };
  }

  const amountPaise = value.amount_paise;
  const orderNumber = value.order_number;
  if (
    !positiveSafeInteger(amountPaise) ||
    typeof orderNumber !== 'string' ||
    !orderNumber
  ) {
    return null;
  }

  if (
    value.status === 'claimed' &&
    typeof value.claim_token === 'string' &&
    value.claim_token &&
    typeof value.receipt === 'string' &&
    value.receipt &&
    typeof value.legacy_receipt === 'string' &&
    value.legacy_receipt
  ) {
    return {
      status: 'claimed',
      claimToken: value.claim_token,
      amountPaise,
      receipt: value.receipt,
      legacyReceipt: value.legacy_receipt,
      orderNumber,
    };
  }

  if (
    value.status === 'existing' &&
    typeof value.razorpay_order_id === 'string' &&
    value.razorpay_order_id &&
    typeof value.provider_receipt === 'string' &&
    value.provider_receipt &&
    value.provider_receipt.length <= 40
  ) {
    return {
      status: 'existing',
      razorpayOrderId: value.razorpay_order_id,
      amountPaise,
      providerReceipt: value.provider_receipt,
      orderNumber,
    };
  }

  return null;
}

function isUsableProviderOrder(
  order: ProviderOrderSnapshot,
  expected: {
    amountPaise: number;
    receipt: string;
    orderId: string;
    requireOrderNote: boolean;
  },
): boolean {
  return (
    typeof order.id === 'string' &&
    order.id.length > 0 &&
    order.amount === expected.amountPaise &&
    order.currency === 'INR' &&
    order.receipt === expected.receipt &&
    (!expected.requireOrderNote ||
      order.notes?.avenya_order_id === expected.orderId) &&
    (order.status === 'created' || order.status === 'attempted')
  );
}

export async function getOrCreateRazorpayOrder(input: {
  orderId: string;
  userId: string;
  store: RazorpayOrderCreationStore;
  gateway: RazorpayOrderCreationGateway;
}): Promise<RazorpayOrderCreationResult> {
  const { orderId, userId, store, gateway } = input;
  const claim = await store.claim(orderId, userId);

  if (
    claim.status !== 'claimed' &&
    claim.status !== 'existing' &&
    claim.status !== 'in_progress'
  ) {
    return { status: claim.status };
  }
  if (claim.status === 'existing') {
    let existing: ProviderOrderSnapshot;
    try {
      existing = await gateway.fetchById(claim.razorpayOrderId);
    } catch (error) {
      const providerError = (error ?? {}) as Record<string, unknown>;
      const nestedError = (providerError.error ?? {}) as Record<string, unknown>;
      const status =
        typeof providerError.statusCode === 'number'
          ? providerError.statusCode
          : typeof providerError.status === 'number'
            ? providerError.status
            : undefined;
      const code =
        typeof nestedError.code === 'string'
          ? nestedError.code
          : typeof providerError.code === 'string'
            ? providerError.code
            : undefined;
      const rawDescription =
        typeof nestedError.description === 'string'
          ? nestedError.description
          : typeof providerError.description === 'string'
            ? providerError.description
            : error instanceof Error
              ? error.message
              : 'unknown';
      const description = String(rawDescription)
        .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted-email]')
        .replace(/\+?\d[\d\s\-()]{7,}\d/g, '[redacted-phone]')
        .replace(/rzp_(live|test)_[A-Za-z0-9]+/g, '[redacted-key]')
        .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '[redacted-uuid]')
        .slice(0, 200);
      const isTimeout =
        code === 'ETIMEDOUT' ||
        /timeout|ETIMEDOUT|ECONNRESET/i.test(description);
      const isNetwork =
        code === 'ENOTFOUND' ||
        code === 'ECONNREFUSED' ||
        /ENOTFOUND|ECONNREFUSED|EAI_AGAIN|network/i.test(description);
      const isAuth = status === 401 || status === 403;
      console.error('[razorpay][create_order] fetch existing order failed', {
        status,
        code,
        description,
        isTimeout,
        isNetwork,
        isAuth,
      });
      return { status: 'retryable_error' };
    }
    if (
      !isUsableProviderOrder(existing, {
        amountPaise: claim.amountPaise,
        receipt: claim.providerReceipt,
        orderId,
        requireOrderNote: false,
      })
    ) {
      return { status: 'reconciliation_required' };
    }
    return {
      status: 'ready',
      razorpayOrderId: existing.id,
      amountPaise: claim.amountPaise,
      orderNumber: claim.orderNumber,
    };
  }

  const claimToken = claim.claimToken;
  const amountPaise = claim.amountPaise;
  const receipt = claim.receipt;
  const orderNumber = claim.orderNumber;

  const finalize = async (providerOrder: ProviderOrderSnapshot) => {
    if (!providerOrder.receipt) return { status: 'reconciliation_required' as const };
    await store.finalize(
      orderId,
      claimToken,
      providerOrder.id,
      providerOrder.receipt,
    );
    return {
      status: 'ready' as const,
      razorpayOrderId: providerOrder.id,
      amountPaise,
      orderNumber,
    };
  };

  const findOrderByReceipt = async (
    receipt: string,
  ): Promise<ProviderOrderSnapshot[] | null> => {
    try {
      return await gateway.findByReceipt(receipt);
    } catch (error) {
      const providerError = (error ?? {}) as Record<string, unknown>;
      const nestedError = (providerError.error ?? {}) as Record<string, unknown>;
      const status =
        typeof providerError.statusCode === 'number'
          ? providerError.statusCode
          : typeof providerError.status === 'number'
            ? providerError.status
            : undefined;
      const code =
        typeof nestedError.code === 'string'
          ? nestedError.code
          : typeof providerError.code === 'string'
            ? providerError.code
            : undefined;
      const rawDescription =
        typeof nestedError.description === 'string'
          ? nestedError.description
          : typeof providerError.description === 'string'
            ? providerError.description
            : error instanceof Error
              ? error.message
              : 'unknown';
      const description = String(rawDescription)
        .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted-email]')
        .replace(/\+?\d[\d\s\-()]{7,}\d/g, '[redacted-phone]')
        .replace(/rzp_(live|test)_[A-Za-z0-9]+/g, '[redacted-key]')
        .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '[redacted-uuid]')
        .slice(0, 200);
      const isTimeout =
        code === 'ETIMEDOUT' ||
        /timeout|ETIMEDOUT|ECONNRESET/i.test(description);
      const isNetwork =
        code === 'ENOTFOUND' ||
        code === 'ECONNREFUSED' ||
        /ENOTFOUND|ECONNREFUSED|EAI_AGAIN|network/i.test(description);
      const isAuth = status === 401 || status === 403;
      console.error('[razorpay][create_order] findByReceipt failed', {
        status,
        code,
        description,
        isTimeout,
        isNetwork,
        isAuth,
      });
      return null;
    }
  };

  const findAndAdopt = async (
    receipt: string,
    allowNoMatch: boolean,
  ): Promise<RazorpayOrderCreationResult | null> => {
    const matches = await findOrderByReceipt(receipt);
    if (!matches) return { status: 'retryable_error' };
    if (matches.length > 1) {
      await store.requireReconciliation(orderId, claimToken);
      return { status: 'reconciliation_required' };
    }
    if (matches.length === 0) {
      return allowNoMatch ? null : { status: 'retryable_error' };
    }
    if (
      !isUsableProviderOrder(matches[0], {
        amountPaise,
        receipt,
        orderId,
        requireOrderNote: true,
      })
    ) {
      await store.requireReconciliation(orderId, claimToken);
      return { status: 'reconciliation_required' };
    }
    return finalize(matches[0]);
  };

  if (claim.status === 'in_progress') {
    if (!claim.recoveryRequired) {
      return {
        status: 'in_progress',
        retryAfterSeconds: claim.retryAfterSeconds,
      };
    }

    const recovered = await findAndAdopt(receipt, true);
    return recovered ?? { status: 'reconciliation_required' };
  }

  if (claim.legacyReceipt) {
    const legacyResult = await findAndAdopt(claim.legacyReceipt, true);
    if (legacyResult) return legacyResult;
  }

  const existingByReceipt = await findAndAdopt(receipt, true);
  if (existingByReceipt) return existingByReceipt;

  let created: ProviderOrderSnapshot;
  try {
    created = await gateway.create({
      amount: amountPaise,
      currency: 'INR',
      receipt,
      orderId,
      orderNumber,
    });
  } catch (error) {
    // The provider may have accepted the create request even if its response
    // was lost. A retry may only recover it; the durable claim never authorizes
    // another create request after this dispatch.
    const providerError = (error ?? {}) as Record<string, unknown>;
    const nestedError = (providerError.error ?? {}) as Record<string, unknown>;
    const status =
      typeof providerError.statusCode === 'number'
        ? providerError.statusCode
        : typeof providerError.status === 'number'
          ? providerError.status
          : undefined;
    const code =
      typeof nestedError.code === 'string'
        ? nestedError.code
        : typeof providerError.code === 'string'
          ? providerError.code
          : undefined;
    const rawDescription =
      typeof nestedError.description === 'string'
        ? nestedError.description
        : typeof providerError.description === 'string'
          ? providerError.description
          : error instanceof Error
            ? error.message
            : 'unknown';
    const description = String(rawDescription)
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted-email]')
      .replace(/\+?\d[\d\s\-()]{7,}\d/g, '[redacted-phone]')
      .replace(/rzp_(live|test)_[A-Za-z0-9]+/g, '[redacted-key]')
      .slice(0, 200);
    const isTimeout =
      code === 'ETIMEDOUT' ||
      /timeout|ETIMEDOUT|ECONNRESET/i.test(description);
    const isNetwork =
      code === 'ENOTFOUND' ||
      code === 'ECONNREFUSED' ||
      /ENOTFOUND|ECONNREFUSED|EAI_AGAIN|network/i.test(description);
    const isAuth = status === 401 || status === 403;
    console.error('[razorpay][create_order] provider create failed', {
      status,
      code,
      description,
      isTimeout,
      isNetwork,
      isAuth,
    });
    const recovered = await findAndAdopt(receipt, false);
    return recovered ?? { status: 'retryable_error' };
  }

  if (
    !isUsableProviderOrder(created, {
      amountPaise,
      receipt,
      orderId,
      requireOrderNote: true,
    })
  ) {
    await store.requireReconciliation(orderId, claimToken);
    return { status: 'reconciliation_required' };
  }
  return finalize(created);
}
