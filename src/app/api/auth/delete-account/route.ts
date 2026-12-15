import { NextResponse } from 'next/server';
import { getCustomerSessionWithToken } from '@/lib/auth';
import { createSupabaseServiceClient } from '@/lib/supabase-service';
import { clearCustomerSessionCookie } from '@/lib/session-cookies';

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
    clearCustomerSessionCookie(response);
    return response;
  } catch {
    return NextResponse.json({ error: 'Failed to delete account' }, { status: 500 });
  }
}
