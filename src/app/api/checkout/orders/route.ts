import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase-server';
import { getCustomerSessionWithToken } from '@/lib/auth';
import { parseCheckoutOrderInput } from '@/lib/checkout-order-input';

export async function POST(request: Request) {
  try {
    const session = await getCustomerSessionWithToken();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const parsedInput = parseCheckoutOrderInput(body);
    if (!parsedInput.ok) {
      const error =
        parsedInput.error === 'address_required'
          ? 'Address is required'
          : 'Idempotency key is required';
      return NextResponse.json({ error }, { status: 400 });
    }
    const { addressId, idempotencyKey } = parsedInput.input;

    const supabase = createSupabaseServerClient(session.accessToken);

    const { data, error } = await supabase.rpc('create_order_from_cart', {
      p_user_id: session.user.id,
      p_address_id: addressId,
      p_idempotency_key: idempotencyKey,
    });

    if (error) {
      console.error('[checkout][create_order]', error);
      const message = error.message || 'Failed to create order';
      if (
        message.includes('empty') ||
        message.includes('not found') ||
        message.includes('stock') ||
        message.includes('Address') ||
        message.includes('cart') ||
        message.includes('duplicate') ||
        message.includes('idempotency')
      ) {
        return NextResponse.json({ error: message }, { status: 400 });
      }
      return NextResponse.json({ error: 'Failed to create order. Please try again.' }, { status: 500 });
    }

    if (!data || typeof data !== 'object') {
      return NextResponse.json({ error: 'Failed to create order' }, { status: 500 });
    }

    // Idempotent retry: report the existing order's payment status (fetched
    // server-side, scoped to the authenticated user) so the client never
    // has to guess whether the existing order was actually paid.
    let paymentStatus: string | null = null;
    if (data.already_exists === true) {
      const { data: existing, error: existingError } = await supabase
        .from('orders')
        .select('payment_status')
        .eq('id', data.order_id)
        .eq('user_id', session.user.id)
        .single();

      if (existingError || !existing) {
        console.error('[checkout][create_order] Failed to load existing order status', existingError);
        return NextResponse.json({ error: 'Failed to verify your existing order. Please try again.' }, { status: 500 });
      }
      paymentStatus = existing.payment_status;
    }

    return NextResponse.json({ ...data, payment_status: paymentStatus });
  } catch (err) {
    console.error('[checkout][create_order] unexpected', err);
    return NextResponse.json({ error: 'Something went wrong' }, { status: 500 });
  }
}
