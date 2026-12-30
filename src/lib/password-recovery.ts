import {
  fingerprintAccessToken,
  fingerprintRecoveryCredentials,
  type RecoveryCredentials,
} from './recovery-link';
import type { RecoveryMarker } from './recovery-marker';

export type RecoverySessionLike = {
  access_token: string;
  refresh_token: string;
  user: { id: string; email?: string | null };
};

export type RecoveryExchangeResult = {
  session: RecoverySessionLike | null;
  error: { message: string } | null;
};

export type RecoveryAuthClient = {
  exchangeCodeForSession(code: string): Promise<RecoveryExchangeResult>;
  setSession(session: {
    access_token: string;
    refresh_token: string;
  }): Promise<RecoveryExchangeResult>;
  getSession(): Promise<{ session: RecoverySessionLike | null }>;
  updateUser(user: { password: string }): Promise<{
    error: { message: string } | null;
  }>;
};

export type RecoveryInvalidReason =
  | 'missing_link'
  | 'invalid_link'
  | 'expired_link'
  | 'reused_link'
  | 'session_mismatch'
  | 'session_unavailable'
  | 'cookie_sync_failed';

export type RecoveryPreparationResult =
  | {
      status: 'ready';
      session: RecoverySessionLike;
      marker: RecoveryMarker;
    }
  | {
      status: 'invalid';
      reason: RecoveryInvalidReason;
      message: string;
    };

export type PrepareRecoverySessionInput = {
  credentials: RecoveryCredentials | null;
  marker: RecoveryMarker | null;
  existingSession: RecoverySessionLike | null;
  establish: (credentials: RecoveryCredentials) => Promise<RecoveryExchangeResult>;
  syncCookie: (session: RecoverySessionLike) => Promise<boolean>;
};

const INVALID_MESSAGES: Record<RecoveryInvalidReason, string> = {
  missing_link:
    'This reset link is missing or incomplete. Please request a new password reset link.',
  invalid_link:
    'This password reset link is invalid. Please request a new one.',
  expired_link:
    'This password reset link has expired. Please request a new one.',
  reused_link:
    'This password reset link has already been used. Please request a new one.',
  session_mismatch:
    'This reset link does not match the current session. Please open the link from your email in this browser or request a new reset.',
  session_unavailable:
    'We could not establish a recovery session. Please request a new password reset link.',
  cookie_sync_failed:
    'We could not secure your session. Please try again or request a new reset link.',
};

export function classifyRecoveryError(
  message: string | null | undefined,
): RecoveryInvalidReason {
  const value = (message ?? '').toLowerCase();

  if (value.includes('expired') || value.includes('otp expired')) {
    return 'expired_link';
  }
  if (
    value.includes('already been used') ||
    value.includes('already used') ||
    value.includes('reused') ||
    value.includes('invalid flow state') ||
    value.includes('code grant invalid')
  ) {
    return 'reused_link';
  }
  if (
    value.includes('session missing') ||
    value.includes('no session') ||
    value.includes('not authenticated')
  ) {
    return 'session_unavailable';
  }
  if (
    value.includes('invalid') ||
    value.includes('not found') ||
    value.includes('unknown') ||
    value.includes('bad request')
  ) {
    return 'invalid_link';
  }

  return 'invalid_link';
}

function ready(
  session: RecoverySessionLike,
  marker: RecoveryMarker,
): RecoveryPreparationResult {
  return { status: 'ready', session, marker };
}

function invalid(
  reason: RecoveryInvalidReason,
): RecoveryPreparationResult {
  return { status: 'invalid', reason, message: INVALID_MESSAGES[reason] };
}

async function syncAndReady(
  session: RecoverySessionLike,
  marker: RecoveryMarker,
  syncCookie: PrepareRecoverySessionInput['syncCookie'],
): Promise<RecoveryPreparationResult> {
  if (!(await syncCookie(session))) {
    return invalid('cookie_sync_failed');
  }
  return ready(session, marker);
}

export async function prepareRecoverySession({
  credentials,
  marker,
  existingSession,
  establish,
  syncCookie,
}: PrepareRecoverySessionInput): Promise<RecoveryPreparationResult> {
  if (credentials) {
    const fingerprint = await fingerprintRecoveryCredentials(credentials);

    if (
      marker &&
      marker.fingerprint === fingerprint &&
      existingSession?.user.id === marker.userId &&
      marker.sessionFingerprint ===
        (await fingerprintAccessToken(existingSession.access_token))
    ) {
      return syncAndReady(existingSession, marker, syncCookie);
    }

    const result = await establish(credentials);

    if (!result.session) {
      return invalid(
        classifyRecoveryError(result.error?.message ?? undefined),
      );
    }

    return syncAndReady(result.session, {
      fingerprint,
      userId: result.session.user.id,
      sessionFingerprint: await fingerprintAccessToken(
        result.session.access_token,
      ),
      createdAt: Date.now(),
    }, syncCookie);
  }

  if (marker && existingSession?.user.id === marker.userId) {
    if (
      marker.sessionFingerprint ===
      (await fingerprintAccessToken(existingSession.access_token))
    ) {
      return syncAndReady(existingSession, marker, syncCookie);
    }
    return invalid('session_mismatch');
  }

  if (marker && existingSession && existingSession.user.id !== marker.userId) {
    return invalid('session_mismatch');
  }

  return invalid('missing_link');
}

export type SubmitRecoveryPasswordInput = {
  marker: RecoveryMarker;
  auth: RecoveryAuthClient;
  password: string;
  confirmPassword: string;
  clearMarker: () => void;
};

export type SubmitRecoveryPasswordResult =
  | { status: 'success' }
  | { status: 'invalid'; message: string }
  | { status: 'error'; message: string };

function updateErrorMessage(message: string): string {
  const value = message.toLowerCase();

  if (value.includes('at least 6 characters')) {
    return 'Password must be at least 6 characters.';
  }
  if (
    value.includes('different from the old password') ||
    value.includes('same as the old password')
  ) {
    return 'Please choose a password different from your current one.';
  }
  if (
    value.includes('expired') ||
    value.includes('session') ||
    value.includes('not authenticated')
  ) {
    return 'Your recovery session has expired. Please request a new reset link.';
  }

  return 'Could not update your password. Please try again.';
}

export async function submitRecoveryPassword({
  marker,
  auth,
  password,
  confirmPassword,
  clearMarker,
}: SubmitRecoveryPasswordInput): Promise<SubmitRecoveryPasswordResult> {
  if (!password) {
    return { status: 'invalid', message: 'Please enter a new password.' };
  }
  if (password.length < 6) {
    return {
      status: 'invalid',
      message: 'Password must be at least 6 characters.',
    };
  }
  if (password !== confirmPassword) {
    return { status: 'invalid', message: 'Passwords do not match.' };
  }

  const { session } = await auth.getSession();
  if (!session || session.user.id !== marker.userId) {
    clearMarker();
    return {
      status: 'error',
      message:
        'Your recovery session is no longer valid. Please request a new reset link.',
    };
  }

  const { error } = await auth.updateUser({ password });

  if (error) {
    return { status: 'error', message: updateErrorMessage(error.message) };
  }

  clearMarker();
  return { status: 'success' };
}