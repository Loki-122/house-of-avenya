import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase-service';
import { resolveRazorpayConfiguration } from '@/lib/payments/razorpay-config';
import { createRazorpayGateway } from '@/lib/payments/razorpay-gateway';
import { handleWebhookCore, type WebhookDeps } from '@/lib/payments/razorpay-webhook-core';
import { sendAdminNewOrderEmail, sendCustomerOrderConfirmationEmail } from '@/lib/email';

export async function handleWebhook(request: Request): Promise<NextResponse> {
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim();
  if (!webhookSecret) {
    console.error(
      JSON.stringify({ scope: 'razorpay.webhook', event: 'configuration_rejected', reason: 'missing_webhook_secret' }),
    );
    return NextResponse.json(
      { error: 'Webhook configuration error' },
      { status: 503 },
    );
  }

  const configuration = resolveRazorpayConfiguration(process.env);
  if (!configuration.ok) {
    console.error(
      JSON.stringify({ scope: 'razorpay.webhook', event: 'configuration_rejected', reason: configuration.reason }),
    );
    return NextResponse.json(
      { error: 'Payment gateway configuration error' },
      { status: 503 },
    );
  }

  const supabaseService = createSupabaseServiceClient();
  const gateway = createRazorpayGateway(configuration.keyId, configuration.keySecret);
  const deps: WebhookDeps = {
    supabaseService,
    webhookSecret,
    keySecret: configuration.keySecret,
    sendAdminOrderEmail: sendAdminNewOrderEmail,
    sendCustomerOrderEmail: sendCustomerOrderConfirmationEmail,
    async findCapturedPayment(razorpayOrderId: string) {
      const { items } = await gateway.fetchOrderPayments(razorpayOrderId);
      const captured = items.find((item) => item.status === 'captured');
      return captured
        ? { id: captured.id, amount: captured.amount, currency: captured.currency }
        : null;
    },
  };

  const result = await handleWebhookCore(request, deps);
  return NextResponse.json(result.body, { status: result.status });
}

export async function POST(request: Request): Promise<NextResponse> {
  return handleWebhook(request);
}
