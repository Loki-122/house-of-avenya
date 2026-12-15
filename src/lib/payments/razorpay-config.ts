export type RazorpayConfigIssue =
  | 'invalid_deployment_environment'
  | 'missing_credentials'
  | 'invalid_credentials'
  | 'mode_mismatch';

type RazorpayEnvironment = {
  NODE_ENV?: string;
  VERCEL_ENV?: string;
  NEXT_PUBLIC_RAZORPAY_KEY_ID?: string;
  RAZORPAY_KEY_SECRET?: string;
};

type RazorpayConfiguration =
  | { ok: true; keyId: string; keySecret: string }
  | { ok: false; reason: RazorpayConfigIssue };

type RazorpayMode = 'live' | 'test';

function expectedMode(env: RazorpayEnvironment): RazorpayMode | null {
  if (env.VERCEL_ENV !== undefined) {
    if (env.VERCEL_ENV === 'production') return 'live';
    if (env.VERCEL_ENV === 'preview' || env.VERCEL_ENV === 'development') {
      return 'test';
    }
    return null;
  }

  if (env.NODE_ENV === 'production') return 'live';
  if (env.NODE_ENV === 'development' || env.NODE_ENV === 'test') return 'test';
  return null;
}

/**
 * Validates that both credentials are configured and that the key ID mode
 * matches the deployment. Razorpay secrets do not encode their key ID, so
 * only Razorpay itself can verify that the secret belongs to that ID.
 */
export function resolveRazorpayConfiguration(
  env: RazorpayEnvironment,
): RazorpayConfiguration {
  const mode = expectedMode(env);
  if (!mode) return { ok: false, reason: 'invalid_deployment_environment' };

  const keyId = env.NEXT_PUBLIC_RAZORPAY_KEY_ID?.trim();
  const keySecret = env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) {
    return { ok: false, reason: 'missing_credentials' };
  }

  const keyIdMatch = /^rzp_(live|test)_[A-Za-z0-9]+$/.exec(keyId);
  const normalizedSecret = keySecret.toLowerCase();
  if (
    !keyIdMatch ||
    normalizedSecret.includes('your_') ||
    normalizedSecret.includes('replace-with') ||
    normalizedSecret.includes('change-me') ||
    normalizedSecret.includes('placeholder')
  ) {
    return { ok: false, reason: 'invalid_credentials' };
  }

  if (keyIdMatch[1] !== mode) {
    return { ok: false, reason: 'mode_mismatch' };
  }

  return { ok: true, keyId, keySecret };
}
