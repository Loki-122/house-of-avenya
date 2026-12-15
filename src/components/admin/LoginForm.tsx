'use client';

/**
 * Admin sign-in form.
 *
 * The server verifies credentials and the admin role with Supabase Auth.
 * Returned tokens are installed only in the non-persistent admin client.
 */
import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { adminSupabase } from '@/lib/admin-supabase';
import { clearAdminAuthSessionCookie } from '@/lib/auth-session-client';
import { AdminIcon } from './AdminIcon';
import { PasswordInput } from '@/components/PasswordInput';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const INPUT_CLASSES =
  'w-full rounded-md border border-brand-espresso/15 bg-white px-4 py-3 text-sm text-brand-espresso placeholder:text-brand-espresso/35 transition-colors focus:border-brand-antiqueGold focus:outline-none focus:ring-2 focus:ring-brand-antiqueGold/25';

export default function LoginForm({
  accessDenied,
}: {
  accessDenied: boolean;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const response = await fetch('/api/auth/admin-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const responseBody: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        const message =
          isRecord(responseBody) && typeof responseBody.error === 'string'
            ? responseBody.error
            : 'Unable to sign in. Please try again.';
        setError(message);
        return;
      }

      const sessionBody =
        isRecord(responseBody) && isRecord(responseBody.session)
          ? responseBody.session
          : null;
      if (
        !sessionBody ||
        typeof sessionBody.accessToken !== 'string' ||
        typeof sessionBody.refreshToken !== 'string'
      ) {
        const clearResponse = await clearAdminAuthSessionCookie();
        if (!clearResponse.ok) {
          console.error('Unable to clear an incomplete admin session.');
        }
        setError('Unable to establish the admin session. Please try again.');
        return;
      }

      const { error: sessionError } = await adminSupabase.auth.setSession({
        access_token: sessionBody.accessToken,
        refresh_token: sessionBody.refreshToken,
      });
      if (sessionError) {
        await adminSupabase.auth.signOut({ scope: 'local' });
        const clearResponse = await clearAdminAuthSessionCookie();
        if (!clearResponse.ok) {
          console.error('Unable to clear the rejected admin session.');
        }
        setError('Unable to establish the admin session. Please try again.');
        return;
      }

      setPassword('');
      router.replace('/admin');
    } catch {
      setError('Something went wrong. Please try again in a moment.');
    } finally {
      setLoading(false);
    }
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
        {/* Brand */}
        <div className="text-center">
          <p className="font-sans text-[0.625rem] uppercase tracking-[0.5em] text-brand-antiqueGoldDark">
            House of Avenya
          </p>
          <p className="mt-3 font-display text-4xl font-light uppercase tracking-[0.04em] text-brand-espresso">
            Admin Sign In
          </p>
          <div className="mx-auto mt-5 h-px w-16 bg-brand-antiqueGold" />
          <p className="mt-4 text-sm text-brand-espresso/55">
            Restricted area. Enter your admin credentials to
            continue.
          </p>
        </div>

        {/* Access-denied notice from the server-side role check */}
        {accessDenied && (
          <div
            role="alert"
            className="mt-8 flex items-start gap-3 rounded-lg border border-brand-burgundy/25 bg-brand-burgundy/[0.06] px-4 py-3.5"
          >
            <AdminIcon
              name="alertTriangle"
              size={17}
              className="mt-0.5 shrink-0 text-brand-burgundy"
            />
            <div className="text-sm leading-relaxed text-brand-burgundy">
              <p className="font-medium">Admin access required</p>
              <p className="mt-1 text-brand-burgundy/80">
                This account does not have admin access.
              </p>
            </div>
          </div>
        )}

        {/* Form card */}
        <div className="mt-8 rounded-xl border border-brand-antiqueGold/25 bg-white shadow-[0_24px_60px_-30px_rgba(45,27,21,0.35)]">
          <form onSubmit={handleSubmit} className="px-6 py-8 sm:px-8">
            {error && (
              <div
                role="alert"
                className="mb-6 flex items-start gap-3 rounded-md border border-brand-burgundy/25 bg-brand-burgundy/[0.06] px-4 py-3"
              >
                <AdminIcon
                  name="xCircle"
                  size={16}
                  className="mt-0.5 shrink-0 text-brand-burgundy"
                />
                <p className="text-sm text-brand-burgundy">{error}</p>
              </div>
            )}

            <div className="space-y-5">
              <div>
                <label
                  htmlFor="admin-email"
                  className="mb-2 block text-[0.625rem] font-medium uppercase tracking-[0.25em] text-brand-espresso/60"
                >
                  Email
                </label>
                <input
                  id="admin-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="admin@houseofavenya.com"
                  className={INPUT_CLASSES}
                />
              </div>

              <PasswordInput
                id="admin-password"
                name="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="••••••••"
                label="Password"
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
                  <span>Signing in…</span>
                </>
              ) : (
                <>
                  <AdminIcon name="signIn" size={16} />
                  <span>Sign in</span>
                </>
              )}
            </button>
          </form>
        </div>

        <div className="mt-6 text-center">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm text-brand-espresso/55 transition-colors hover:text-brand-antiqueGoldDark"
          >
            <AdminIcon name="arrowLeft" size={15} />
            Back to storefront
          </Link>
        </div>
      </div>
    </div>
  );
}
