export type RecoveryCredentials =
  | { kind: 'pkce'; code: string }
  | { kind: 'implicit'; accessToken: string; refreshToken: string };

export type RecoveryLinkParseResult =
  | { status: 'credentials'; credentials: RecoveryCredentials }
  | { status: 'missing' }
  | { status: 'invalid'; message: string };

const INVALID_LINK_MESSAGE =
  'This password reset link is invalid or has expired. Please request a new one.';

function parseFragment(fragment: string): URLSearchParams {
  return new URLSearchParams(fragment.startsWith('#') ? fragment.slice(1) : fragment);
}

export function parseRecoveryLink(input: {
  search?: string;
  hash?: string;
}): RecoveryLinkParseResult {
  const search = new URLSearchParams(input.search ?? '');
  const hash = parseFragment(input.hash ?? '');

  const errorCode = search.get('error') ?? hash.get('error');
  if (errorCode) {
    const description =
      search.get('error_description') ?? hash.get('error_description') ?? '';
    return {
      status: 'invalid',
      message: description
        ? `${INVALID_LINK_MESSAGE} (${description})`
        : INVALID_LINK_MESSAGE,
    };
  }

  const code = search.get('code') ?? '';
  if (code) {
    return { status: 'credentials', credentials: { kind: 'pkce', code } };
  }

  const accessToken = hash.get('access_token') ?? '';
  const refreshToken = hash.get('refresh_token') ?? '';
  const type = hash.get('type') ?? '';

  if (accessToken || refreshToken) {
    if (!accessToken || !refreshToken || type !== 'recovery') {
      return { status: 'invalid', message: INVALID_LINK_MESSAGE };
    }
    return {
      status: 'credentials',
      credentials: { kind: 'implicit', accessToken, refreshToken },
    };
  }

  return { status: 'missing' };
}

export function stripRecoveryCredentials(url: URL): void {
  url.searchParams.delete('code');
  url.searchParams.delete('access_token');
  url.searchParams.delete('refresh_token');
  url.searchParams.delete('token_type');
  url.searchParams.delete('expires_at');
  url.searchParams.delete('type');
  url.searchParams.delete('error');
  url.searchParams.delete('error_description');
  url.hash = '';
}

function simpleFingerprint(value: string): string {
  let hash = 0x811c9dc5;
  let hash2 = 0x1000193;

  for (let index = 0; index < value.length; index += 1) {
    const char = value.charCodeAt(index);
    hash ^= char;
    hash = Math.imul(hash, 0x01000193);
    hash2 ^= char + index;
    hash2 = Math.imul(hash2, 0x85ebca6b);
  }

  const first = (hash >>> 0).toString(16).padStart(8, '0');
  const second = (hash2 >>> 0).toString(16).padStart(8, '0');
  return `${first}${second}`;
}

export async function fingerprintAccessToken(accessToken: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const digest = await subtle.digest(
      'SHA-256',
      new TextEncoder().encode(accessToken),
    );
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
  }
  return simpleFingerprint(accessToken);
}
  export async function fingerprintRecoveryCredentials(
  credentials: RecoveryCredentials,
): Promise<string> {
  const material =
    credentials.kind === 'pkce'
      ? `pkce:${credentials.code}`
      : `implicit:${credentials.accessToken}:${credentials.refreshToken}`;

  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const digest = await subtle.digest(
      'SHA-256',
      new TextEncoder().encode(material),
    );
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
  }

  return simpleFingerprint(material);
}