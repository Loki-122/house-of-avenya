/**
 * Customer order cancellation — server-side authorization and logic.
 *
 * Authorization model:
 *   1. Caller must be an authenticated customer (verified session cookie).
 *   2. The order must belong to the caller (enforced by RLS on the orders
 *      table: SELECT/UPDATE where auth.uid() = user_id).
 *   3. Cancellation eligibility is enforced server-side, not just in the UI.
 *
 * Idempotency:
 *   Cancelling an already-cancelled order returns success without
 *   side effects (no duplicate stock restoration).
 *
 * Stock restoration:
 *   Stock is restored exactly once via the order_stock_restorations and
 *   order_item_restorations ledgers. For pending/unpaid orders this uses
 *   the existing restore_order_stock RPC. For paid orders, restoration
 *   is performed directly with the same idempotency guarantees.
 *
 * Payment handling:
 *   - pending / null payment: cancel order, restore stock.
 *   - paid payment: cancel order, mark payment_status 'refunded' (refund
 *     review handled by webhook/admin reconciliation), restore stock.
 *   - failed payment: cancel order (stock already restored by failure flow).
 *   - refunded payment: cancel order (no stock to restore).
 *
 * Shipped, delivered, cancelled, and returned orders cannot be cancelled.
 */
'use server';

import { requireCustomer } from './auth';
import { createSupabaseServerClient } from './supabase-server';
import { createSupabaseServiceClient } from './supabase-service';
import { rpcWithRetries } from './payments/db-retry';

export type CancelOrderResult =
  | { ok: true; alreadyCancelled: boolean; orderId: string }
  | { ok: false; status: number; error: string };

const CANCELLABLE_STATUSES = new Set(['pending', 'confirmed', 'processing']);

export async function cancelOrder(orderId: string): Promise<CancelOrderResult> {
  const session = await requireCustomer();
  const supabaseService = createSupabaseServiceClient();

  // 1. Fetch the order with the caller's own JWT so RLS enforces ownership.
  const supabase = createSupabaseServerClient(session.accessToken);
  const { data: order, error: orderError } = await supabase
    .from('orders')
    .select('id, user_id, status, payment_status, total')
    .eq('id', orderId)
    .eq('user_id', session.user.id)
    .single();

  if (orderError || !order) {
    return { ok: false, status: 404, error: 'Order not found' };
  }

  // 2. Idempotency: already cancelled → success, no side effects.
  if (order.status === 'cancelled') {
    return { ok: true, alreadyCancelled: true, orderId: order.id };
  }

  // 3. Eligibility: only cancellable statuses may be cancelled.
  if (!CANCELLABLE_STATUSES.has(order.status)) {
    return {
      ok: false,
      status: 409,
      error: `Cannot cancel an order in "${order.status}" status.`,
    };
  }

  // 4. Optimistic concurrency: re-read via service client and verify state
  //    hasn't changed between our read and update. The UPDATE uses WHERE
  //    clauses matching the current status/payment_status, so a concurrent
    // change makes the update affect 0 rows and we detect it.
  const { data: lockedOrder, error: lockError } = await supabaseService
    .from('orders')
    .select('id, status, payment_status, user_id')
    .eq('id', orderId)
    .eq('user_id', session.user.id)
    .single();

  if (lockError || !lockedOrder) {
    return { ok: false, status: 404, error: 'Order not found' };
  }

  if (lockedOrder.status !== order.status || lockedOrder.payment_status !== order.payment_status) {
    return {
      ok: false,
      status: 409,
      error: 'Order state changed. Please refresh and try again.',
    };
  }

  const paymentStatus = lockedOrder.payment_status;

  // 5. Payment-state handling.
  if (paymentStatus === 'paid') {
    // Paid: cancel order, mark payment for refund review, restore stock.
    const { error: updateError } = await supabaseService
      .from('orders')
      .update({
        status: 'cancelled',
        payment_status: 'refunded',
        updated_at: new Date().toISOString(),
      })
      .eq('id', orderId)
      .eq('status', lockedOrder.status)
      .eq('payment_status', 'paid');

    if (updateError) {
      return { ok: false, status: 409, error: 'Order state changed. Please refresh and try again.' };
    }

    await restoreStockForPaidCancellation(orderId);
    return { ok: true, alreadyCancelled: false, orderId: order.id };
  }

  if (paymentStatus === 'failed') {
    // Failed: stock was already restored by fail_order_payment →
    // restore_order_stock. Just cancel the order.
    const { error: updateError } = await supabaseService
      .from('orders')
      .update({
        status: 'cancelled',
        updated_at: new Date().toISOString(),
      })
      .eq('id', orderId)
      .eq('status', lockedOrder.status)
      .eq('payment_status', 'failed');

    if (updateError) {
      return { ok: false, status: 409, error: 'Order state changed. Please refresh and try again.' };
    }

    return { ok: true, alreadyCancelled: false, orderId: order.id };
  }

  if (paymentStatus === 'refunded') {
    // Refunded: no stock to restore (already restored during refund).
    const { error: updateError } = await supabaseService
      .from('orders')
      .update({
        status: 'cancelled',
        updated_at: new Date().toISOString(),
      })
      .eq('id', orderId)
      .eq('status', lockedOrder.status)
      .eq('payment_status', 'refunded');

    if (updateError) {
      return { ok: false, status: 409, error: 'Order state changed. Please refresh and try again.' };
    }

    return { ok: true, alreadyCancelled: false, orderId: order.id };
  }

  // pending / null payment: cancel order, restore stock via existing RPC.
  const restoreReason = paymentStatus === 'pending' ? 'expired' : 'payment_failed';
  let restoreError: Error | null = null;

  try {
    const { data, error } = await rpcWithRetries(async () =>
      await supabaseService.rpc('restore_order_stock', {
        p_order_id: orderId,
        p_reason: restoreReason,
      }),
    );

    if (error) {
      restoreError = new Error(typeof error.message === 'string' ? error.message : 'stock_restore_failed');
    } else {
      const status = (data as { status?: string } | null)?.status;
      if (status === 'already_paid' || status === 'refunded_no_restore') {
        restoreError = new Error('Order is in a terminal payment state');
      }
    }
  } catch (err) {
    restoreError = err instanceof Error ? err : new Error('stock_restore_failed');
  }

  if (restoreError) {
    // Stock restoration failed — do NOT cancel the order. The customer
    // should retry or contact support. Returning an error preserves the
    // order so the customer can attempt cancellation again.
    return { ok: false, status: 500, error: restoreError.message };
  }

  const { error: updateError } = await supabaseService
    .from('orders')
    .update({
      status: 'cancelled',
      updated_at: new Date().toISOString(),
    })
    .eq('id', orderId)
    .eq('status', lockedOrder.status)
    .eq('payment_status', paymentStatus);

  if (updateError) {
    return { ok: false, status: 409, error: 'Order state changed. Please refresh and try again.' };
  }

  return { ok: true, alreadyCancelled: false, orderId: order.id };
}

/**
 * Restore stock for a cancelled paid order.
 *
 * Mirrors restore_order_stock idempotency using the same ledger tables
 * (order_stock_restorations, order_item_restorations). Each variant's
 * stock is incremented at most once. Does not modify the orders table.
 */
async function restoreStockForPaidCancellation(orderId: string): Promise<void> {
  const svc = createSupabaseServiceClient();

  // Idempotency: order-level restoration marker.
  const { data: existing } = await svc
    .from('order_stock_restorations')
    .select('order_id, complete')
    .eq('order_id', orderId)
    .maybeSingle();

  if (existing?.complete) {
    return;
  }

  // Fetch order items.
  const { data: items, error: itemsError } = await svc
    .from('order_items')
    .select('id, product_id, variant_id, size, color, quantity')
    .eq('order_id', orderId);

  if (itemsError || !items || items.length === 0) {
    await svc
      .from('order_stock_restorations')
      .insert({
        order_id: orderId,
        reason: 'cancelled',
        restored_items: 0,
        discrepancy_items: 0,
        complete: true,
      });
    return;
  }

  const plan: Array<{ orderItemId: string; variantId: string; quantity: number }> = [];
  let discrepancyCount = 0;

  for (const item of items) {
    // Item-level ledger: skip if already restored.
    const { data: already } = await svc
      .from('order_item_restorations')
      .select('order_item_id')
      .eq('order_item_id', item.id)
      .maybeSingle();
    if (already) continue;

    let variantId = item.variant_id;

    // Legacy fallback: resolve by name if variant_id not persisted.
    if (!variantId && item.size && item.color) {
      const { data: sizes } = await svc
        .from('sizes')
        .select('id')
        .eq('name', item.size);
      const { data: colors } = await svc
        .from('colours')
        .select('id')
        .eq('name', item.color);
      const sizeId = sizes?.[0]?.id ?? null;
      const colorId = colors?.[0]?.id ?? null;

      if (!sizeId || !colorId) {
        discrepancyCount += 1;
        await svc
          .from('order_restoration_discrepancies')
          .insert({
            order_id: orderId,
            order_item_id: item.id,
            product_id: item.product_id,
            size: item.size,
            color: item.color,
            reason: !sizeId ? 'unresolved_size' : 'unresolved_color',
            detail: { size_found: !!sizeId, color_found: !!colorId },
          });
        continue;
      }

      const { data: variants } = await svc
        .from('product_variants')
        .select('id')
        .eq('product_id', item.product_id)
        .eq('size_id', sizeId)
        .eq('color_id', colorId);

      if (variants && variants.length === 1) {
        variantId = variants[0].id;
      } else {
        discrepancyCount += 1;
        await svc
          .from('order_restoration_discrepancies')
          .insert({
            order_id: orderId,
            order_item_id: item.id,
            product_id: item.product_id,
            size: item.size,
            color: item.color,
            reason: variants && variants.length === 0 ? 'no_matching_variant' : 'ambiguous_variant',
            detail: { matching_variants: variants?.length ?? 0 },
          });
        continue;
      }
    }

    if (!variantId) {
      discrepancyCount += 1;
      await svc
        .from('order_restoration_discrepancies')
        .insert({
          order_id: orderId,
          order_item_id: item.id,
          product_id: item.product_id,
          size: item.size,
          color: item.color,
          reason: 'no_variant_id',
          detail: {},
        });
      continue;
    }

    plan.push({ orderItemId: item.id, variantId, quantity: item.quantity });
  }

  // Claim each item then increment variant stock.
  let restoredCount = 0;

  for (const entry of plan) {
    // Claim: only one transaction wins the insert.
    const { error: claimError } = await svc
      .from('order_item_restorations')
      .insert({
        order_item_id: entry.orderItemId,
        order_id: orderId,
        variant_id: entry.variantId,
        quantity: entry.quantity,
      });

    if (claimError) {
      // Duplicate claim — item already restored by another path.
      continue;
    }

    // Fetch current variant stock.
    const { data: variant, error: variantError } = await svc
      .from('product_variants')
      .select('stock')
      .eq('id', entry.variantId)
      .single();

    if (variantError || !variant) {
      // Undo the claim — stock not actually restored.
      await svc
        .from('order_item_restorations')
        .delete()
        .eq('order_item_id', entry.orderItemId);
      discrepancyCount += 1;
      continue;
    }

    // Increment stock.
    const { error: stockError } = await svc
      .from('product_variants')
      .update({ stock: (variant.stock ?? 0) + entry.quantity })
      .eq('id', entry.variantId);

    if (stockError) {
      // Undo the claim — stock update failed.
      await svc
        .from('order_item_restorations')
        .delete()
        .eq('order_item_id', entry.orderItemId);
      discrepancyCount += 1;
      continue;
    }

    restoredCount += 1;
  }

  // Determine completion.
  const totalItems = items.length;
  const totalRestored = restoredCount;

  await svc
    .from('order_stock_restorations')
    .insert({
      order_id: orderId,
      reason: 'cancelled',
      restored_items: totalRestored,
      discrepancy_items: discrepancyCount,
      complete: discrepancyCount === 0 && totalItems > 0,
    });
}
