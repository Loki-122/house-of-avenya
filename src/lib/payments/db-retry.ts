/**
 * Bounded retry helper for transient PostgreSQL errors.
 *
 * Only retry errors that are safe to retry:
 *   - 40P01 deadlock_detected
 *   - 40001 serialization_failure
 * Both abort the transaction without committing, so retrying the whole call is
 * safe. Permanent validation / authorization errors are never retried.
 */

export interface DbErrorLike {
  code?: unknown;
  message?: unknown;
}

export interface DbResult<T> {
  data: T | null;
  error: DbErrorLike | null;
}

/** True only for transient, retry-safe database errors. */
export function isRetryableDbError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as DbErrorLike;
  const code = typeof e.code === 'string' ? e.code : '';
  const message = typeof e.message === 'string' ? e.message.toLowerCase() : '';
  return (
    code === '40P01' ||
    code === '40001' ||
    message.includes('deadlock') ||
    message.includes('serialization failure')
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Invoke a Supabase-style RPC call and retry it on transient errors.
 * The `call` function must return `{ data, error }` (Supabase convention); it is
 * expected to be idempotent for the operations we retry.
 */
export async function rpcWithRetries<T>(
  call: () => Promise<DbResult<T>>,
  attempts = 3,
  baseDelayMs = 50,
): Promise<DbResult<T>> {
  let last: DbResult<T> = { data: null, error: null };
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    last = await call();
    if (!last.error) return last;
    if (!isRetryableDbError(last.error) || attempt === attempts - 1) return last;
    await sleep(baseDelayMs * (attempt + 1));
  }
  return last;
}