import { NextResponse } from 'next/server';
import { requireCustomer } from '@/lib/auth';
import { createSupabaseServerClient } from '@/lib/supabase-server';
import { createSupabaseServiceClient } from '@/lib/supabase-service';
import { mapCancelOutcome, type CancelRpcOutcome } from '@/lib/account/order-payment-actions';

export const dynamic = 'force-dynamic';

function jsonError(message: string, status: number, reason?: string) {
  return NextResponse.json({ error: message, reason }, { status });
}

/**
 * Cancel an unpaid order.
 *
 * The authoritative atomic check happens in the `cancel_order` RPC (single
 * transaction: locks the order row FOR UPDATE, rejects paid/refunded or
 * authorised/captured payments, then updates status='cancelled' guarded by
 * status/payment_status). A concurrent webhook confirm serialises on the
 * same row lock and cannot overwrite a cancellation or be lost.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ orderId: string }> },
): Promise<NextResponse> {
  try {
    const session = await requireCustomer();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { orderId } = await context.params;

    // Ownership check: the order must belong to the authenticated customer.
    const userClient = createSupabaseServerClient(session.accessToken);
    const { data: order, error: orderError } = await userClient
      .from('orders')
      .select('id')
      .eq('id', orderId)
      .eq('user_id', session.user.id)
      .single();

    if (orderError || !order) {
      return jsonError('Order not found', 404, 'not_cancellable');
    }

    const supabase = createSupabaseServiceClient();

    const { data, error } = await supabase.rpc('cancel_order', {
      p_order_id: orderId,
    });

    if (error) {
      return jsonError('Unable to process cancellation', 500);
    }

    const mapped = mapCancelOutcome((data ?? {}) as CancelRpcOutcome);
    switch (mapped.kind) {
      case 'cancelled':
        return NextResponse.json({ ok: true, status: 'cancelled' });
      case 'not_found':
        return jsonError('Order not found', 404, 'not_cancellable');
      case 'not_cancellable':
        return jsonError(
          'This order is not eligible for cancellation',
          409,
          mapped.reason,
        );
      case 'no_change':
        return jsonError(
          'Order could not be cancelled (state changed)',
          409,
          'no_change',
        );
      case 'reconciliation_required':
        return jsonError(
          'Cancellation needs review and has not been confirmed',
          409,
          'reconciliation_required',
        );
      default:
        return jsonError('Something went wrong', 500);
    }
  } catch {
    return jsonError('Something went wrong', 500);
  }
}