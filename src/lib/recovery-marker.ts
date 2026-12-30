import type { RecoveryCredentials } from './recovery-link';
import {
  fingerprintAccessToken,
  fingerprintRecoveryCredentials,
} from './recovery-link';

export type RecoveryMarker = {
  fingerprint: string;
  userId: string;
  sessionFingerprint: string;
  createdAt: number;
};

const STORAGE_KEY = 'avenya_recovery_pending';
const MAX_MARKER_AGE_MS = 24 * 60 * 60 * 1000;

export function readRecoveryMarker(): RecoveryMarker | null {
  if (typeof sessionStorage === 'undefined') return null;

  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;

    const parsed: unknown = JSON.parse(raw);
    if (!isRecoveryMarker(parsed)) {
      clearRecoveryMarker();
      return null;
    }

    if (Date.now() - parsed.createdAt > MAX_MARKER_AGE_MS) {
      clearRecoveryMarker();
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

export async function writeRecoveryMarker(
  credentials: RecoveryCredentials,
  userId: string,
  accessToken: string,
): Promise<RecoveryMarker> {
  const marker: RecoveryMarker = {
    fingerprint: await fingerprintRecoveryCredentials(credentials),
    userId,
    sessionFingerprint: await fingerprintAccessToken(accessToken),
    createdAt: Date.now(),
  };

  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(marker));
  } catch {
    return marker;
  }

  return marker;
}

export function clearRecoveryMarker(): void {
  if (typeof sessionStorage === 'undefined') return;

  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    return;
  }
}

function isRecoveryMarker(value: unknown): value is RecoveryMarker {
  if (typeof value !== 'object' || value === null) return false;

  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.fingerprint === 'string' &&
    candidate.fingerprint.length > 0 &&
    typeof candidate.userId === 'string' &&
    candidate.userId.length > 0 &&
    typeof candidate.sessionFingerprint === 'string' &&
    candidate.sessionFingerprint.length > 0 &&
    typeof candidate.createdAt === 'number' &&
    Number.isFinite(candidate.createdAt)
  );
}