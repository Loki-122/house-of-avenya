import { NextResponse } from 'next/server';
import { getCustomerSessionWithToken } from '@/lib/auth';
import { createSupabaseServiceClient } from '@/lib/supabase-service';
import { CUSTOMER_SESSION_COOKIE } from '@/lib/customer-cookie';

function cookieAttributes(maxAge: number): string {
  return ['Path=/', `Max-Age=${maxAge}`, 'SameSite=Lax', 'Secure'].join('; ');
}

export async function POST() {
  try {
    const session = await getCustomerSessionWithToken();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const userId = session.user.id;

    const supabaseAdmin = createSupabaseServiceClient();
    const { error } = await supabaseAdmin.auth.admin.deleteUser(userId);

    if (error) {
      return NextResponse.json({ error: 'Failed to delete account' }, { status: 500 });
    }

    const response = NextResponse.json({ ok: true });
    response.headers.set('Set-Cookie', `${CUSTOMER_SESSION_COOKIE}=; ${cookieAttributes(0)}`);
    return response;
  } catch {
    return NextResponse.json({ error: 'Failed to delete account' }, { status: 500 });
  }
}
