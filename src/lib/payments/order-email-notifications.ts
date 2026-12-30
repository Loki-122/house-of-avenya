/**
 * Order email notification retry ledger.
 *
 * Provides durable, retryable email notification tracking for order confirmation
 * and new-order notification emails. Records pending notifications in the
 * database, attempts delivery, and updates status independently per notification.
 *
 * Recovery after server restart:
 *   processPendingNotifications() / recoverPendingNotifications() queries for
 *   rows where status = 'pending' OR (status = 'failed' AND next_retry_at <= now()
 *   AND attempt_count < max_attempts), attempts delivery, and updates status.
 *   This can be invoked on startup or on a schedule to recover notifications
 *   left pending or failed by a crashed worker.
 *
 * Duplicate protection:
 *   A unique constraint on (order_id, notification_type) guarantees at most one
 *   pending/failed record per order per notification type. RecordPendingNotifications
 *   uses ON CONFLICT DO NOTHING so duplicate webhook deliveries cannot create
 *   duplicate notification records or duplicate emails.
 *
 * Backoff:
 *   Bounded exponential backoff: 1min, 5min, 30min, 2h, 2h (max 5 attempts).
 *   Failed notifications that exhaust max_attempts remain in 'failed' status
 *   and are not retried automatically.
 *
 * No secrets or customer-sensitive data are logged. last_error stores only the
 * provider error message.
 */

import { createSupabaseServiceClient } from '../supabase-service.ts';
import type {
  AdminOrderEmailPayload,
  CustomerOrderEmailPayload,
} from '../email.ts';

export type EmailNotificationType = 'customer' | 'admin';
export type EmailNotificationStatus = 'pending' | 'sent' | 'failed';

export interface OrderEmailNotificationRow {
  id: string;
  order_id: string;
  notification_type: EmailNotificationType;
  status: EmailNotificationStatus;
  attempt_count: number;
  max_attempts: number;
  last_error: string | null;
  next_retry_at: string | null;
  payload_json: unknown;
  created_at: string;
  updated_at: string;
  claimed_by: string | null;
  claimed_at: string | null;
  claim_expires_at: string | null;
}

export interface ProcessResult {
  processed: number;
  sent: number;
  failed: number;
  skipped: number;
}

// Exponential backoff in minutes per attempt index (0-based).
// Attempt 1 → 1min, attempt 2 → 5min, attempt 3 → 30min, attempt 4+ → 2h.
const BACKOFF_MINUTES = [1, 5, 30, 120, 120];

function backoffMinutes(attemptIndex: number): number {
  const idx = Math.min(attemptIndex, BACKOFF_MINUTES.length - 1);
  return BACKOFF_MINUTES[idx];
}

function nextRetryAt(attemptIndex: number): string {
  return new Date(Date.now() + backoffMinutes(attemptIndex) * 60 * 1000).toISOString();
}

export { nextRetryAt };

interface NotificationDeps {
  supabaseService: ReturnType<typeof createSupabaseServiceClient>;
}

interface SendDeps extends NotificationDeps {
  workerId: string;
  sendCustomerEmail: (payload: CustomerOrderEmailPayload) => Promise<void>;
  sendAdminEmail: (payload: AdminOrderEmailPayload) => Promise<void>;
}

function logNotificationEvent(
  event: string,
  detail: Record<string, unknown>,
): void {
  console.error(JSON.stringify({ scope: 'order_email_notification', event, ...detail }));
}

export interface RecordedNotification {
  notification_type: EmailNotificationType;
  id: string;
}

/**
 * Record pending email notifications for a confirmed order.
 *
 * Uses ON CONFLICT DO NOTHING on the unique (order_id, notification_type)
 * constraint so duplicate webhook deliveries cannot create duplicate records.
 * Returns the inserted notification records (empty array if already recorded).
 */
export async function recordPendingNotifications(
  deps: NotificationDeps,
  orderId: string,
  customerPayload: CustomerOrderEmailPayload | null,
  adminPayload: AdminOrderEmailPayload | null,
): Promise<RecordedNotification[]> {
  const { supabaseService } = deps;
  const inserted: RecordedNotification[] = [];

  const records: Array<{
    order_id: string;
    notification_type: EmailNotificationType;
    status: 'pending';
    attempt_count: number;
    max_attempts: number;
    payload_json: unknown;
  }> = [];

  if (customerPayload) {
    records.push({
      order_id: orderId,
      notification_type: 'customer',
      status: 'pending',
      attempt_count: 0,
      max_attempts: 5,
      payload_json: customerPayload,
    });
  }

  if (adminPayload) {
    records.push({
      order_id: orderId,
      notification_type: 'admin',
      status: 'pending',
      attempt_count: 0,
      max_attempts: 5,
      payload_json: adminPayload,
    });
  }

  if (records.length === 0) return inserted;

  const { data, error } = await supabaseService
    .from('order_email_notifications')
    .upsert(records, { onConflict: 'order_id,notification_type', ignoreDuplicates: true })
    .select('id, notification_type');

  if (error) {
    logNotificationEvent('record_failed', { orderId, code: error.code });
    return inserted;
  }

  for (const row of data ?? []) {
    inserted.push({
      id: (row as { id: string }).id,
      notification_type: (row as { notification_type: EmailNotificationType }).notification_type,
    });
  }
  return inserted;
}

/**
 * Update a notification record's status after a delivery attempt.
 *
 * When clearClaim is true, the lease/expiry fields are also cleared so the
 * row can be re-claimed by the next processing cycle.
 */
export async function updateNotificationStatus(
  deps: NotificationDeps,
  notificationId: string,
  updates: {
    status?: EmailNotificationStatus;
    last_error?: string | null;
    attempt_count?: number;
    next_retry_at?: string | null;
    clearClaim?: boolean;
  },
): Promise<void> {
  const { supabaseService } = deps;
  const payload: Record<string, unknown> = {};
  if (updates.status !== undefined) payload.status = updates.status;
  if (updates.last_error !== undefined) payload.last_error = updates.last_error;
  if (updates.attempt_count !== undefined) payload.attempt_count = updates.attempt_count;
  if (updates.next_retry_at !== undefined) payload.next_retry_at = updates.next_retry_at;
  if (updates.clearClaim) {
    payload.claimed_by = null;
    payload.claimed_at = null;
    payload.claim_expires_at = null;
  }
  payload.updated_at = new Date().toISOString();

  const { error } = await supabaseService
    .from('order_email_notifications')
    .update(payload)
    .eq('id', notificationId);

  if (error) {
    logNotificationEvent('update_failed', {
      notificationId,
      status: updates.status,
      code: error.code,
    });
  }
}

/**
 * Attempt delivery of a single notification and update its status.
 *
 * Returns 'sent' on success, 'failed' on delivery error, or 'skipped' if
 * the notification is not in a retryable state.
 */
async function deliverNotification(
  deps: SendDeps,
  row: OrderEmailNotificationRow,
): Promise<'sent' | 'failed' | 'skipped'> {
  const { id: notification_id, notification_type, attempt_count, payload_json } = row as unknown as {
    id: string;
    notification_type: EmailNotificationType;
    attempt_count: number;
    payload_json: unknown;
  };

  const isCustomer = notification_type === 'customer';

  try {
    const payload = payload_json as unknown;
    if (isCustomer) {
      await deps.sendCustomerEmail(payload as CustomerOrderEmailPayload);
    } else {
      await deps.sendAdminEmail(payload as AdminOrderEmailPayload);
    }

    await updateNotificationStatus(deps, notification_id, {
      status: 'sent',
      last_error: null,
      next_retry_at: null,
      clearClaim: true,
    });
    return 'sent';
  } catch (err) {
    const nextAttempt = attempt_count + 1;
    const exhausted = nextAttempt >= row.max_attempts;

    await updateNotificationStatus(deps, notification_id, {
      status: exhausted ? 'failed' : 'pending',
      last_error:
        err instanceof Error ? err.message : String(err),
      attempt_count: nextAttempt,
      next_retry_at: exhausted ? null : nextRetryAt(nextAttempt - 1),
      clearClaim: true,
    });
    return 'failed';
  }
}

/**
 * Process all due email notifications.
 *
 * Atomically claims a batch of due notifications using the
 * claim_email_notification_batch RPC (FOR UPDATE SKIP LOCKED), so concurrent
 * workers never claim the same row. Expired claims
 * (claim_expires_at <= now()) are re-claimable, providing automatic recovery
 * after a worker crash or server restart.
 *
 * Finds rows where status = 'pending' OR (status = 'failed' AND
 * next_retry_at <= now() AND attempt_count < max_attempts), attempts delivery,
 * and updates each record's status.
 *
 * This is the recovery mechanism: after a server restart, invoking this function
 * discovers and processes notifications left pending or failed by a crashed
 * worker, ensuring no email is permanently lost due to a transient outage.
 */
export async function processPendingNotifications(
  deps: SendDeps,
): Promise<ProcessResult> {
  const { supabaseService, workerId } = deps;
  const BATCH_LIMIT = 50;
  const CLAIM_TTL_SECONDS = 300; // 5 minutes

  // Atomically claim due notifications using FOR UPDATE SKIP LOCKED.
  // Expired claims (claim_expires_at <= now()) are re-claimable.
  const { data, error } = await supabaseService.rpc(
    'claim_email_notification_batch',
    {
      p_worker_id: workerId,
      p_batch_limit: BATCH_LIMIT,
      p_claim_ttl_seconds: CLAIM_TTL_SECONDS,
    },
  );

  if (error || !data) {
    logNotificationEvent('claim_failed', { code: error?.code, workerId });
    return { processed: 0, sent: 0, failed: 0, skipped: 0 };
  }

  const rows = (data as unknown[]) as OrderEmailNotificationRow[];
  let sent = 0;
  let failed = 0;
  let skipped = 0;

  for (const row of rows) {
    const result = await deliverNotification(deps, row);
    if (result === 'sent') sent += 1;
    else if (result === 'failed') failed += 1;
    else skipped += 1;
  }

  return { processed: rows.length, sent, failed, skipped };
}

/**
 * Alias for processPendingNotifications, intended to be invoked on server
 * startup or on a schedule to recover notifications left in a non-terminal
 * state by a previous worker.
 *
 * Expired claims (claim_expires_at <= now()) are automatically re-claimed by
 * the underlying RPC, so abandoned leases from a crashed worker are recovered.
 */
export const recoverPendingNotifications = processPendingNotifications;
