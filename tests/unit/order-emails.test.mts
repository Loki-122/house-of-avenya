import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeRazorpayWebhookSignature,
  verifyRazorpayWebhookSignature,
  authorizeCron,
} from '../../src/lib/payments/payment-security.ts';
import { handleWebhookCore } from '../../src/lib/payments/razorpay-webhook-core.ts';
import {
  processPendingNotifications,
  recordPendingNotifications,
} from '../../src/lib/payments/order-email-notifications.ts';
import {
  sendCustomerOrderConfirmationEmail,
  sendAdminNewOrderEmail,
  type CustomerOrderEmailPayload,
  type AdminOrderEmailPayload,
} from '../../src/lib/email.ts';
import { createSupabaseServiceClient } from '../../src/lib/supabase-service.ts';

const WEBHOOK_SECRET = 'whsec_test';
const KEY_SECRET = 'key_secret_test';
const RAZORPAY_ORDER_ID = 'order_test_123';
const PAYMENT_ID = 'pay_test_456';
const ORDER_ID = 'website-order-uuid';
const EVENT_ID = 'evt_test_789';

const ORDER_ITEMS = [
  {
    product_name: 'Pari Anarkali',
    size: 'M',
    color: 'Ivory',
    price: 1299,
    quantity: 1,
    total: 1299,
  },
  {
    product_name: 'Sitara Kurti',
    size: 'S',
    color: 'Royal Blue',
    price: 1849,
    quantity: 2,
    total: 3698,
  },
];

function makeRequest(rawBody: string, signature?: string, eventId?: string | null): Request {
  const headers: Record<string, string> = {};
  if (signature !== undefined) {
    headers['x-razorpay-signature'] = signature;
  }
  if (eventId === undefined) {
    headers['x-razorpay-event-id'] = EVENT_ID;
  } else if (eventId !== null) {
    headers['x-razorpay-event-id'] = eventId;
  }
  return new Request('https://example.com/api/payments/razorpay/webhook', {
    method: 'POST',
    body: rawBody,
    headers,
  });
}

const BASE_ORDER = {
  id: ORDER_ID,
  user_id: 'user-1',
  razorpay_order_id: RAZORPAY_ORDER_ID,
  razorpay_payment_id: PAYMENT_ID,
  payment_status: 'pending',
  status: 'pending',
  total: 4997,
  order_number: 'AVN-20261230-0001',
  email: 'customer@example.in',
  phone: '+91 98765 43210',
  subtotal: 4997,
  shipping_cost: 75,
  discount_amount: 0,
  created_at: '2026-12-30T10:00:00Z',
  shipping_address: {
    name: 'Aanya Sharma',
    line1: '12, Rose Avenue',
    line2: 'Block B',
    city: 'Jaipur',
    state: 'Rajasthan',
    postal_code: '302001',
    country: 'India',
    phone: '+91 98765 43210',
  },
  profiles: { full_name: 'Aanya Sharma' },
};

// ---------------------------------------------------------------------------
// Mock Supabase client builder (mirrors razorpay-webhook.test.mts patterns)
// ---------------------------------------------------------------------------

type EmailCall = { payload: CustomerOrderEmailPayload | AdminOrderEmailPayload };

interface NotificationRecord {
  id: string;
  order_id: string;
  notification_type: 'customer' | 'admin';
  status: 'pending' | 'sent' | 'failed';
  attempt_count: number;
  max_attempts: number;
  last_error: string | null;
  next_retry_at: string | null;
  payload_json: unknown;
  created_at: string;
  updated_at: string;
}

function buildMockSupabase(scenario: {
  orderResult?: { data: unknown; error: unknown };
  itemsResult?: { data: unknown[] | null; error: unknown };
  confirmResult?: { data: unknown; error: null };
  notificationInsertResult?: { data: unknown[] | null; error: unknown };
  notificationUpdateResult?: { error: unknown };
  existingNotifications?: NotificationRecord[];
}) {
  const calls: string[] = [];
  const notifications: NotificationRecord[] = [
    ...(scenario.existingNotifications ?? []),
  ];
  let insertCounter = 0;

  const buildNotificationInsert = (rows: unknown) => {
    const result: { id: string; notification_type: string }[] = [];
    const doInsert = () => {
      const rowsParam = Array.isArray(rows) ? rows : [rows];
      for (const row of rowsParam) {
        const existing = notifications.find(
          (n) =>
            n.order_id === (row as { order_id: string }).order_id &&
            n.notification_type ===
              (row as { notification_type: string }).notification_type,
        );
        if (!existing) {
          insertCounter += 1;
          const newRecord: NotificationRecord = {
            id: `notif-${insertCounter}`,
            order_id: (row as { order_id: string }).order_id,
            notification_type: (row as {
              notification_type: string;
            }).notification_type,
            status: 'pending',
            attempt_count: 0,
            max_attempts: 5,
            last_error: null,
            next_retry_at: null,
            payload_json: (row as { payload_json: unknown }).payload_json,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
          notifications.push(newRecord);
          result.push({
            id: newRecord.id,
            notification_type: newRecord.notification_type,
          });
        }
      }
    };
    return {
      onConflict: () => ({
        select: () => {
          doInsert();
          const insertResult =
            scenario.notificationInsertResult ?? { data: result, error: null };
          return {
            data: insertResult.data ?? result,
            error: insertResult.error ?? null,
          };
        },
      }),
      select: () => {
        doInsert();
        const insertResult =
          scenario.notificationInsertResult ?? { data: result, error: null };
        return {
          data: insertResult.data ?? result,
          error: insertResult.error ?? null,
        };
      },
    };
  };

  const buildNotificationSelect = () => ({
    or: () => ({
      order: () => {
        const now = new Date().toISOString();
        const due = notifications.filter((n) => {
          if (n.status === 'pending') return true;
          if (
            n.status === 'failed' &&
            n.next_retry_at &&
            n.next_retry_at <= now &&
            n.attempt_count < n.max_attempts
          ) {
            return true;
          }
          return false;
        });
        return { data: due, error: null };
      },
    }),
    eq: () => ({
      single: () => ({ data: null, error: null }),
    }),
  });

  const buildNotificationUpdate = (table: string, row: unknown) => ({
    eq: (col: string, val: unknown) => {
      calls.push(`eq:${table}`);
      if (col === 'id') {
        const idx = notifications.findIndex((n) => n.id === val);
        if (idx >= 0) {
          Object.assign(notifications[idx], row as Partial<NotificationRecord>, {
            updated_at: new Date().toISOString(),
          });
        }
      }
      const updateResult = scenario.notificationUpdateResult ?? { error: null };
      return { error: updateResult.error ?? null };
    },
  });

  const buildStandardInsert = () => ({
    onConflict: () => ({
      select: () => ({
        data: [{ id: 'claimed', status: 'processing' }],
        error: null,
      }),
    }),
    upsert: () => ({
      select: () => ({
        data: [{ id: 'claimed', status: 'processing' }],
        error: null,
      }),
    }),
    select: () => ({
      data: [{ id: 'claimed', status: 'processing' }],
      error: null,
    }),
  });

  const buildStandardSelect = (table: string) => ({
    eq: () => {
      const result =
        table === 'orders'
          ? scenario.orderResult
          : scenario.itemsResult ?? { data: null, error: null };
      return {
        data: result?.data ?? null,
        error: result?.error ?? null,
        single: () => {
          calls.push(`single:${table}`);
          return result ?? { data: null, error: null };
        },
      };
    },
  });

  const buildStandardUpdate = () => ({
    eq: () => ({
      error: null,
    }),
  });

  const client = {
    from: (table: string) => {
      if (table === 'order_email_notifications') {
        return {
          insert: (rows: unknown) => {
            calls.push(`insert:${table}`);
            return buildNotificationInsert(rows);
          },
          upsert: (rows: unknown) => {
            calls.push(`upsert:${table}`);
            return buildNotificationInsert(rows);
          },
          select: () => {
            calls.push(`select:${table}`);
            return buildNotificationSelect();
          },
          update: (row: unknown) => {
            calls.push(`update:${table}`);
            return buildNotificationUpdate(table, row);
          },
        };
      }

      return {
        insert: () => {
          calls.push(`insert:${table}`);
          return buildStandardInsert();
        },
        upsert: () => {
          calls.push(`upsert:${table}`);
          return buildStandardInsert();
        },
        select: () => {
          calls.push(`select:${table}`);
          return buildStandardSelect(table);
        },
        update: () => {
          calls.push(`update:${table}`);
          return buildStandardUpdate();
        },
      };
    },
    rpc: (fnName: string, params?: unknown) => {
      if (fnName === 'claim_email_notification_batch') {
        const now = new Date().toISOString();
        const workerId =
          params && typeof params === 'object' && 'p_worker_id' in params
            ? String((params as { p_worker_id: string }).p_worker_id)
            : 'test-worker';
        const batchLimit =
          params && typeof params === 'object' && 'p_batch_limit' in params
            ? Number((params as { p_batch_limit: number }).p_batch_limit)
            : 50;
        const claimTtl =
          params && typeof params === 'object' && 'p_claim_ttl_seconds' in params
            ? Number((params as { p_claim_ttl_seconds: number }).p_claim_ttl_seconds)
            : 300;

        const claimable = notifications.filter((n) => {
          if (n.status === 'pending') {
            return n.claimed_at == null || n.claim_expires_at == null || n.claim_expires_at <= now;
          }
          if (
            n.status === 'failed' &&
            n.next_retry_at &&
            n.next_retry_at <= now &&
            n.attempt_count < n.max_attempts
          ) {
            return n.claimed_at == null || n.claim_expires_at == null || n.claim_expires_at <= now;
          }
          return false;
        });

        const claimed = claimable.slice(0, batchLimit);
        const claimExpiry = new Date(Date.now() + claimTtl * 1000).toISOString();
        for (const n of claimed) {
          n.claimed_by = workerId;
          n.claimed_at = now;
          n.claim_expires_at = claimExpiry;
          n.updated_at = now;
        }

        const result = claimed.map((n) => ({
          id: n.id,
          order_id: n.order_id,
          notification_type: n.notification_type,
          status: n.status,
          attempt_count: n.attempt_count,
          max_attempts: n.max_attempts,
          last_error: n.last_error,
          next_retry_at: n.next_retry_at,
          payload_json: n.payload_json,
          created_at: n.created_at,
          updated_at: n.updated_at,
          claimed_by: n.claimed_by,
          claimed_at: n.claimed_at,
          claim_expires_at: n.claim_expires_at,
        }));

        return { data: result, error: null };
      }

      return scenario.confirmResult ?? { data: { status: 'confirmed' }, error: null };
    },
  };
  return { client, calls, notifications };
}


function buildEmailFns() {
  const calls: EmailCall[] = [];
  const customerEmailFn = async (payload: CustomerOrderEmailPayload) => {
    calls.push({ payload });
  };
  const adminEmailFn = async (payload: AdminOrderEmailPayload) => {
    calls.push({ payload });
  };
  return { calls, customerEmailFn, adminEmailFn };
}

function buildDeps(scenario: {
  orderResult?: { data: unknown; error: unknown };
  itemsResult?: { data: unknown[] | null; error: unknown };
  confirmResult?: { data: unknown; error: null };
  customerEmailFn: (payload: CustomerOrderEmailPayload) => Promise<void>;
  adminEmailFn: (payload: AdminOrderEmailPayload) => Promise<void>;
  workerId?: string;
}) {
  const { client, calls: dbCalls, notifications } = buildMockSupabase(scenario);
  return {
    supabaseService: client,
    webhookSecret: WEBHOOK_SECRET,
    keySecret: KEY_SECRET,
    sendCustomerOrderEmail: scenario.customerEmailFn,
    sendAdminOrderEmail: scenario.adminEmailFn,
    workerId: scenario.workerId ?? 'test-worker',
    async findCapturedPayment() {
      return null;
    },
    dbCalls,
    notifications,
  };
}

// ---------------------------------------------------------------------------
// Unit tests: customer email function
// ---------------------------------------------------------------------------

test('sendCustomerOrderConfirmationEmail skips when RESEND_API_KEY missing', async () => {
  const originalKey = process.env.RESEND_API_KEY;
  delete process.env.RESEND_API_KEY;
  try {
    const payload: CustomerOrderEmailPayload = {
      orderNumber: 'AVN-001',
      orderId: ORDER_ID,
      customerEmail: 'customer@example.in',
      customerName: 'Aanya Sharma',
      paymentStatus: 'PAID',
      items: ORDER_ITEMS,
      subtotal: 4997,
      shippingCost: 75,
      discountAmount: 0,
      total: 4997,
      shippingAddress: {
        name: 'Aanya Sharma',
        line1: '12, Rose Avenue',
        city: 'Jaipur',
        state: 'Rajasthan',
        postalCode: '302001',
        country: 'India',
      },
      estimatedDeliveryDate: '6 January 2027',
    };
    await assert.rejects(() => sendCustomerOrderConfirmationEmail(payload), /missing_resend_api_key/);
  } finally {
    if (originalKey) process.env.RESEND_API_KEY = originalKey;
    else delete process.env.RESEND_API_KEY;
  }
});

test('sendCustomerOrderConfirmationEmail handles missing optional fields', async () => {
  const originalKey = process.env.RESEND_API_KEY;
  delete process.env.RESEND_API_KEY;
  try {
    const payload: CustomerOrderEmailPayload = {
      orderNumber: 'AVN-001',
      orderId: ORDER_ID,
      customerEmail: 'customer@example.in',
      customerName: null,
      paymentStatus: 'PAID',
      items: [],
      subtotal: 1500,
      shippingCost: 75,
      discountAmount: 0,
      total: 1575,
      shippingAddress: null,
      estimatedDeliveryDate: null,
    };
    await assert.rejects(() => sendCustomerOrderConfirmationEmail(payload), /missing_resend_api_key/);
  } finally {
    if (originalKey) process.env.RESEND_API_KEY = originalKey;
    else delete process.env.RESEND_API_KEY;
  }
});

// ---------------------------------------------------------------------------
// Unit tests: admin email function
// ---------------------------------------------------------------------------

test('sendAdminNewOrderEmail skips when ADMIN_EMAIL missing', async () => {
  const originalAdmin = process.env.ADMIN_EMAIL;
  const originalKey = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = 'test-key';
  delete process.env.ADMIN_EMAIL;
  try {
    const payload: AdminOrderEmailPayload = {
      orderNumber: 'AVN-001',
      orderId: ORDER_ID,
      customerName: 'Aanya Sharma',
      customerEmail: 'customer@example.in',
      customerPhone: null,
      paymentStatus: 'PAID',
      items: ORDER_ITEMS,
      shippingAddress: null,
      subtotal: 4997,
      shippingCost: 75,
      discountAmount: 0,
      total: 4997,
    };
    await assert.rejects(() => sendAdminNewOrderEmail(payload), /missing_admin_email/);
  } finally {
    if (originalAdmin) process.env.ADMIN_EMAIL = originalAdmin;
    else delete process.env.ADMIN_EMAIL;
    if (originalKey) process.env.RESEND_API_KEY = originalKey;
    else delete process.env.RESEND_API_KEY;
  }
});

// ---------------------------------------------------------------------------
// Integration tests: webhook triggers both emails
// ---------------------------------------------------------------------------

test('both emails triggered after fresh payment confirmation', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const { calls, customerEmailFn, adminEmailFn } = buildEmailFns();
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const deps = buildDeps({
    orderResult: { data: BASE_ORDER, error: null },
    itemsResult: { data: ORDER_ITEMS, error: null },
    confirmResult: { data: { status: 'confirmed' }, error: null },
    customerEmailFn,
    adminEmailFn,
  });
  const res = await handleWebhookCore(makeRequest(body, sig), deps);
  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'confirm');

  const customerCalls = calls.filter((c) => 'estimatedDeliveryDate' in c.payload);
  const adminCalls = calls.filter((c) => 'customerPhone' in c.payload);

  assert.equal(customerCalls.length, 1, 'customer email should be sent once');
  assert.equal(adminCalls.length, 1, 'admin email should be sent once');

  const customerPayload = customerCalls[0].payload as CustomerOrderEmailPayload;
  assert.equal(customerPayload.customerEmail, 'customer@example.in');
  assert.equal(customerPayload.paymentStatus, 'PAID');
  assert.equal(customerPayload.customerName, 'Aanya Sharma');
  assert.equal(customerPayload.items.length, 2);
  assert.equal(customerPayload.items[0].productName, 'Pari Anarkali');
  assert.equal(customerPayload.items[0].size, 'M');
  assert.equal(customerPayload.items[0].color, 'Ivory');
  assert.equal(customerPayload.items[0].quantity, 1);
  assert.equal(customerPayload.items[0].price, 1299);
  assert.equal(customerPayload.items[0].itemTotal, 1299);
  assert.equal(customerPayload.items[1].productName, 'Sitara Kurti');
  assert.equal(customerPayload.items[1].size, 'S');
  assert.equal(customerPayload.items[1].color, 'Royal Blue');
  assert.equal(customerPayload.items[1].quantity, 2);
  assert.equal(customerPayload.items[1].price, 1849);
  assert.equal(customerPayload.items[1].itemTotal, 3698);
  assert.equal(customerPayload.subtotal, 4997);
  assert.equal(customerPayload.shippingCost, 75);
  assert.equal(customerPayload.discountAmount, 0);
  assert.equal(customerPayload.total, 4997);
  assert.equal(customerPayload.shippingAddress?.city, 'Jaipur');
  assert.equal(customerPayload.estimatedDeliveryDate, 'Wednesday, 6 January 2027');

  const adminPayload = adminCalls[0].payload as AdminOrderEmailPayload;
  assert.equal(adminPayload.customerEmail, 'customer@example.in');
  assert.equal(adminPayload.customerPhone, '+91 98765 43210');
  assert.equal(adminPayload.customerName, 'Aanya Sharma');
  assert.equal(adminPayload.paymentStatus, 'PAID');
  assert.equal(adminPayload.subtotal, 4997);
  assert.equal(adminPayload.shippingCost, 75);
  assert.equal(adminPayload.discountAmount, 0);
  assert.equal(adminPayload.total, 4997);
  assert.equal(adminPayload.shippingAddress?.city, 'Jaipur');
});

test('both emails skipped for already-paid orders', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const { calls, customerEmailFn, adminEmailFn } = buildEmailFns();
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const deps = buildDeps({
    orderResult: {
      data: { ...BASE_ORDER, payment_status: 'paid', status: 'confirmed' },
      error: null,
    },
    confirmResult: { data: { status: 'already_paid' }, error: null },
    customerEmailFn,
    adminEmailFn,
  });
  const res = await handleWebhookCore(makeRequest(body, sig), deps);
  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'skip');
  assert.equal(calls.length, 0, 'no emails should be sent for already-paid orders');
});

test('customer email failure while admin email succeeds', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const calls: EmailCall[] = [];
  const customerEmailFn = async (_payload: CustomerOrderEmailPayload) => {
    calls.push({ payload: _payload });
    throw new Error('customer email provider failure');
  };
  const adminEmailFn = async (_payload: AdminOrderEmailPayload) => {
    calls.push({ payload: _payload });
  };
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const deps = buildDeps({
    orderResult: { data: BASE_ORDER, error: null },
    itemsResult: { data: ORDER_ITEMS, error: null },
    confirmResult: { data: { status: 'confirmed' }, error: null },
    customerEmailFn,
    adminEmailFn,
  });
  const res = await handleWebhookCore(makeRequest(body, sig), deps);
  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'confirm');
  // Admin email still sent
  assert.equal(calls.filter((c) => 'customerPhone' in c.payload).length, 1);
  // Customer email attempted
  assert.equal(calls.filter((c) => 'estimatedDeliveryDate' in c.payload).length, 1);
});

test('admin email failure while customer email succeeds', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const calls: EmailCall[] = [];
  const customerEmailFn = async (_payload: CustomerOrderEmailPayload) => {
    calls.push({ payload: _payload });
  };
  const adminEmailFn = async (_payload: AdminOrderEmailPayload) => {
    calls.push({ payload: _payload });
    throw new Error('admin email provider failure');
  };
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const deps = buildDeps({
    orderResult: { data: BASE_ORDER, error: null },
    itemsResult: { data: ORDER_ITEMS, error: null },
    confirmResult: { data: { status: 'confirmed' }, error: null },
    customerEmailFn,
    adminEmailFn,
  });
  const res = await handleWebhookCore(makeRequest(body, sig), deps);
  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'confirm');
  // Customer email still sent
  assert.equal(calls.filter((c) => 'estimatedDeliveryDate' in c.payload).length, 1);
  // Admin email attempted
  assert.equal(calls.filter((c) => 'customerPhone' in c.payload).length, 1);
});

test('both email failures do not affect payment confirmation', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const customerEmailFn = async () => {
    throw new Error('customer email provider failure');
  };
  const adminEmailFn = async () => {
    throw new Error('admin email provider failure');
  };
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const deps = buildDeps({
    orderResult: { data: BASE_ORDER, error: null },
    itemsResult: { data: ORDER_ITEMS, error: null },
    confirmResult: { data: { status: 'confirmed' }, error: null },
    customerEmailFn,
    adminEmailFn,
  });
  const res = await handleWebhookCore(makeRequest(body, sig), deps);
  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'confirm');
});

test('shipping and discount accuracy in emails', async () => {
  const orderWithDiscount = {
    ...BASE_ORDER,
    subtotal: 5000,
    shipping_cost: 0,
    discount_amount: 500,
    total: 4500,
  };
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const calls: EmailCall[] = [];
  const customerEmailFn = async (payload: CustomerOrderEmailPayload) => {
    calls.push({ payload });
  };
  const adminEmailFn = async (payload: AdminOrderEmailPayload) => {
    calls.push({ payload });
  };
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const deps = buildDeps({
    orderResult: { data: orderWithDiscount, error: null },
    itemsResult: { data: ORDER_ITEMS, error: null },
    confirmResult: { data: { status: 'confirmed' }, error: null },
    customerEmailFn,
    adminEmailFn,
  });
  const res = await handleWebhookCore(makeRequest(body, sig), deps);
  assert.equal(res.status, 200);

  const customerPayload = calls.find((c) => 'estimatedDeliveryDate' in c.payload)?.payload as CustomerOrderEmailPayload;
  assert.equal(customerPayload.subtotal, 5000);
  assert.equal(customerPayload.shippingCost, 0);
  assert.equal(customerPayload.discountAmount, 500);
  assert.equal(customerPayload.total, 4500);

  const adminPayload = calls.find((c) => 'customerPhone' in c.payload)?.payload as AdminOrderEmailPayload;
  assert.equal(adminPayload.subtotal, 5000);
  assert.equal(adminPayload.shippingCost, 0);
  assert.equal(adminPayload.discountAmount, 500);
  assert.equal(adminPayload.total, 4500);
});

test('missing optional customer details handled gracefully', async () => {
  const orderMinimal = {
    ...BASE_ORDER,
    email: 'guest@example.in',
    phone: null,
    profiles: null,
    shipping_address: null,
  };
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const calls: EmailCall[] = [];
  const customerEmailFn = async (payload: CustomerOrderEmailPayload) => {
    calls.push({ payload });
  };
  const adminEmailFn = async (payload: AdminOrderEmailPayload) => {
    calls.push({ payload });
  };
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const deps = buildDeps({
    orderResult: { data: orderMinimal, error: null },
    itemsResult: { data: ORDER_ITEMS, error: null },
    confirmResult: { data: { status: 'confirmed' }, error: null },
    customerEmailFn,
    adminEmailFn,
  });
  const res = await handleWebhookCore(makeRequest(body, sig), deps);
  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'confirm');

  const customerPayload = calls.find((c) => 'estimatedDeliveryDate' in c.payload)?.payload as CustomerOrderEmailPayload;
  assert.equal(customerPayload.customerEmail, 'guest@example.in');
  assert.equal(customerPayload.customerName, null);
  assert.equal(customerPayload.shippingAddress, null);

  const adminPayload = calls.find((c) => 'customerPhone' in c.payload)?.payload as AdminOrderEmailPayload;
  assert.equal(adminPayload.customerName, null);
  assert.equal(adminPayload.customerPhone, null);
  assert.equal(adminPayload.shippingAddress, null);
});

// ---------------------------------------------------------------------------
// Integration tests: email retry and recovery
// ---------------------------------------------------------------------------

test('customer email retry: failure recorded as pending, admin sent', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const { dbCalls: calls } = buildDeps({
    orderResult: { data: BASE_ORDER, error: null },
    itemsResult: { data: ORDER_ITEMS, error: null },
    confirmResult: { data: { status: 'confirmed' }, error: null },
    customerEmailFn: async () => {
      throw new Error('customer email provider failure');
    },
    adminEmailFn: async (payload: AdminOrderEmailPayload) => {
      calls.push({ payload });
    },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const deps = buildDeps({
    orderResult: { data: BASE_ORDER, error: null },
    itemsResult: { data: ORDER_ITEMS, error: null },
    confirmResult: { data: { status: 'confirmed' }, error: null },
    customerEmailFn: async () => {
      throw new Error('customer email provider failure');
    },
    adminEmailFn: async (payload: AdminOrderEmailPayload) => {
      calls.push({ payload });
    },
  });
  const res = await handleWebhookCore(makeRequest(body, sig), deps);
  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'confirm');

  // Admin email sent, customer email attempted but failed (throws, not recorded in calls)
  assert.equal(calls.filter((c) => 'customerPhone' in c.payload).length, 1);
  assert.equal(calls.filter((c) => 'estimatedDeliveryDate' in c.payload).length, 0);

  // Customer notification recorded as pending (retryable), admin as sent
  const customerNotif = deps.notifications.find((n) => n.notification_type === 'customer');
  const adminNotif = deps.notifications.find((n) => n.notification_type === 'admin');
  assert.ok(customerNotif, 'customer notification should be recorded');
  assert.equal(customerNotif.status, 'pending');
  assert.equal(customerNotif.attempt_count, 1);
  assert.ok(customerNotif.next_retry_at, 'customer should have a retry time');
  assert.ok(customerNotif.last_error, 'customer should record the error');
  assert.ok(adminNotif, 'admin notification should be recorded');
  assert.equal(adminNotif.status, 'sent');
});

test('admin email retry: failure recorded as pending, customer sent', async () => {
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const { dbCalls: calls } = buildDeps({
    orderResult: { data: BASE_ORDER, error: null },
    itemsResult: { data: ORDER_ITEMS, error: null },
    confirmResult: { data: { status: 'confirmed' }, error: null },
    customerEmailFn: async (payload: CustomerOrderEmailPayload) => {
      calls.push({ payload });
    },
    adminEmailFn: async () => {
      throw new Error('admin email provider failure');
    },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const deps = buildDeps({
    orderResult: { data: BASE_ORDER, error: null },
    itemsResult: { data: ORDER_ITEMS, error: null },
    confirmResult: { data: { status: 'confirmed' }, error: null },
    customerEmailFn: async (payload: CustomerOrderEmailPayload) => {
      calls.push({ payload });
    },
    adminEmailFn: async () => {
      throw new Error('admin email provider failure');
    },
  });
  const res = await handleWebhookCore(makeRequest(body, sig), deps);
  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'confirm');

  const customerNotif = deps.notifications.find((n) => n.notification_type === 'customer');
  const adminNotif = deps.notifications.find((n) => n.notification_type === 'admin');
  assert.equal(customerNotif.status, 'sent');
  assert.equal(adminNotif.status, 'pending');
  assert.equal(adminNotif.attempt_count, 1);
  assert.ok(adminNotif.next_retry_at);
  assert.ok(adminNotif.last_error);
});

test('independent retry: one email failure does not block the other', async () => {
  const customerCalls: EmailCall[] = [];
  const adminCalls: EmailCall[] = [];
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  buildDeps({
    orderResult: { data: BASE_ORDER, error: null },
    itemsResult: { data: ORDER_ITEMS, error: null },
    confirmResult: { data: { status: 'confirmed' }, error: null },
    customerEmailFn: async (payload: CustomerOrderEmailPayload) => {
      customerCalls.push({ payload });
      throw new Error('customer failure');
    },
    adminEmailFn: async (payload: AdminOrderEmailPayload) => {
      adminCalls.push({ payload });
      throw new Error('admin failure');
    },
  });
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const deps = buildDeps({
    orderResult: { data: BASE_ORDER, error: null },
    itemsResult: { data: ORDER_ITEMS, error: null },
    confirmResult: { data: { status: 'confirmed' }, error: null },
    customerEmailFn: async (payload: CustomerOrderEmailPayload) => {
      customerCalls.push({ payload });
      throw new Error('customer failure');
    },
    adminEmailFn: async (payload: AdminOrderEmailPayload) => {
      adminCalls.push({ payload });
      throw new Error('admin failure');
    },
  });
  const res = await handleWebhookCore(makeRequest(body, sig), deps);
  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'confirm');

  // Both attempted independently
  assert.equal(customerCalls.length, 1);
  assert.equal(adminCalls.length, 1);

  // Both recorded as pending for retry
  const customerNotif = deps.notifications.find((n) => n.notification_type === 'customer');
  const adminNotif = deps.notifications.find((n) => n.notification_type === 'admin');
  assert.equal(customerNotif.status, 'pending');
  assert.equal(adminNotif.status, 'pending');
});

test('duplicate prevention: same order+type not recorded twice', async () => {
  const existing: NotificationRecord[] = [
    {
      id: 'notif-1',
      order_id: ORDER_ID,
      notification_type: 'customer',
      status: 'sent',
      attempt_count: 1,
      max_attempts: 5,
      last_error: null,
      next_retry_at: null,
      payload_json: {},
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
  ];
  const { client, notifications: notifs } = buildMockSupabase({
    existingNotifications: existing,
    orderResult: { data: BASE_ORDER, error: null },
    confirmResult: { data: { status: 'confirmed' }, error: null },
    customerEmailFn: async () => {},
    adminEmailFn: async () => {},
  });
  const result = await recordPendingNotifications(
    { supabaseService: client },
    ORDER_ID,
    {} as CustomerOrderEmailPayload,
    {} as AdminOrderEmailPayload,
  );
  // Customer already exists as 'sent' → no new record; admin doesn't exist → new record
  assert.equal(result.length, 1);
  assert.equal(result[0].notification_type, 'admin');
  // Total notifications: 1 existing + 1 new = 2
  assert.equal(notifs.length, 2);
});

test('retry exhaustion: after max_attempts, status becomes failed', async () => {
  const exhaustedNotif: NotificationRecord = {
    id: 'notif-exhausted',
    order_id: ORDER_ID,
    notification_type: 'customer',
    status: 'failed',
    attempt_count: 5,
    max_attempts: 5,
    last_error: 'previous failure',
    next_retry_at: null,
    payload_json: {},
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  const { client, notifications: notifs } = buildMockSupabase({
    existingNotifications: [exhaustedNotif],
    orderResult: { data: BASE_ORDER, error: null },
    confirmResult: { data: { status: 'confirmed' }, error: null },
    customerEmailFn: async () => {},
    adminEmailFn: async () => {},
  });

  const result = await processPendingNotifications({
    supabaseService: client,
    workerId: 'test-worker',
    sendCustomerEmail: async () => {},
    sendAdminEmail: async () => {},
  });

  // Exhausted notification should not be retried
  assert.equal(result.processed, 0);
  assert.equal(result.sent, 0);
  assert.equal(result.failed, 0);
  const notif = notifs.find((n) => n.id === 'notif-exhausted');
  assert.equal(notif.status, 'failed');
});

test('server restart recovery: pending notifications processed after restart', async () => {
  const pendingNotif: NotificationRecord = {
    id: 'notif-pending',
    order_id: ORDER_ID,
    notification_type: 'admin',
    status: 'pending',
    attempt_count: 0,
    max_attempts: 5,
    last_error: null,
    next_retry_at: null,
    payload_json: {},
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  const failedDueNotif: NotificationRecord = {
    id: 'notif-failed-due',
    order_id: ORDER_ID,
    notification_type: 'customer',
    status: 'failed',
    attempt_count: 1,
    max_attempts: 5,
    last_error: 'transient failure',
    next_retry_at: new Date(Date.now() - 60000).toISOString(), // 1 min ago
    payload_json: {},
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  const failedNotDueNotif: NotificationRecord = {
    id: 'notif-failed-not-due',
    order_id: ORDER_ID,
    notification_type: 'admin',
    status: 'failed',
    attempt_count: 1,
    max_attempts: 5,
    last_error: 'transient failure',
    next_retry_at: new Date(Date.now() + 3600000).toISOString(), // 1 hour from now
    payload_json: {},
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  const { client, notifications: notifs } = buildMockSupabase({
    existingNotifications: [pendingNotif, failedDueNotif, failedNotDueNotif],
    orderResult: { data: BASE_ORDER, error: null },
    confirmResult: { data: { status: 'confirmed' }, error: null },
    customerEmailFn: async () => {
      throw new Error('always fails');
    },
    adminEmailFn: async () => {},
  });

  const result = await processPendingNotifications({
    supabaseService: client,
    workerId: 'test-worker',
    sendCustomerEmail: async () => {
      throw new Error('always fails');
    },
    sendAdminEmail: async () => {},
  });

  // Pending + failed-due should be processed (2). Failed-not-due should be skipped.
  assert.equal(result.processed, 2);
  assert.equal(result.sent, 1); // admin pending sent
  assert.equal(result.failed, 1); // customer failed again

  const pendingAfter = notifs.find((n) => n.id === 'notif-pending');
  assert.equal(pendingAfter.status, 'sent');

  const failedDueAfter = notifs.find((n) => n.id === 'notif-failed-due');
  assert.equal(failedDueAfter.status, 'pending'); // retried, failed again → pending
  assert.equal(failedDueAfter.attempt_count, 2);

  const failedNotDueAfter = notifs.find((n) => n.id === 'notif-failed-not-due');
  assert.equal(failedNotDueAfter.status, 'failed'); // not due, untouched
});

// ---------------------------------------------------------------------------
// Unit tests: shipping address defensive handling
// ---------------------------------------------------------------------------

test('shipping address with missing fields renders without undefined', async () => {
  const orderIncompleteAddress = {
    ...BASE_ORDER,
    shipping_address: {
      name: 'Aanya Sharma',
      line1: null,
      line2: undefined,
      city: 'Jaipur',
      state: null,
      postal_code: undefined,
      country: 'India',
      phone: null,
    },
  };
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const calls: EmailCall[] = [];
  const customerEmailFn = async (payload: CustomerOrderEmailPayload) => {
    calls.push({ payload });
  };
  const adminEmailFn = async (payload: AdminOrderEmailPayload) => {
    calls.push({ payload });
  };
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const deps = buildDeps({
    orderResult: { data: orderIncompleteAddress, error: null },
    itemsResult: { data: ORDER_ITEMS, error: null },
    confirmResult: { data: { status: 'confirmed' }, error: null },
    customerEmailFn,
    adminEmailFn,
  });
  const res = await handleWebhookCore(makeRequest(body, sig), deps);
  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'confirm');

  const customerPayload = calls.find((c) => 'estimatedDeliveryDate' in c.payload)?.payload as CustomerOrderEmailPayload;
  assert.ok(customerPayload.shippingAddress, 'shipping address should exist');
  // Missing fields should be undefined, not the string "undefined"
  assert.equal(customerPayload.shippingAddress.line1, undefined);
  assert.equal(customerPayload.shippingAddress.city, 'Jaipur');
  assert.equal(customerPayload.shippingAddress.state, undefined);
  assert.equal(customerPayload.shippingAddress.postalCode, undefined);
  assert.equal(customerPayload.shippingAddress.country, 'India');

  const adminPayload = calls.find((c) => 'customerPhone' in c.payload)?.payload as AdminOrderEmailPayload;
  assert.ok(adminPayload.shippingAddress);
  assert.equal(adminPayload.shippingAddress.line1, undefined);
  assert.equal(adminPayload.shippingAddress.country, 'India');
});

test('shipping address fully missing renders as null', async () => {
  const orderNoAddress = {
    ...BASE_ORDER,
    shipping_address: null,
  };
  const body = JSON.stringify({
    id: EVENT_ID,
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: PAYMENT_ID, order_id: RAZORPAY_ORDER_ID } },
    },
  });
  const calls: EmailCall[] = [];
  const customerEmailFn = async (payload: CustomerOrderEmailPayload) => {
    calls.push({ payload });
  };
  const adminEmailFn = async (payload: AdminOrderEmailPayload) => {
    calls.push({ payload });
  };
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  const deps = buildDeps({
    orderResult: { data: orderNoAddress, error: null },
    itemsResult: { data: ORDER_ITEMS, error: null },
    confirmResult: { data: { status: 'confirmed' }, error: null },
    customerEmailFn,
    adminEmailFn,
  });
  const res = await handleWebhookCore(makeRequest(body, sig), deps);
  assert.equal(res.status, 200);
  assert.equal(res.body.result, 'confirm');

  const customerPayload = calls.find((c) => 'estimatedDeliveryDate' in c.payload)?.payload as CustomerOrderEmailPayload;
  assert.equal(customerPayload.shippingAddress, null);

  const adminPayload = calls.find((c) => 'customerPhone' in c.payload)?.payload as AdminOrderEmailPayload;
  assert.equal(adminPayload.shippingAddress, null);
});

// ---------------------------------------------------------------------------
// Signature verification
// ---------------------------------------------------------------------------

test('computeRazorpayWebhookSignature produces a deterministic SHA-256 hex digest', () => {
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, '{"id":"evt_1"}');
  assert.equal(typeof sig, 'string');
  assert.equal(sig.length, 64);
});

test('verifyRazorpayWebhookSignature accepts a valid signature', () => {
  const body = '{"id":"evt_1","event":"payment.captured"}';
  const sig = computeRazorpayWebhookSignature(WEBHOOK_SECRET, body);
  assert.equal(verifyRazorpayWebhookSignature(WEBHOOK_SECRET, body, sig), true);
});

test('verifyRazorpayWebhookSignature rejects an invalid signature', () => {
  assert.equal(verifyRazorpayWebhookSignature(WEBHOOK_SECRET, 'body', 'badsignature'), false);
});

// ---------------------------------------------------------------------------
// Atomic claiming + cron scheduler tests
// ---------------------------------------------------------------------------

test('authorizeCron rejects when secret is missing', () => {
  assert.equal(authorizeCron(undefined, 'Bearer test-secret'), false);
  assert.equal(authorizeCron(null, 'Bearer test-secret'), false);
  assert.equal(authorizeCron('', 'Bearer test-secret'), false);
});

test('authorizeCron rejects when auth header is missing', () => {
  assert.equal(authorizeCron('test-secret', null), false);
  assert.equal(authorizeCron('test-secret', undefined), false);
});

test('authorizeCron rejects on bearer mismatch', () => {
  assert.equal(authorizeCron('correct-secret', 'Bearer wrong-secret'), false);
  assert.equal(authorizeCron('correct-secret', 'Bearer correct-secret-extra'), false);
  assert.equal(authorizeCron('correct-secret', 'Basic correct-secret'), false);
});

test('authorizeCron accepts exact Bearer match', () => {
  assert.equal(authorizeCron('correct-secret', 'Bearer correct-secret'), true);
});

test('processPendingNotifications claims and sends due notifications', async () => {
  const { client, notifications } = buildMockSupabase({
    existingNotifications: [
      {
        id: 'notif-1',
        order_id: ORDER_ID,
        notification_type: 'customer',
        status: 'pending',
        attempt_count: 0,
        max_attempts: 5,
        last_error: null,
        next_retry_at: null,
        payload_json: { orderNumber: 'AVN-001' },
        created_at: '2026-12-30T10:00:00Z',
        updated_at: '2026-12-30T10:00:00Z',
        claimed_by: null,
        claimed_at: null,
        claim_expires_at: null,
      },
      {
        id: 'notif-2',
        order_id: ORDER_ID,
        notification_type: 'admin',
        status: 'pending',
        attempt_count: 0,
        max_attempts: 5,
        last_error: null,
        next_retry_at: null,
        payload_json: { orderNumber: 'AVN-001' },
        created_at: '2026-12-30T10:00:00Z',
        updated_at: '2026-12-30T10:00:00Z',
        claimed_by: null,
        claimed_at: null,
        claim_expires_at: null,
      },
    ],
  });

  const customerCalls: CustomerOrderEmailPayload[] = [];
  const adminCalls: AdminOrderEmailPayload[] = [];
  const sendCustomerEmail = async (p: CustomerOrderEmailPayload) => {
    customerCalls.push(p);
  };
  const sendAdminEmail = async (p: AdminOrderEmailPayload) => {
    adminCalls.push(p);
  };

  const result = await processPendingNotifications({
    supabaseService: client as unknown as ReturnType<typeof createSupabaseServiceClient>,
    workerId: 'worker-1',
    sendCustomerEmail,
    sendAdminEmail,
  });

  assert.equal(result.processed, 2);
  assert.equal(result.sent, 2);
  assert.equal(result.failed, 0);
  assert.equal(customerCalls.length, 1);
  assert.equal(adminCalls.length, 1);

  // Claims should be cleared after processing
  const n1 = notifications.find((n) => n.id === 'notif-1');
  const n2 = notifications.find((n) => n.id === 'notif-2');
  assert.equal(n1?.claimed_by, null);
  assert.equal(n1?.claimed_at, null);
  assert.equal(n1?.claim_expires_at, null);
  assert.equal(n2?.claimed_by, null);
  assert.equal(n2?.claimed_at, null);
  assert.equal(n2?.claim_expires_at, null);
});

test('processPendingNotifications skips already-sent notifications', async () => {
  const { client } = buildMockSupabase({
    existingNotifications: [
      {
        id: 'notif-sent',
        order_id: ORDER_ID,
        notification_type: 'customer',
        status: 'sent',
        attempt_count: 0,
        max_attempts: 5,
        last_error: null,
        next_retry_at: null,
        payload_json: { orderNumber: 'AVN-001' },
        created_at: '2026-12-30T10:00:00Z',
        updated_at: '2026-12-30T10:00:00Z',
        claimed_by: null,
        claimed_at: null,
        claim_expires_at: null,
      },
    ],
  });

  let customerCalled = false;
  let adminCalled = false;
  const sendCustomerEmail = async () => { customerCalled = true; };
  const sendAdminEmail = async () => { adminCalled = true; };

  const result = await processPendingNotifications({
    supabaseService: client as unknown as ReturnType<typeof createSupabaseServiceClient>,
    workerId: 'worker-1',
    sendCustomerEmail,
    sendAdminEmail,
  });

  assert.equal(result.processed, 0);
  assert.equal(result.sent, 0);
  assert.equal(customerCalled, false);
  assert.equal(adminCalled, false);
});

test('concurrent workers cannot claim the same notification', async () => {
  const { client: client1, notifications } = buildMockSupabase({
    existingNotifications: [
      {
        id: 'notif-shared',
        order_id: ORDER_ID,
        notification_type: 'customer',
        status: 'pending',
        attempt_count: 0,
        max_attempts: 5,
        last_error: null,
        next_retry_at: null,
        payload_json: { orderNumber: 'AVN-001' },
        created_at: '2026-12-30T10:00:00Z',
        updated_at: '2026-12-30T10:00:00Z',
        claimed_by: null,
        claimed_at: null,
        claim_expires_at: null,
      },
    ],
  });

  // Second client shares the same notifications array (simulating same DB)
  const client2 = {
    ...client1,
    from: (table: string) => {
      if (table === 'order_email_notifications') {
        return client1.from(table);
      }
      return client1.from(table);
    },
    rpc: client1.rpc,
  };

  const sendCustomerEmail = async () => {};
  const sendAdminEmail = async () => {};

  // Both workers try to claim simultaneously
  const [result1, result2] = await Promise.all([
    processPendingNotifications({
      supabaseService: client1 as unknown as ReturnType<typeof createSupabaseServiceClient>,
      workerId: 'worker-1',
      sendCustomerEmail,
      sendAdminEmail,
    }),
    processPendingNotifications({
      supabaseService: client2 as unknown as ReturnType<typeof createSupabaseServiceClient>,
      workerId: 'worker-2',
      sendCustomerEmail,
      sendAdminEmail,
    }),
  ]);

  // Only one worker should have claimed and processed the notification
  const totalProcessed = result1.processed + result2.processed;
  assert.equal(totalProcessed, 1, 'Only one worker should process the notification');
  assert.equal(notifications[0]?.claimed_by, null, 'Claim should be released after processing');
});

test('expired claim is recoverable by another worker', async () => {
  const past = new Date(Date.now() - 60000).toISOString(); // 1 minute ago

  const { client, notifications } = buildMockSupabase({
    existingNotifications: [
      {
        id: 'notif-expired-claim',
        order_id: ORDER_ID,
        notification_type: 'customer',
        status: 'pending',
        attempt_count: 0,
        max_attempts: 5,
        last_error: null,
        next_retry_at: null,
        payload_json: { orderNumber: 'AVN-001' },
        created_at: '2026-12-30T10:00:00Z',
        updated_at: '2026-12-30T10:00:00Z',
        claimed_by: 'crashed-worker',
        claimed_at: past,
        claim_expires_at: past, // already expired
      },
    ],
  });

  let called = false;
  const sendCustomerEmail = async () => { called = true; };
  const sendAdminEmail = async () => {};

  const result = await processPendingNotifications({
    supabaseService: client as unknown as ReturnType<typeof createSupabaseServiceClient>,
    workerId: 'worker-recovery',
    sendCustomerEmail,
    sendAdminEmail,
  });

  assert.equal(result.processed, 1);
  assert.equal(result.sent, 1);
  assert.equal(called, true);
  // Claim should be released by the recovering worker
  assert.equal(notifications[0]?.claimed_by, null);
});

test('retry exhaustion marks notification as failed and stops retrying', async () => {
  const { client } = buildMockSupabase({
    existingNotifications: [
      {
        id: 'notif-exhausted',
        order_id: ORDER_ID,
        notification_type: 'customer',
        status: 'failed',
        attempt_count: 5,
        max_attempts: 5,
        last_error: 'previous error',
        next_retry_at: null,
        payload_json: { orderNumber: 'AVN-001' },
        created_at: '2026-12-30T10:00:00Z',
        updated_at: '2026-12-30T10:00:00Z',
        claimed_by: null,
        claimed_at: null,
        claim_expires_at: null,
      },
    ],
  });

  const sendCustomerEmail = async () => {
    throw new Error('still failing');
  };
  const sendAdminEmail = async () => {};

  const result = await processPendingNotifications({
    supabaseService: client as unknown as ReturnType<typeof createSupabaseServiceClient>,
    workerId: 'worker-1',
    sendCustomerEmail,
    sendAdminEmail,
  });

  // attempt_count (5) >= max_attempts (5), so not retryable
  assert.equal(result.processed, 0);
  assert.equal(result.sent, 0);
  assert.equal(result.failed, 0);
});

test('independent customer and admin retries', async () => {
  let customerAttempts = 0;
  let adminAttempts = 0;

  const customerEmailFn = async () => {
    customerAttempts += 1;
    throw new Error('customer failure');
  };
  const adminEmailFn = async () => {
    adminAttempts += 1;
    // Admin succeeds on first try
  };

  const { client, notifications } = buildMockSupabase({
    existingNotifications: [
      {
        id: 'notif-cust',
        order_id: ORDER_ID,
        notification_type: 'customer',
        status: 'pending',
        attempt_count: 0,
        max_attempts: 5,
        last_error: null,
        next_retry_at: null,
        payload_json: { orderNumber: 'AVN-001' },
        created_at: '2026-12-30T10:00:00Z',
        updated_at: '2026-12-30T10:00:00Z',
        claimed_by: null,
        claimed_at: null,
        claim_expires_at: null,
      },
      {
        id: 'notif-admin',
        order_id: ORDER_ID,
        notification_type: 'admin',
        status: 'pending',
        attempt_count: 0,
        max_attempts: 5,
        last_error: null,
        next_retry_at: null,
        payload_json: { orderNumber: 'AVN-001' },
        created_at: '2026-12-30T10:00:00Z',
        updated_at: '2026-12-30T10:00:00Z',
        claimed_by: null,
        claimed_at: null,
        claim_expires_at: null,
      },
    ],
  });

  const result = await processPendingNotifications({
    supabaseService: client as unknown as ReturnType<typeof createSupabaseServiceClient>,
    workerId: 'worker-1',
    sendCustomerEmail: customerEmailFn,
    sendAdminEmail: adminEmailFn,
  });

  assert.equal(result.processed, 2);
  assert.equal(result.sent, 1);   // admin sent
  assert.equal(result.failed, 1); // customer failed (will be retried)
  assert.equal(customerAttempts, 1);
  assert.equal(adminAttempts, 1);

  // Customer should be pending with incremented attempt for retry
  const custNotif = notifications.find((n) => n.notification_type === 'customer');
  const adminNotif = notifications.find((n) => n.notification_type === 'admin');
  assert.equal(custNotif?.status, 'pending');
  assert.equal(custNotif?.attempt_count, 1);
  assert.equal(adminNotif?.status, 'sent');
});

test('duplicate webhook delivery does not create duplicate notifications', async () => {
  const { client, notifications } = buildMockSupabase({
    existingNotifications: [
      {
        id: 'notif-existing',
        order_id: ORDER_ID,
        notification_type: 'customer',
        status: 'pending',
        attempt_count: 0,
        max_attempts: 5,
        last_error: null,
        next_retry_at: null,
        payload_json: { orderNumber: 'AVN-001' },
        created_at: '2026-12-30T10:00:00Z',
        updated_at: '2026-12-30T10:00:00Z',
        claimed_by: null,
        claimed_at: null,
        claim_expires_at: null,
      },
    ],
  });

  // Simulate duplicate webhook: recordPendingNotifications called twice
  const { recordPendingNotifications } = await import('../../src/lib/payments/order-email-notifications.ts');
  const payload: CustomerOrderEmailPayload = {
    orderNumber: 'AVN-001',
    orderId: ORDER_ID,
    customerEmail: 'customer@example.in',
    customerName: 'Aanya Sharma',
    paymentStatus: 'PAID',
    items: [],
    subtotal: 1000,
    shippingCost: 75,
    discountAmount: 0,
    total: 1075,
    shippingAddress: null,
  };

  const first = await recordPendingNotifications(
    { supabaseService: client as unknown as ReturnType<typeof createSupabaseServiceClient> },
    ORDER_ID,
    payload,
    null,
  );
  const second = await recordPendingNotifications(
    { supabaseService: client as unknown as ReturnType<typeof createSupabaseServiceClient> },
    ORDER_ID,
    payload,
    null,
  );

  // Second call should return empty (ON CONFLICT DO NOTHING)
  assert.equal(first.length, 0);
  assert.equal(second.length, 0);

  // Only one notification record should exist for this order+type
  const custCount = notifications.filter(
    (n) => n.order_id === ORDER_ID && n.notification_type === 'customer',
  ).length;
  assert.equal(custCount, 1);
});

test('failed notification past next_retry_at is retried', async () => {
  const past = new Date(Date.now() - 60000).toISOString();

  const { client } = buildMockSupabase({
    existingNotifications: [
      {
        id: 'notif-retry-due',
        order_id: ORDER_ID,
        notification_type: 'customer',
        status: 'failed',
        attempt_count: 1,
        max_attempts: 5,
        last_error: 'temporary failure',
        next_retry_at: past, // already due
        payload_json: { orderNumber: 'AVN-001' },
        created_at: '2026-12-30T10:00:00Z',
        updated_at: '2026-12-30T10:00:00Z',
        claimed_by: null,
        claimed_at: null,
        claim_expires_at: null,
      },
    ],
  });

  const sendCustomerEmail = async () => {};
  const sendAdminEmail = async () => {};

  const result = await processPendingNotifications({
    supabaseService: client as unknown as ReturnType<typeof createSupabaseServiceClient>,
    workerId: 'worker-1',
    sendCustomerEmail,
    sendAdminEmail,
  });

  assert.equal(result.processed, 1);
  assert.equal(result.sent, 1);
});

test('failed notification not yet past next_retry_at is skipped', async () => {
  const future = new Date(Date.now() + 86400000).toISOString(); // tomorrow

  const { client } = buildMockSupabase({
    existingNotifications: [
      {
        id: 'notif-retry-not-due',
        order_id: ORDER_ID,
        notification_type: 'customer',
        status: 'failed',
        attempt_count: 1,
        max_attempts: 5,
        last_error: 'temporary failure',
        next_retry_at: future, // not yet due
        payload_json: { orderNumber: 'AVN-001' },
        created_at: '2026-12-30T10:00:00Z',
        updated_at: '2026-12-30T10:00:00Z',
        claimed_by: null,
        claimed_at: null,
        claim_expires_at: null,
      },
    ],
  });

  const sendCustomerEmail = async () => {};
  const sendAdminEmail = async () => {};

  const result = await processPendingNotifications({
    supabaseService: client as unknown as ReturnType<typeof createSupabaseServiceClient>,
    workerId: 'worker-1',
    sendCustomerEmail,
    sendAdminEmail,
  });

  assert.equal(result.processed, 0);
  assert.equal(result.sent, 0);
});
