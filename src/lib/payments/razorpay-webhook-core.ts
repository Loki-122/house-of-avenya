/**
 * Core Razorpay webhook logic.
 *
 * NO Next.js imports. NO framework dependencies. Safe to unit test in isolation
 * with the Node test runner. Returns plain { status, body } objects; the route
 * layer wraps them in NextResponse.
 *
 * Event coverage:
 *   payment.captured   → confirm order (via confirm_order_payment RPC)
 *   order.paid         → confirm order (same RPC, idempotent at DB level)
 *   payment.failed     → fail order (via fail_order_payment RPC)
 *   refund.created     → skip (refund not yet processed)
 *   refund.failed      → skip (refund did not succeed)
 *   refund.processed   → skip (cannot distinguish full vs partial refund;
 *                        see limitation note below)
 *   payment.authorized → skip (authorization hold only)
 *   everything else    → skip
 *
 * LIMITATION — partial vs full refunds:
 *   The orders table has payment_status IN ('pending','paid','failed','refunded')
 *   with no separate refunds table and no refund amount stored on orders.
 *   Razorpay refund events (refund.processed) include a refund amount, but the
 *   webhook has no way to compare it against the captured payment amount because
 *   payment amounts are not stored on the order row in a queryable refund ledger.
 *   Therefore refund.processed does NOT transition payment_status to 'refunded';
 *   it is logged and skipped. Refund finalization requires manual reconciliation
 *   or a future refunds table migration.
 */
import { createSupabaseServiceClient } from '../supabase-service.ts';
import type {
  AdminOrderEmailPayload,
  CustomerOrderEmailPayload,
  OrderLineItem,
} from '../email.ts';
import { estimatedDeliveryDate } from '../email.ts';
import {
  recordPendingNotifications,
  updateNotificationStatus,
  nextRetryAt,
} from './order-email-notifications.ts';
import {
  computeRazorpaySignature,
  verifyRazorpayWebhookSignature,
} from './payment-security.ts';
import { rpcWithRetries } from './db-retry.ts';

interface RazorpayWebhookPayload {
  id: string;
  event: string;
  payload?: {
    payment?: {
      entity: {
        id: string;
        order_id: string;
        amount: number;
        currency: string;
        status: string;
      };
    };
    order?: {
      entity: {
        id: string;
        status: string;
        amount: number;
        currency: string;
      };
    };
    refund?: {
      entity: {
        id: string;
        order_id: string;
        amount: number;
        currency: string;
        status: string;
      };
    };
  };
}

export interface WebhookDeps {
  supabaseService: ReturnType<typeof createSupabaseServiceClient>;
  webhookSecret: string;
  keySecret: string;
  findCapturedPayment?: (
    razorpayOrderId: string,
  ) => Promise<{ id: string; amount: number; currency: string } | null>;
  sendAdminOrderEmail?: (payload: AdminOrderEmailPayload) => Promise<void>;
  sendCustomerOrderEmail?: (payload: CustomerOrderEmailPayload) => Promise<void>;
}

interface WebhookResult {
  status: number;
  body: Record<string, unknown>;
}

// Processing lease default TTL (milliseconds). A crashed worker leaves an
// event in 'processing' until this lease expires, at which point another
// worker may reclaim it.
const LEASE_TTL_MS = 5 * 60 * 1000; // 5 minutes

function logWebhook(event: string, detail: Record<string, unknown>): void {
  console.error(JSON.stringify({ scope: 'razorpay.webhook', event, ...detail }));
}

function safeAddressField(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function extractRazorpayOrderId(payload: RazorpayWebhookPayload): string | null {
  const paymentOrderId = payload.payload?.payment?.entity?.order_id;
  if (typeof paymentOrderId === 'string' && paymentOrderId.length > 0) {
    return paymentOrderId;
  }
  const orderId = payload.payload?.order?.entity?.id;
  if (typeof orderId === 'string' && orderId.length > 0) {
    return orderId;
  }
  const refundOrderId = payload.payload?.refund?.entity?.order_id;
  if (typeof refundOrderId === 'string' && refundOrderId.length > 0) {
    return refundOrderId;
  }
  return null;
}

function extractPaymentId(payload: RazorpayWebhookPayload): string | null {
  const paymentId = payload.payload?.payment?.entity?.id;
  if (typeof paymentId === 'string' && paymentId.length > 0) {
    return paymentId;
  }
  return null;
}

function extractPaymentAmount(payload: RazorpayWebhookPayload): number | null {
  const amount = payload.payload?.payment?.entity?.amount;
  return typeof amount === 'number' && Number.isFinite(amount) && amount > 0 ? amount : null;
}

function extractPaymentCurrency(payload: RazorpayWebhookPayload): string | null {
  const currency = payload.payload?.payment?.entity?.currency;
  return typeof currency === 'string' && currency.length > 0 ? currency : null;
}

function extractRefundId(payload: RazorpayWebhookPayload): string | null {
  const refundId = payload.payload?.refund?.entity?.id;
  if (typeof refundId === 'string' && refundId.length > 0) {
    return refundId;
  }
  return null;
}

function extractRefundAmount(payload: RazorpayWebhookPayload): number | null {
  const amount = payload.payload?.refund?.entity?.amount;
  if (typeof amount === 'number' && amount > 0) {
    return amount;
  }
  return null;
}

interface WebhookEventInsertBuilder {
  onConflict: (column: string) => {
    select: (columns: string) => Promise<{
      data: {
        id: string;
        status: string;
        lease_expires_at: string | null;
        attempt_count: number;
        max_attempts: number;
      }[] | null;
      error: { code?: string } | null;
    }>;
  };
}

/**
 * Claim a webhook event with a processing lease.
 *
 * Returns:
 *   'owned' - this caller owns the event (newly inserted or reclaimed)
 *   'duplicate_completed' - event already fully processed, skip
 *   'duplicate_processing' - active lease held by another worker, skip
 *   'error' - database error
 *   'max_attempts_exceeded' - event failed too many times, skip permanently
 */
async function claimWebhookEvent(
  supabaseService: WebhookDeps['supabaseService'],
  eventId: string,
  eventType: string,
  orderId: string | null,
): Promise<
  | 'owned'
  | 'duplicate_completed'
  | 'duplicate_processing'
  | 'error'
  | 'max_attempts_exceeded'
> {
  try {
    const leaseExpiresAt = new Date(Date.now() + LEASE_TTL_MS).toISOString();

    const { data: inserted, error: insertError } = await (
      supabaseService
        .from('razorpay_webhook_events')
        .insert({
          event_id: eventId,
          event_type: eventType,
          order_id: orderId,
          status: 'processing',
          lease_expires_at: leaseExpiresAt,
          attempt_count: 1,
          max_attempts: 3,
        }) as unknown as WebhookEventInsertBuilder
    ).onConflict('event_id').select(
      'id, status, lease_expires_at, attempt_count, max_attempts',
    );

    if (insertError) {
      logWebhook('claim_insert_error', { eventId, code: insertError.code });
      return 'error';
    }

    if (inserted && inserted.length > 0) {
      return 'owned';
    }

    // Duplicate event: inspect existing record
    const { data: existing, error: selectError } = await supabaseService
      .from('razorpay_webhook_events')
      .select(
        'status, lease_expires_at, attempt_count, max_attempts',
      )
      .eq('event_id', eventId)
      .single();

    if (selectError || !existing) {
      logWebhook('claim_select_error', { eventId, code: selectError?.code });
      return 'error';
    }

    if (existing.status === 'completed') {
      return 'duplicate_completed';
    }

    if (existing.status === 'processing') {
      const leaseExpiry = existing.lease_expires_at
        ? new Date(existing.lease_expires_at).getTime()
        : 0;
      if (Date.now() < leaseExpiry) {
        // Active lease held by another worker
        return 'duplicate_processing';
      }
      // Lease expired: reclaim for retry
    }

    if (existing.status === 'failed') {
      const attemptCount = typeof existing.attempt_count === 'number'
        ? existing.attempt_count
        : 0;
      const maxAttempts = typeof existing.max_attempts === 'number'
        ? existing.max_attempts
        : 3;
      if (attemptCount >= maxAttempts) {
        return 'max_attempts_exceeded';
      }
      // Reclaim for retry
    }

    // Reclaim: reset lease, increment attempt count
    const nextAttemptCount =
      (typeof existing.attempt_count === 'number'
        ? existing.attempt_count
        : 0) + 1;
    await supabaseService
      .from('razorpay_webhook_events')
      .update({
        status: 'processing',
        lease_expires_at: leaseExpiresAt,
        attempt_count: nextAttemptCount,
        processed_at: null,
      })
      .eq('event_id', eventId);
    return 'owned';
  } catch {
    logWebhook('claim_unexpected', { eventId });
    return 'error';
  }
}

async function markWebhookEventCompleted(
  supabaseService: WebhookDeps['supabaseService'],
  eventId: string,
): Promise<void> {
  await supabaseService
    .from('razorpay_webhook_events')
    .update({
      status: 'completed',
      processed_at: new Date().toISOString(),
    })
    .eq('event_id', eventId);
}

async function markWebhookEventFailed(
  supabaseService: WebhookDeps['supabaseService'],
  eventId: string,
): Promise<void> {
  await supabaseService
    .from('razorpay_webhook_events')
    .update({
      status: 'failed',
      processed_at: new Date().toISOString(),
    })
    .eq('event_id', eventId);
}

async function findOrderByRazorpayOrderId(
  supabaseService: WebhookDeps['supabaseService'],
  razorpayOrderId: string,
) {
  return supabaseService
    .from('orders')
    .select('id, user_id, razorpay_order_id, razorpay_payment_id, payment_status, status, total, order_number, email, phone, subtotal, shipping_cost, discount_amount, created_at, profiles(full_name)')
    .eq('razorpay_order_id', razorpayOrderId)
    .single();
}

interface OrderItemRow {
  product_name: string;
  size: string | null;
  color: string | null;
  price: number;
  quantity: number;
  total: number;
}

async function fetchOrderItems(
  supabaseService: WebhookDeps['supabaseService'],
  orderId: string,
): Promise<OrderLineItem[]> {
  const { data, error } = await supabaseService
    .from('order_items')
    .select('product_name, size, color, price, quantity, total')
    .eq('order_id', orderId);

  if (error || !data) return [];

  return (data as OrderItemRow[]).map((item) => ({
    productName: item.product_name,
    size: item.size,
    color: item.color,
    quantity: item.quantity,
    price: item.price,
    itemTotal: item.total,
  }));
}

/**
 * Attempt delivery of a single email notification independently.
 *
 * The notification record was already created by recordPendingNotifications().
 * This function calls the send function and updates the record status:
 *   - success → status = 'sent'
 *   - failure → status = 'pending' with attempt_count=1 and next_retry_at
 *     (bounded backoff handled by processPendingNotifications on retry)
 *
 * Never throws: delivery errors are caught and recorded, so one email failure
 * never prevents the other email from being delivered and never blocks payment
 * confirmation.
 */
async function deliverEmailNotification(
  supabaseService: WebhookDeps['supabaseService'],
  notificationId: string | undefined,
  sendFn: ((payload: unknown) => Promise<void>) | undefined,
  notificationType: 'customer' | 'admin',
  payload: unknown,
): Promise<void> {
  if (!sendFn || !payload || !notificationId) return;

  try {
    await sendFn(payload);
    await updateNotificationStatus({ supabaseService }, notificationId, {
      status: 'sent',
      last_error: null,
      next_retry_at: null,
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    logWebhook('email_delivery_failed', {
      orderId: (payload as { orderId?: string }).orderId,
      notificationType,
      reason,
    });
    // Mark as pending for retry. processPendingNotifications() will handle
    // bounded backoff and max_attempts exhaustion on subsequent runs.
    await updateNotificationStatus({ supabaseService }, notificationId, {
      status: 'pending',
      last_error: reason,
      attempt_count: 1,
      next_retry_at: nextRetryAt(0),
    });
  }
}

/**
 * Process a single Razorpay webhook event against the existing state machine.
 * Reuses confirm_order_payment / fail_order_payment RPCs.
 *
 * Duplicate confirmation prevention:
 *   The confirm_order_payment RPC returns 'already_paid' when
 *   payment_status is already 'paid'. Both payment.captured and order.paid
 *   for the same payment call the same RPC; the second call is a no-op at the
 *   DB level. Stock deduction happens inside the RPC (once).
 */
async function processWebhookEvent(
  deps: WebhookDeps,
  eventType: string,
  razorpayOrderId: string | null,
  paymentId: string | null,
  paymentAmount: number | null,
  paymentCurrency: string | null,
): Promise<'confirm' | 'fail' | 'skip' | 'error'> {
  const { supabaseService, keySecret } = deps;

  // Events we do not act on: no state change, no retry.
  if (eventType === 'payment.authorized') {
    logWebhook('authorized_hold', { razorpayOrderId, paymentId });
    return 'skip';
  }

  // Refund events: do NOT mark orders as refunded. See limitation note above.
  if (eventType === 'refund.created') {
    logWebhook('refund_created_skip', { razorpayOrderId });
    return 'skip';
  }
  if (eventType === 'refund.failed') {
    logWebhook('refund_failed_skip', { razorpayOrderId });
    return 'skip';
  }
  if (eventType === 'refund.processed') {
    logWebhook('refund_processed_skip_manual_review', {
      razorpayOrderId,
      reason: 'cannot_distinguish_full_vs_partial_refund',
    });
    return 'skip';
  }

  // Only payment.captured, order.paid, and payment.failed drive state transitions.
  if (
    eventType !== 'payment.captured' &&
    eventType !== 'order.paid' &&
    eventType !== 'payment.failed'
  ) {
    logWebhook('unknown_event', { eventType });
    return 'skip';
  }

  if (!razorpayOrderId) {
    logWebhook('missing_razorpay_order_id', { eventType });
    return 'skip';
  }

  const { data: order, error: orderError } = await findOrderByRazorpayOrderId(
    supabaseService,
    razorpayOrderId,
  );

  if (orderError || !order) {
    logWebhook('order_not_found', { razorpayOrderId, eventType });
    return 'skip';
  }

  // Terminal local states: never overwrite payment status.
  if (order.payment_status === 'paid') {
    // Payment already confirmed; ensure cart cleanup is attempted (idempotent)
    // in case a previous confirmation left the cart uncleared
    // (confirmed_cart_not_cleared). Cleanup failure is non-fatal for the
    // payment itself but prevents marking this event as completed so it can
    // be retried.
    if (eventType === 'payment.captured' || eventType === 'order.paid') {
      const { data: cleanupData, error: cleanupError } = await rpcWithRetries(async () =>
        await supabaseService.rpc('cleanup_cart_for_paid_order', {
          p_order_id: order.id,
        }),
      );
      if (cleanupError) {
        logWebhook('cart_cleanup_failed', {
          orderId: order.id,
          eventType,
          code: cleanupError.code,
        });
        return 'error';
      }
      const cleanupStatus = (cleanupData as { status?: string } | null)?.status ?? null;
      const cleanupReason = (cleanupData as { reason?: string } | null)?.reason ?? null;
      if (cleanupStatus === 'cleanup_not_needed' && cleanupReason === 'missing_or_invalid_cart_snapshots') {
        logWebhook('manual_recovery_required', {
          orderId: order.id,
          eventType,
          reason: cleanupReason,
        });
      }
      if (cleanupStatus === 'cleanup_completed') {
        const deleted = (cleanupData as { deleted_count?: number } | null)?.deleted_count ?? 0;
        if (deleted === 0) {
          logWebhook('no_matching_rows', {
            orderId: order.id,
            eventType,
            reason: 'snapshot_rows_modified_or_missing',
          });
        }
      }
    }
    logWebhook('already_paid', { orderId: order.id, eventType });
    return 'skip';
  }
  if (order.payment_status === 'refunded') {
    logWebhook('already_refunded', { orderId: order.id, eventType });
    return 'skip';
  }

  // Confirmation path: payment.captured or order.paid.
  if (eventType === 'payment.captured' || eventType === 'order.paid') {
    if (
      paymentAmount !== null &&
      paymentCurrency !== null &&
      (paymentAmount !== order.total * 100 || paymentCurrency !== 'INR')
    ) {
      logWebhook('amount_or_currency_mismatch', {
        orderId: order.id,
        eventType,
        paymentAmount,
        paymentCurrency,
      });
      return 'skip';
    }

    let effectivePaymentId = paymentId;
    if (!effectivePaymentId && eventType === 'order.paid' && order) {
      effectivePaymentId = (order as { razorpay_payment_id?: string }).razorpay_payment_id ?? null;
    }
    if (!effectivePaymentId && eventType === 'order.paid' && deps.findCapturedPayment) {
      try {
        const found = await deps.findCapturedPayment(razorpayOrderId);
        if (
          found &&
          found.amount === order.total * 100 &&
          found.currency === 'INR'
        ) {
          effectivePaymentId = found.id;
        }
      } catch {
        logWebhook('gateway_lookup_failed', { razorpayOrderId, eventType });
      }
    }
    if (!effectivePaymentId) {
      logWebhook('confirm_without_payment_id', { razorpayOrderId, eventType });
      return 'skip';
    }
    const paymentSignature = computeRazorpaySignature(
      keySecret,
      razorpayOrderId,
      effectivePaymentId,
    );
    const { data, error } = await rpcWithRetries(async () =>
      await supabaseService.rpc('confirm_order_payment', {
        p_order_id: order.id,
        p_payment_id: effectivePaymentId,
        p_signature: paymentSignature,
      }),
    );
    if (error) {
      logWebhook('confirm_rpc_error', {
        orderId: order.id,
        code: error.code,
      });
      return 'error';
    }
    const rpcStatus = (data as { status?: string } | null)?.status ?? null;
    if (rpcStatus === 'confirmed_cart_not_cleared') {
      logWebhook('confirm_cart_not_cleared', {
        orderId: order.id,
        reason: (data as { reason?: string } | null)?.reason ?? null,
      });
      // The order is now paid but the cart was not cleared (snapshots missing
      // or invalid). Attempt idempotent cart cleanup via the dedicated RPC.
      // If cleanup fails, return 'error' so the webhook event is marked failed
      // and can be retried — it must NOT be treated as completed.
      const { data: cleanupData, error: cleanupError } = await rpcWithRetries(async () =>
        await supabaseService.rpc('cleanup_cart_for_paid_order', {
          p_order_id: order.id,
        }),
      );
      if (cleanupError) {
        logWebhook('cart_cleanup_failed', {
          orderId: order.id,
          code: cleanupError.code,
        });
        return 'error';
      }
      const cleanupStatus = (cleanupData as { status?: string } | null)?.status ?? null;
      const cleanupReason = (cleanupData as { reason?: string } | null)?.reason ?? null;
      if (cleanupStatus === 'cleanup_not_needed' && cleanupReason === 'missing_or_invalid_cart_snapshots') {
        logWebhook('manual_recovery_required', {
          orderId: order.id,
          reason: cleanupReason,
        });
      }
      if (cleanupStatus === 'cleanup_completed') {
        const deleted = (cleanupData as { deleted_count?: number } | null)?.deleted_count ?? 0;
        if (deleted === 0) {
          logWebhook('no_matching_rows', {
            orderId: order.id,
            reason: 'snapshot_rows_modified_or_missing',
          });
        }
      }
    } else if (rpcStatus === 'already_paid') {
      logWebhook('confirm_already_paid', { orderId: order.id });
    }

    // Terminal / non-confirmable statuses are never reported as confirmation.
    if (
      rpcStatus === 'reconciliation_required' ||
      rpcStatus === 'terminal_order_no_change' ||
      rpcStatus === 'refunded_no_change'
    ) {
      logWebhook('confirm_not_confirmable', {
        orderId: order.id,
        eventType,
        rpcStatus,
      });
      return 'skip';
    }

    // Only confirmed / already_paid / confirmed_cart_not_cleared reach here as
    // successful confirmations; anything else (incl. unknown) is not confirmed.
    if (
      rpcStatus === 'confirmed' ||
      rpcStatus === 'already_paid' ||
      rpcStatus === 'confirmed_cart_not_cleared'
    ) {
      // Send order emails only on a fresh confirmation — never on already_paid
      // or confirmed_cart_not_cleared (which means the order was already paid).
      if (rpcStatus === 'confirmed' && order.email && order.order_number) {
        const customerName = ((order as unknown) as { profiles?: { full_name: string | null } | null }).profiles?.full_name ?? null;
        const shippingAddress = (order as { shipping_address?: Record<string, unknown> | null }).shipping_address ?? null;

        let items: OrderLineItem[] = [];
        try {
          items = await fetchOrderItems(supabaseService, order.id);
        } catch {
          // Continue with empty item list — emails still send with order totals.
        }

        const customerPayload: CustomerOrderEmailPayload = {
          orderNumber: order.order_number,
          orderId: order.id,
          customerEmail: order.email,
          customerName,
          paymentStatus: 'PAID',
          items,
          subtotal: order.subtotal,
          shippingCost: order.shipping_cost,
          discountAmount: order.discount_amount,
          total: order.total,
          shippingAddress: shippingAddress
            ? {
                name: safeAddressField(shippingAddress.name),
                line1: safeAddressField(shippingAddress.line1),
                line2: safeAddressField(shippingAddress.line2),
                city: safeAddressField(shippingAddress.city),
                state: safeAddressField(shippingAddress.state),
                postalCode: safeAddressField(shippingAddress.postal_code),
                country: safeAddressField(shippingAddress.country),
                phone: safeAddressField(shippingAddress.phone),
              }
            : null,
          estimatedDeliveryDate: order.created_at ? estimatedDeliveryDate(order.created_at) : null,
        };

        const adminPayload: AdminOrderEmailPayload = {
          orderNumber: order.order_number,
          orderId: order.id,
          customerName,
          customerEmail: order.email,
          customerPhone: order.phone ?? null,
          paymentStatus: 'PAID',
          items,
          shippingAddress: shippingAddress
            ? {
                name: safeAddressField(shippingAddress.name),
                line1: safeAddressField(shippingAddress.line1),
                line2: safeAddressField(shippingAddress.line2),
                city: safeAddressField(shippingAddress.city),
                state: safeAddressField(shippingAddress.state),
                postalCode: safeAddressField(shippingAddress.postal_code),
                country: safeAddressField(shippingAddress.country),
                phone: safeAddressField(shippingAddress.phone),
              }
            : null,
          subtotal: order.subtotal,
          shippingCost: order.shipping_cost,
          discountAmount: order.discount_amount,
          total: order.total,
        };

        // Record pending notifications for both emails independently, then
        // attempt delivery. A failure in one never blocks the other, and
        // payment confirmation never depends on email delivery. Failed
        // notifications remain retryable via processPendingNotifications().
        const recorded = await recordPendingNotifications({ supabaseService }, order.id, customerPayload, adminPayload);
        const customerNotif = recorded.find((n) => n.notification_type === 'customer');
        const adminNotif = recorded.find((n) => n.notification_type === 'admin');

        await Promise.allSettled([
          deliverEmailNotification(
            supabaseService,
            customerNotif?.id,
            deps.sendCustomerOrderEmail as (payload: unknown) => Promise<void>,
            'customer',
            customerPayload,
          ),
          deliverEmailNotification(
            supabaseService,
            adminNotif?.id,
            deps.sendAdminOrderEmail as (payload: unknown) => Promise<void>,
            'admin',
            adminPayload,
          ),
        ]);
      }
      return 'confirm';
    }
    return 'skip';
  }

  // Failure path: payment.failed
  const { error } = await rpcWithRetries(async () =>
    await supabaseService.rpc('fail_order_payment', {
      p_order_id: order.id,
      p_gateway_status: 'failed',
      p_payment_id: paymentId ?? null,
      p_signature_valid: true,
    }),
  );
  if (error) {
    logWebhook('fail_rpc_error', { orderId: order.id, code: error.code });
    return 'error';
  }
  return 'fail';
}

/**
 * Core webhook logic, injected with dependencies for testability.
 *
 * Returns { status, body } — the route layer wraps this in NextResponse.
 */
export async function handleWebhookCore(
  request: Request,
  deps: WebhookDeps,
): Promise<WebhookResult> {
  // 1. Read the raw body BEFORE any JSON parsing — the signature covers bytes.
  const rawBody = await request.text();

  // 2. Verify the webhook signature. Reject invalid signatures before parsing.
  const signature = request.headers.get('x-razorpay-signature');
  if (!signature) {
    logWebhook('missing_signature', {});
    return { status: 400, body: { error: 'Missing signature' } };
  }

  if (!verifyRazorpayWebhookSignature(deps.webhookSecret, rawBody, signature)) {
    logWebhook('invalid_signature', {});
    return { status: 401, body: { error: 'Invalid signature' } };
  }

  // 3. Parse the JSON payload.
  let payload: RazorpayWebhookPayload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    logWebhook('invalid_body', {});
    return { status: 400, body: { error: 'Invalid request body' } };
  }

  // Razorpay sends the unique event identifier in the x-razorpay-event-id
  // request header (not in the JSON body). The raw body is still used for
  // signature verification above; only the dedup key comes from the header.
  const eventId = request.headers.get('x-razorpay-event-id');
  if (!eventId || typeof eventId !== 'string' || eventId.length === 0) {
    logWebhook('missing_event_id', {});
    return { status: 400, body: { error: 'Missing event id' } };
  }
  const { event: eventType } = payload;
  if (!eventType || typeof eventType !== 'string') {
    logWebhook('missing_event_type', {});
    return { status: 400, body: { error: 'Missing event type' } };
  }

  const orderId = extractRazorpayOrderId(payload);
  const paymentId = extractPaymentId(payload);
  const paymentAmount = extractPaymentAmount(payload);
  const paymentCurrency = extractPaymentCurrency(payload);
  const refundId = extractRefundId(payload);
  const refundAmount = extractRefundAmount(payload);

  const { supabaseService } = deps;

  // 4. Claim the event with a processing lease.
  const claim = await claimWebhookEvent(
    supabaseService,
    eventId,
    eventType,
    orderId,
  );

  if (claim === 'error') {
    return { status: 500, body: { error: 'Failed to claim webhook event' } };
  }
  if (claim === 'max_attempts_exceeded') {
    logWebhook('max_attempts_exceeded', { eventId, eventType });
    return {
      status: 200,
      body: { status: 'skipped', eventId, reason: 'max_attempts_exceeded' },
    };
  }
  if (claim === 'duplicate_completed' || claim === 'duplicate_processing') {
    logWebhook('duplicate_event', { eventId, eventType, claim });
    return {
      status: 200,
      body: { status: 'duplicate', eventId, claim },
    };
  }

  // 5. Process the event.
  let result: 'confirm' | 'fail' | 'skip' | 'error';
  try {
    result = await processWebhookEvent(deps, eventType, orderId, paymentId, paymentAmount, paymentCurrency);
  } catch {
    result = 'error';
  }

  // 6. Persist the outcome.
  if (result === 'error') {
    await markWebhookEventFailed(supabaseService, eventId);
    logWebhook('event_processing_failed', { eventId, eventType });
    return { status: 500, body: { error: 'Webhook processing failed' } };
  }

  await markWebhookEventCompleted(supabaseService, eventId);
  logWebhook('event_processed', {
    eventId,
    eventType,
    result,
    paymentId,
    refundId,
    refundAmount,
  });
  return {
    status: 200,
    body: { status: 'processed', eventId, result },
  };
}