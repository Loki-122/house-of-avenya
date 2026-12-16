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

    const { data: existingOrder, error: existingError } = await supabase
      .from('orders')
      .select('id, order_number, payment_status')
      .eq('user_id', session.user.id)
      .eq('idempotency_key', idempotencyKey)
      .maybeSingle();

    if (existingError) {
      console.error('[checkout][create_order] idempotency pre-check failed', existingError);
    } else if (existingOrder) {
      return NextResponse.json({
        order_id: existingOrder.id,
        order_number: existingOrder.order_number,
        already_exists: true,
        payment_status: existingOrder.payment_status,
      });
    }

    let { data, error } = await supabase.rpc('create_order_from_cart', {
      p_user_id: session.user.id,
      p_address_id: addressId,
      p_idempotency_key: idempotencyKey,
    });
    let usedTwoArgumentFallback = false;

    const messageOf = (value: unknown): string =>
      value && typeof value === 'object' && 'message' in value && typeof (value as { message?: unknown }).message === 'string'
        ? (value as { message: string }).message
        : '';
    const codeOf = (value: unknown): string =>
      value && typeof value === 'object' && 'code' in value && typeof (value as { code?: unknown }).code === 'string'
        ? (value as { code: string }).code
        : '';

    if (
      error &&
      (codeOf(error) === '42883' ||
        messageOf(error).includes('Could not find the function') ||
        messageOf(error).includes('does not exist'))
    ) {
      usedTwoArgumentFallback = true;
      ({ data, error } = await supabase.rpc('create_order_from_cart', {
        p_user_id: session.user.id,
        p_address_id: addressId,
      }));
    }

    if (error && codeOf(error) === '23505') {
      const { data: racedOrder } = await supabase
        .from('orders')
        .select('id, order_number, payment_status')
        .eq('user_id', session.user.id)
        .eq('idempotency_key', idempotencyKey)
        .maybeSingle();
      if (racedOrder) {
        return NextResponse.json({
          order_id: racedOrder.id,
          order_number: racedOrder.order_number,
          already_exists: true,
          payment_status: racedOrder.payment_status,
        });
      }
    }

    if (error) {
      console.error('[checkout][create_order]', error);
      const message = error.message || 'Failed to create order';
      if (
        message.includes('empty') ||
        message.includes('not found') ||
        message.includes('stock') ||
        message.includes('Insufficient') ||
        message.includes('Address') ||
        message.includes('address') ||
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

    const createdOrderId = (data as { order_id?: unknown }).order_id;
    if (usedTwoArgumentFallback && typeof createdOrderId === 'string') {
      const { error: stampError } = await supabase
        .from('orders')
        .update({ idempotency_key: idempotencyKey })
        .eq('id', createdOrderId)
        .eq('user_id', session.user.id)
        .is('idempotency_key', null);
      if (stampError) {
        console.error('[checkout][create_order] failed to stamp idempotency key', stampError);
      }
    }

    return NextResponse.json({ payment_status: 'pending', ...data });
  } catch (err) {
    console.error('[checkout][create_order] unexpected', err);
    return NextResponse.json({ error: 'Something went wrong' }, { status: 500 });
  }
}
