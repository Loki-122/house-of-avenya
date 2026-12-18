import { NextResponse, type NextRequest } from 'next/server';

const MAX_BODY_SIZE = 64 * 1024; // 64 KB
const MAX_STRING_VALUE = 1024; // Truncate any single string value to 1 KB
const ALLOWED_CONTENT_TYPES = ['application/json', 'application/csp-report'];

// Safe CSP report fields only — never log raw untrusted payloads.
const SAFE_REPORT_KEYS = [
  'document-uri',
  'referrer',
  'violated-directive',
  'effective-directive',
  'original-policy',
  'status-code',
  'blocked-uri',
  'line-number',
  'column-number',
];

// Per-serverless-instance rate limit: max 100 reports per minute per endpoint.
//
// NOTE: Client IP is intentionally NOT used for rate limiting.
// `x-forwarded-for` and `x-real-ip` are trivially spoofable by the
// client, so trusting them would allow an attacker to either bypass
// the limit (by rotating spoofed IPs) or cause a denial of service
// for a victim (by spoofing their IP). A global sliding window is
// the only sound choice without a trusted edge proxy.
//
// NOTE: This in-memory rate limit resets per serverless function
// instance. On Vercel, each invocation may run in a separate
// sandbox, so the limit is best-effort and not shared across
// instances. It mitigates log flooding from a single client but
// does not provide a hard global cap across all instances.
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX = 100;
const requestTimes: number[] = [];

function isRateLimited(): boolean {
  const now = Date.now();
  while (requestTimes.length > 0 && requestTimes[0] < now - RATE_LIMIT_WINDOW_MS) {
    requestTimes.shift();
  }
  if (requestTimes.length >= RATE_LIMIT_MAX) {
    return true;
  }
  requestTimes.push(now);
  return false;
}

function truncateString(value: string): string {
  if (value.length <= MAX_STRING_VALUE) {
    return value;
  }
  return value.slice(0, MAX_STRING_VALUE) + '…[truncated]';
}

function sanitizeUri(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    const url = new URL(value);
    return truncateString(`${url.origin}${url.pathname}`);
  } catch {
    return '[invalid-uri]';
  }
}

function truncateValue(value: unknown): unknown {
  if (typeof value === 'string') return truncateString(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  return '[non-primitive]';
}

function extractSafeReport(report: Record<string, unknown>): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const key of SAFE_REPORT_KEYS) {
    if (key in report) {
      let value = report[key];
      if (
        key === 'document-uri' ||
        key === 'referrer' ||
        key === 'blocked-uri'
      ) {
        value = sanitizeUri(value);
      } else {
        value = truncateValue(value);
      }
      safe[key] = value;
    }
  }
  return safe;
}

/**
 * Reads the request body as a stream and enforces MAX_BODY_SIZE against
 * the actual bytes received, not the spoofable Content-Length header.
 * Cancels the stream (releasing resources) as soon as the limit is
 * exceeded.
 */
async function readBodyWithSizeLimit(
  request: NextRequest,
): Promise<{ ok: true; body: string } | { ok: false; status: number }> {
  const body = request.body;
  if (!body) {
    return { ok: false, status: 400 };
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > MAX_BODY_SIZE) {
          // Cancel the stream to release backend resources immediately.
          try {
            await reader.cancel();
          } catch {
            // Best-effort cancellation; ignore failures.
          }
          return { ok: false, status: 413 };
        }
        chunks.push(value);
      }
    }
  } catch {
    try {
      await reader.cancel();
    } catch {
      // Best-effort cancellation; ignore failures.
    }
    return { ok: false, status: 400 };
  }

  const bodyText = Buffer.concat(chunks).toString('utf8');
  return { ok: true, body: bodyText };
}

export async function POST(request: NextRequest) {
  // 1. Content-Type check
  const contentType = request.headers.get('content-type') ?? '';
  if (!ALLOWED_CONTENT_TYPES.some((ct) => contentType.includes(ct))) {
    return new NextResponse(null, { status: 400 });
  }

  // 2. Read and enforce body size against actual streamed bytes.
  const readResult = await readBodyWithSizeLimit(request);
  if (!readResult.ok) {
    return new NextResponse(null, { status: readResult.status });
  }

  // 3. Parse JSON safely from the already-read body.
  let body: unknown;
  try {
    body = JSON.parse(readResult.body);
  } catch {
    return new NextResponse(null, { status: 400 });
  }

  // 4. Extract CSP report
  const report =
    body && typeof body === 'object' && 'csp-report' in body
      ? (body as { 'csp-report': Record<string, unknown> })['csp-report']
      : null;

  if (!report || typeof report !== 'object' || Array.isArray(report)) {
    return new NextResponse(null, { status: 400 });
  }

  // 5. Global rate limiting (no reliance on spoofable client IP headers)
  if (isRateLimited()) {
    return new NextResponse(null, { status: 429 });
  }

  // 6. Log only sanitized safe fields — never raw untrusted payload
  const safeReport = extractSafeReport(report as Record<string, unknown>);
  console.error('[csp-violation]', JSON.stringify(safeReport));

  return new NextResponse(null, { status: 204 });
}
