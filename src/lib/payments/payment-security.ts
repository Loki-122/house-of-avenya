/**
 * Payment-related security helpers (signatures + cron auth).
 *
 * Uses Node's crypto (available in the Next.js server runtime and in the Node
 * test runner). Secrets are never logged; only booleans / generic reasons are
 * returned to callers.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Razorpay checkout signature: HMAC-SHA256(`${order_id}|${payment_id}`, secret).
 * This is the same process the verification route already used.
 */
export function computeRazorpaySignature(
  secret: string,
  razorpayOrderId: string,
  razorpayPaymentId: string,
): string {
  return createHmac('sha256', secret)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest('hex');
}

/**
 * Constant-time verification of a Razorpay checkout signature.
 * Returns false (never throws) on malformed input.
 */
export function verifyRazorpaySignature(
  secret: string,
  razorpayOrderId: string,
  razorpayPaymentId: string,
  providedSignature: string,
): boolean {
  if (!secret || !providedSignature) return false;
  const expected = computeRazorpaySignature(secret, razorpayOrderId, razorpayPaymentId);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(providedSignature, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Razorpay webhook signature: HMAC-SHA256(rawBody, webhook_secret).
 * Verifies the webhook payload originated from Razorpay. The secret is the
 * dedicated RAZORPAY_WEBHOOK_SECRET, not the API key secret.
 */
export function computeRazorpayWebhookSignature(secret: string, rawBody: string): string {
  return createHmac('sha256', secret).update(rawBody).digest('hex');
}

/**
 * Constant-time verification of a Razorpay webhook signature.
 * Returns false (never throws) on malformed input.
 */
export function verifyRazorpayWebhookSignature(
  secret: string,
  rawBody: string,
  providedSignature: string,
): boolean {
  if (!secret || !providedSignature) return false;
  const expected = computeRazorpayWebhookSignature(secret, rawBody);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(providedSignature, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Fail-closed cron authorization. Returns true only when a secret is configured
 * AND the Authorization header is an exact `Bearer <secret>` match.
 *
 * A missing secret always returns false so the job never runs unauthenticated.
 */
export function authorizeCron(
  secret: string | undefined | null,
  authHeader: string | null,
): boolean {
  if (!secret) return false;
  if (!authHeader) return false;
  const expected = Buffer.from(`Bearer ${secret}`, 'utf8');
  const actual = Buffer.from(authHeader, 'utf8');
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}