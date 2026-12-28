import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { verifyAdminSessionCookieValue } from '@/lib/admin-session-cookie';
import { ADMIN_SESSION_COOKIE } from '@/lib/admin-cookie';
import { verifySupabaseAccessToken } from '@/lib/supabase-session';
import { createSupabaseServiceClient } from '@/lib/supabase-service';
import { createRazorpayGateway } from '@/lib/payments/razorpay-gateway';
import { resolveRazorpayConfiguration } from '@/lib/payments/razorpay-config';
import { handleReconcileCore } from '@/lib/payments/admin-reconcile-core';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const cookieStore = await cookies();
  const adminSessionCookieValue = cookieStore.get(ADMIN_SESSION_COOKIE)?.value;

  const origin = request.headers.get('origin');
  const isSameOrigin = origin !== null && origin === new URL(request.url).origin;

  const result = await handleReconcileCore({
    isSameOrigin,
    adminSessionCookieValue,
    verifyAdminSession: verifyAdminSessionCookieValue,
    verifyAccessToken: verifySupabaseAccessToken,
    resolveConfig: resolveRazorpayConfiguration,
    fetchOrder: async () => {
      const supabaseService = createSupabaseServiceClient();
      return await supabaseService
        .from('orders')
        .select('id, status, payment_status, total, razorpay_order_id, razorpay_payment_id')
        .eq('id', '6a68bf05-e755-4bc3-8e30-0d88c1fb08ae')
        .single();
    },
    fetchPayment: async (paymentId: string) => {
      const configuration = resolveRazorpayConfiguration(process.env);
      if (!configuration.ok) throw new Error('config');
      const gateway = createRazorpayGateway(configuration.keyId, configuration.keySecret);
      return gateway.fetchPayment(paymentId);
    },
    rpc: async (name: string, params: Record<string, unknown>) => {
      const supabaseService = createSupabaseServiceClient();
      return await supabaseService.rpc(name, params);
    },
    env: process.env as Record<string, string | undefined>,
  });

  return NextResponse.json(result.body, { status: result.status });
}
