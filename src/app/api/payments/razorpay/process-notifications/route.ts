import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase-service';
import { authorizeCron } from '@/lib/payments/payment-security';
import {
  sendAdminNewOrderEmail,
  sendCustomerOrderConfirmationEmail,
} from '@/lib/email';
import { processPendingNotifications } from '@/lib/payments/order-email-notifications';

async function handle(request: Request): Promise<NextResponse> {
  // Fail-closed cron auth. A missing secret always rejects.
  const secret = process.env.CRON_SECRET;
  const authHeader = request.headers.get('authorization');
  if (!authorizeCron(secret, authHeader)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabaseService = createSupabaseServiceClient();
  const workerId = `process-notifications-${crypto.randomUUID()}`;

  const result = await processPendingNotifications({
    supabaseService,
    workerId,
    sendCustomerEmail: sendCustomerOrderConfirmationEmail,
    sendAdminEmail: sendAdminNewOrderEmail,
  });

  // Never expose secrets or customer information in the response.
  return NextResponse.json({
    processed: result.processed,
    sent: result.sent,
    failed: result.failed,
    skipped: result.skipped,
    workerId,
  });
}

export async function POST(request: Request): Promise<NextResponse> {
  return handle(request);
}

// Vercel Cron invokes the endpoint with GET; the same fail-closed auth applies.
export async function GET(request: Request): Promise<NextResponse> {
  return handle(request);
}
