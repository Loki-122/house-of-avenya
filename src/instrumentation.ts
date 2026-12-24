/**
 * Next.js instrumentation — server-side request error capture.
 *
 * Runs in the Vercel Node.js runtime. Captures unhandled server-side
 * exceptions (including React Server Components render errors such as
 * error #441) with their digest, request path and method so they can be
 * matched against browser-side error reports.
 *
 * Only safe, non-sensitive fields are logged: no environment variables,
 * cookies, authorization headers, payment details or request bodies.
 *
 * Rate limiting:
 *   - Uses an in-memory sliding window (50 errors/minute) shared
 *     only by requests within a single serverless function instance.
 *   - Does NOT trust or use client IP headers (x-forwarded-for,
 *     x-real-ip are trivially spoofable).
 *   - On Vercel serverless, each invocation may run in a separate
 *     sandbox, so this rate limit resets per instance and is
 *     best-effort rather than a hard global cap across instances. It
 *     mitigates log flooding within an instance but cannot enforce a
 *     cross-instance cap without an external store (e.g. Redis/KV).
 */

import type { NextRequest } from 'next/server';

const ERROR_LOG_WINDOW_MS = 60 * 1000;
const ERROR_LOG_MAX_PER_WINDOW = 50;

const errorTimestamps: number[] = [];

export function shouldLogError(): boolean {
  const now = Date.now();
  while (errorTimestamps.length > 0 && errorTimestamps[0] < now - ERROR_LOG_WINDOW_MS) {
    errorTimestamps.shift();
  }
  if (errorTimestamps.length >= ERROR_LOG_MAX_PER_WINDOW) {
    return false;
  }
  errorTimestamps.push(now);
  return true;
}

export function sanitizePath(pathname: string): string {
  // Log only the pathname; strip query strings which may contain secrets.
  return pathname.split('?')[0].split('#')[0];
}

function getRequestPathname(request: NextRequest): string {
  try {
    const url = request.nextUrl ?? new URL(request.url);
    return sanitizePath(url.pathname);
  } catch {
    return '[unknown]';
  }
}

export async function onRequestError(context: {
  error: Error;
  request: NextRequest;
  event: unknown;
}): Promise<void> {
  if (!shouldLogError()) {
    return;
  }

  const { error, request } = context ?? {};
  const digest = (error as { digest?: string } | null | undefined)?.digest;

  console.error(
    '[server-error]',
    JSON.stringify({
      message: error?.message,
      digest,
      method: request?.method,
      path: getRequestPathname(request as NextRequest),
    }),
  );
}
