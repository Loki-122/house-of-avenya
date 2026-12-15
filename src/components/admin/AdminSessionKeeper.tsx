'use client';

/**
 * Keeps the server-side admin session cookie in sync with
 * the Supabase Auth session held by the browser client.
 * Refreshes preserve the server-issued absolute expiry.
 */
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { adminSupabase } from '@/lib/admin-supabase';
import {
  clearAdminAuthSessionCookie,
  syncAdminSessionCookie,
} from '@/lib/auth-session-client';

export default function AdminSessionKeeper({
  userId,
  expiresAt,
}: {
  userId: string;
  expiresAt: number;
}) {
  const router = useRouter();

  useEffect(() => {
    let active = true;

    const expireSession = async () => {
      try {
        const response = await clearAdminAuthSessionCookie();
        if (!response.ok) {
          console.error('Unable to clear the expired admin session cookie.', response.status);
        }
      } catch {
        console.error('Unable to clear the expired admin session cookie.');
      }

      try {
        const { error } = await adminSupabase.auth.signOut({ scope: 'local' });
        if (error) {
          console.error('Unable to clear the expired admin auth session.');
        }
      } catch {
        console.error('Unable to clear the expired admin auth session.');
      }

      if (active) {
        router.replace('/admin/login');
        router.refresh();
      }
    };

    const syncCookie = async (
      session: {
        access_token: string;
        user: { id: string };
      } | null,
      redirectOnExpiry = false,
    ) => {
      if (!active) return;
      if (!session || session.user.id !== userId) return;

      try {
        const response = await syncAdminSessionCookie(
          session.access_token,
        );
        if (response.ok) {
          if (redirectOnExpiry) router.refresh();
          return;
        }
        if (redirectOnExpiry && (response.status === 401 || response.status === 403)) {
          await expireSession();
        } else if (!response.ok) {
          console.error('Unable to refresh the admin session cookie.', response.status);
        }
      } catch {
        console.error('Unable to refresh the admin session cookie.');
      }
    };

    const handlePageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      void (async () => {
        try {
          await clearAdminAuthSessionCookie();
          await adminSupabase.auth.signOut({ scope: 'local' });
        } finally {
          window.location.replace('/admin/login');
        }
      })().catch(() => {
        window.location.replace('/admin/login');
      });
    };

    window.addEventListener('pageshow', handlePageShow);

    const { data: listener } = adminSupabase.auth.onAuthStateChange(
      (event, session) => {
        if (event === 'TOKEN_REFRESHED') {
          void syncCookie(session, true);
        } else if (event === 'INITIAL_SESSION') {
          void syncCookie(session);
        } else if (event === 'SIGNED_OUT') {
          void clearAdminAuthSessionCookie().catch(() => {
            console.error('Unable to clear admin session cookies.');
          });
        }
      },
    );

    const expiryTimer = window.setTimeout(() => {
      void expireSession();
    }, Math.max(0, expiresAt * 1000 - Date.now()));

    return () => {
      active = false;
      window.clearTimeout(expiryTimer);
      window.removeEventListener('pageshow', handlePageShow);
      listener.subscription.unsubscribe();
    };
  }, [expiresAt, router, userId]);

  return null;
}
