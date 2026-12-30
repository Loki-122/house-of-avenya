'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { syncCustomerSessionCookie } from '@/lib/auth-session-client';
import {
  parseRecoveryLink,
  stripRecoveryCredentials,
  type RecoveryCredentials,
} from '@/lib/recovery-link';
import {
  clearRecoveryMarker,
  readRecoveryMarker,
  writeRecoveryMarker,
  type RecoveryMarker,
} from '@/lib/recovery-marker';
import {
  prepareRecoverySession,
  submitRecoveryPassword,
  type RecoveryAuthClient,
  type RecoverySessionLike,
} from '@/lib/password-recovery';
import { PasswordInput } from '@/components/PasswordInput';

const INPUT_CLASSES =
  'w-full rounded-md border border-brand-espresso/15 bg-white px-4 py-3 text-sm text-brand-espresso placeholder:text-brand-espresso/35 transition-colors focus:border-brand-antiqueGold focus:outline-none focus:ring-2 focus:ring-brand-antiqueGold/25';

type RecoveryState =
  | { status: 'loading' }
  | {
      status: 'ready';
      session: RecoverySessionLike;
      marker: RecoveryMarker;
    }
  | { status: 'error'; message: string };

const recoveryAuthClient: RecoveryAuthClient = {
  exchangeCodeForSession: async (code) => {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    return { session: data.session ?? null, error };
  },
  setSession: async (session) => {
    const { data, error } = await supabase.auth.setSession(session);
    return { session: data.session ?? null, error };
  },
  getSession: async () => {
    const { data } = await supabase.auth.getSession();
    return { session: data.session ?? null };
  },
  updateUser: async (user) => {
    const { error } = await supabase.auth.updateUser(user);
    return { error };
  },
};

export default function ResetPasswordForm() {
  const [state, setState] = useState<RecoveryState>({ status: 'loading' });
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const router = useRouter();

  useEffect(() => {
    let active = true;

    async function initialize() {
      const parsed = parseRecoveryLink({
        search: window.location.search,
        hash: window.location.hash,
      });

      if (parsed.status === 'invalid') {
        if (active) setState({ status: 'error', message: parsed.message });
        return;
      }

      const marker = readRecoveryMarker();
      const { data: { session: existingSession } } =
        await supabase.auth.getSession();

      if (!active) return;

      const result = await prepareRecoverySession({
        credentials: parsed.status === 'credentials' ? parsed.credentials : null,
        marker,
        existingSession,
        establish: async (credentials: RecoveryCredentials) => {
          if (credentials.kind === 'pkce') {
            const { data, error } =
              await supabase.auth.exchangeCodeForSession(credentials.code);
            return { session: data.session ?? null, error };
          }

          const { data, error } = await supabase.auth.setSession({
            access_token: credentials.accessToken,
            refresh_token: credentials.refreshToken,
          });
          return { session: data.session ?? null, error };
        },
        syncCookie: async (session) => {
          const response = await syncCustomerSessionCookie(
            session.access_token,
          );
          return response.ok;
        },
      });

      if (!active) return;

      if (result.status === 'ready') {
        if (parsed.status === 'credentials') {
          const userId = result.session.user.id;
          await writeRecoveryMarker(
            parsed.credentials,
            userId,
            result.session.access_token,
          );
        }
        stripRecoveryCredentials(new URL(window.location.href));
        setState({
          status: 'ready',
          session: result.session,
          marker: result.marker,
        });
        return;
      }

      setState({ status: 'error', message: result.message });
    }

    void initialize();

    return () => {
      active = false;
    };
  }, []);

  function validate(): boolean {
    if (!password) {
      setError('Please enter a new password.');
      return false;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return false;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return false;
    }
    return true;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (state.status !== 'ready') return;

    if (!validate()) {
      setLoading(false);
      return;
    }

    setLoading(true);

    try {
      const result = await submitRecoveryPassword({
        marker: state.marker,
        auth: recoveryAuthClient,
        password,
        confirmPassword,
        clearMarker: clearRecoveryMarker,
      });

      if (result.status === 'success') {
        setSuccess(true);
        setTimeout(() => {
          router.push('/account');
          router.refresh();
        }, 2000);
        return;
      }

      setError(result.message);
    } catch {
      setError('Something went wrong. Please try again in a moment.');
    } finally {
      setLoading(false);
    }
  }

  if (success) {
    return (
      <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-brand-cream px-4 py-12">
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-jaali-pattern opacity-70"
        />
        <div
          aria-hidden="true"
          className="absolute -top-24 right-0 h-72 w-72 rounded-full bg-brand-antiqueGold/10 blur-3xl"
        />

        <div className="relative w-full max-w-md text-center">
          <p className="font-sans text-[0.625rem] uppercase tracking-[0.5em] text-brand-antiqueGoldDark">
            House of Avenya
          </p>
          <p className="mt-3 font-display text-4xl font-light uppercase tracking-[0.04em] text-brand-espresso">
            Password updated
          </p>
          <div className="mx-auto mt-5 h-px w-16 bg-brand-antiqueGold" />
          <p className="mt-8 text-sm leading-relaxed text-brand-espresso/70">
            Your password has been reset successfully. Redirecting you to your
            account…
          </p>
        </div>
      </div>
    );
  }

  if (state.status === 'loading') {
    return (
      <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-brand-cream px-4 py-12">
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-jaali-pattern opacity-70"
        />
        <div
          aria-hidden="true"
          className="absolute -top-24 right-0 h-72 w-72 rounded-full bg-brand-antiqueGold/10 blur-3xl"
        />
        <div className="relative w-full max-w-md text-center">
          <p className="font-sans text-[0.625rem] uppercase tracking-[0.5em] text-brand-antiqueGoldDark">
            House of Avenya
          </p>
          <p className="mt-3 font-display text-4xl font-light uppercase tracking-[0.04em] text-brand-espresso">
            Reset password
          </p>
          <div className="mx-auto mt-5 h-px w-16 bg-brand-antiqueGold" />
          <div
            role="status"
            aria-live="polite"
            className="mt-8 flex items-center justify-center gap-3 text-sm text-brand-espresso/60"
          >
            <svg
              aria-hidden="true"
              className="h-4 w-4 animate-spin"
              viewBox="0 0 24 24"
              fill="none"
            >
              <circle
                className="opacity-25"
                cx="12"
                cy="12"
                r="10"
                stroke="currentColor"
                strokeWidth="4"
              />
              <path
                className="opacity-90"
                fill="currentColor"
                d="M4 12a8 8 0 0 1 8-8v4a4 4 0 0 0-4 4H4z"
              />
            </svg>
            <span>Verifying your reset link…</span>
          </div>
        </div>
      </div>
    );
  }

  if (state.status === 'error') {
    return (
      <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-brand-cream px-4 py-12">
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-jaali-pattern opacity-70"
        />
        <div
          aria-hidden="true"
          className="absolute -top-24 right-0 h-72 w-72 rounded-full bg-brand-antiqueGold/10 blur-3xl"
        />

        <div className="relative w-full max-w-md">
          <div className="text-center">
            <p className="font-sans text-[0.625rem] uppercase tracking-[0.5em] text-brand-antiqueGoldDark">
              House of Avenya
            </p>
            <p className="mt-3 font-display text-4xl font-light uppercase tracking-[0.04em] text-brand-espresso">
              Reset password
            </p>
            <div className="mx-auto mt-5 h-px w-16 bg-brand-antiqueGold" />
          </div>

          <div className="mt-8 rounded-xl border border-brand-antiqueGold/25 bg-white p-8 text-left shadow-[0_24px_60px_-30px_rgba(45,27,21,0.35)]">
            <div
              role="alert"
              className="flex items-start gap-3 rounded-md border border-brand-burgundy/25 bg-brand-burgundy/[0.06] px-4 py-3"
            >
              <svg
                aria-hidden="true"
                className="mt-0.5 h-4 w-4 shrink-0 text-brand-burgundy"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
              <p className="text-sm text-brand-burgundy">{state.message}</p>
            </div>

            <div className="mt-6 flex flex-col gap-3">
              <Link
                href="/forgot-password"
                className="flex w-full items-center justify-center rounded-md bg-brand-espresso px-4 py-3 text-sm font-medium uppercase tracking-[0.2em] text-brand-ivory transition-colors duration-300 hover:bg-brand-espressoLight"
              >
                Request a new reset link
              </Link>
              <Link
                href="/login"
                className="flex w-full items-center justify-center rounded-md border border-brand-antiqueGold/30 px-4 py-3 text-sm font-medium uppercase tracking-[0.2em] text-brand-espresso transition-colors duration-300 hover:bg-brand-antiqueGold/10"
              >
                Back to sign in
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-brand-cream px-4 py-12">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-jaali-pattern opacity-70"
      />
      <div
        aria-hidden="true"
        className="absolute -top-24 right-0 h-72 w-72 rounded-full bg-brand-antiqueGold/10 blur-3xl"
      />

      <div className="relative w-full max-w-md">
        <div className="text-center">
          <p className="font-sans text-[0.625rem] uppercase tracking-[0.5em] text-brand-antiqueGoldDark">
            House of Avenya
          </p>
          <p className="mt-3 font-display text-4xl font-light uppercase tracking-[0.04em] text-brand-espresso">
            New password
          </p>
          <div className="mx-auto mt-5 h-px w-16 bg-brand-antiqueGold" />
          <p className="mt-4 text-sm text-brand-espresso/55">
            Choose a strong new password for your account.
          </p>
        </div>

        <div className="mt-8 rounded-xl border border-brand-antiqueGold/25 bg-white shadow-[0_24px_60px_-30px_rgba(45,27,21,0.35)]">
          <form onSubmit={handleSubmit} className="px-6 py-8 sm:px-8">
            {error && (
              <div
                role="alert"
                className="mb-6 flex items-start gap-3 rounded-md border border-brand-burgundy/25 bg-brand-burgundy/[0.06] px-4 py-3"
              >
                <svg
                  aria-hidden="true"
                  className="mt-0.5 h-4 w-4 shrink-0 text-brand-burgundy"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="12" />
                  <line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
                <p className="text-sm text-brand-burgundy">{error}</p>
              </div>
            )}

            <div className="space-y-5">
              <PasswordInput
                id="new-password"
                name="password"
                autoComplete="new-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="At least 6 characters"
                label="New password"
                className={INPUT_CLASSES}
              />

              <PasswordInput
                id="confirm-password"
                name="confirmPassword"
                autoComplete="new-password"
                required
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                placeholder="Repeat your password"
                label="Confirm password"
                className={INPUT_CLASSES}
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="mt-8 flex w-full items-center justify-center gap-2.5 rounded-md bg-brand-espresso px-4 py-3.5 text-sm font-medium uppercase tracking-[0.2em] text-brand-ivory transition-colors duration-300 hover:bg-brand-espressoLight disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? (
                <>
                  <svg
                    aria-hidden="true"
                    className="h-4 w-4 animate-spin"
                    viewBox="0 0 24 24"
                    fill="none"
                  >
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                    />
                    <path
                      className="opacity-90"
                      fill="currentColor"
                      d="M4 12a8 8 0 0 1 8-8v4a4 4 0 0 0-4 4H4z"
                    />
                  </svg>
                  <span>Updating…</span>
                </>
              ) : (
                <span>Update password</span>
              )}
            </button>
          </form>
        </div>

        <p className="mt-6 text-center text-sm text-brand-espresso/55">
          <Link
            href="/forgot-password"
            className="font-medium text-brand-antiqueGoldDark underline underline-offset-4 transition-colors hover:text-brand-terracotta"
          >
            Request a new reset link
          </Link>
        </p>
        <div className="mt-6 text-center">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm text-brand-espresso/55 transition-colors hover:text-brand-antiqueGoldDark"
          >
            <svg
              aria-hidden="true"
              className="h-4 w-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <line x1="19" y1="12" x2="5" y2="12" />
              <polyline points="12 19 5 12 12 5" />
            </svg>
            Back to storefront
          </Link>
        </div>
      </div>
    </div>
  );
}