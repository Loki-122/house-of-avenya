import { createHmac, timingSafeEqual } from 'node:crypto';

export const ADMIN_SESSION_MAX_AGE_SECONDS = 8 * 60 * 60;

export type AdminSessionCookiePayload = {
  version: 1;
  userId: string;
  accessToken: string;
  refreshToken: string;
  issuedAt: number;
  expiresAt: number;
};

export type AdminSessionCookieVerification =
  | { session: AdminSessionCookiePayload; reason: null }
  | {
      session: null;
      reason:
        | 'cookie_too_large'
        | 'cookie_malformed'
        | 'signing_secret_unavailable'
        | 'signature_invalid'
        | 'payload_invalid'
        | 'payload_shape_invalid'
        | 'issued_at_invalid'
        | 'expiry_invalid'
        | 'session_expired';
    };

function getSecret(): string {
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!secret || Buffer.byteLength(secret, 'utf8') < 32) {
    throw new Error('ADMIN_SESSION_SECRET must be configured with at least 32 bytes.');
  }
  return secret;
}

function sign(encodedPayload: string): string {
  return createHmac('sha256', getSecret()).update(encodedPayload).digest('base64url');
}

function encode(payload: AdminSessionCookiePayload): string {
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${encodedPayload}.${sign(encodedPayload)}`;
}

export function createAdminSessionCookieValue(
  accessToken: string,
  refreshToken: string,
  userId: string,
  issuedAt = Math.floor(Date.now() / 1000),
): string {
  return encode({
    version: 1,
    userId,
    accessToken,
    refreshToken,
    issuedAt,
    expiresAt: issuedAt + ADMIN_SESSION_MAX_AGE_SECONDS,
  });
}

export function refreshAdminSessionCookieValue(
  currentValue: string,
  accessToken: string,
  userId: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): string | null {
  const current = verifyAdminSessionCookieValue(currentValue, nowSeconds);
  if (!current || current.userId !== userId) return null;

  return encode({ ...current, accessToken });
}

export function verifyAdminSessionCookieValue(
  value: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): AdminSessionCookiePayload | null {
  return verifyAdminSessionCookieValueDetailed(value, nowSeconds).session;
}

export function verifyAdminSessionCookieValueDetailed(
  value: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): AdminSessionCookieVerification {
  if (value.length > 4096) {
    return { session: null, reason: 'cookie_too_large' };
  }

  const separator = value.lastIndexOf('.');
  if (separator <= 0) {
    return { session: null, reason: 'cookie_malformed' };
  }

  const encodedPayload = value.slice(0, separator);
  const providedSignature = Buffer.from(value.slice(separator + 1), 'base64url');
  let expectedSignature: Buffer;
  try {
    expectedSignature = Buffer.from(sign(encodedPayload), 'base64url');
  } catch {
    return { session: null, reason: 'signing_secret_unavailable' };
  }
  if (
    providedSignature.length !== expectedSignature.length ||
    !timingSafeEqual(providedSignature, expectedSignature)
  ) {
    return { session: null, reason: 'signature_invalid' };
  }

  let payload: unknown;
  try {
    payload = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8'),
    );
  } catch {
    return { session: null, reason: 'payload_invalid' };
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { session: null, reason: 'payload_shape_invalid' };
  }
  const session = payload as Partial<AdminSessionCookiePayload>;
  if (
    session.version !== 1 ||
    typeof session.userId !== 'string' ||
    !session.userId ||
    typeof session.accessToken !== 'string' ||
    !session.accessToken ||
    typeof session.refreshToken !== 'string' ||
    !session.refreshToken ||
    !Number.isInteger(session.issuedAt) ||
    !Number.isInteger(session.expiresAt) ||
    session.expiresAt !== session.issuedAt! + ADMIN_SESSION_MAX_AGE_SECONDS
  ) {
    return { session: null, reason: 'payload_shape_invalid' };
  }

  if (session.issuedAt! < 0 || session.issuedAt! > nowSeconds + 30) {
    return { session: null, reason: 'issued_at_invalid' };
  }
  if (session.expiresAt! <= session.issuedAt!) {
    return { session: null, reason: 'expiry_invalid' };
  }
  if (session.expiresAt! <= nowSeconds) {
    return { session: null, reason: 'session_expired' };
  }

  return { session: session as AdminSessionCookiePayload, reason: null };
}

export function getRecentPasswordAuthenticationTime(
  accessToken: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): number | null {
  const parts = accessToken.split('.');
  if (parts.length !== 3) return null;

  try {
    const claims = JSON.parse(
      Buffer.from(parts[1], 'base64url').toString('utf8'),
    ) as {
      amr?: Array<{ method?: unknown; timestamp?: unknown }>;
    };

    const passwordAuth = claims.amr?.find((method) => {
      const timestamp = method.timestamp;
      return (
        method.method === 'password' &&
        typeof timestamp === 'number' &&
        Number.isInteger(timestamp) &&
        timestamp <= nowSeconds + 30 &&
        nowSeconds - timestamp <= 5 * 60
      );
    });
    const timestamp = passwordAuth?.timestamp;
    return typeof timestamp === 'number' ? timestamp : null;
  } catch {
    return null;
  }
}
