'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import {
  clearCustomerAuthSessionCookie,
  syncCustomerSessionCookie,
} from '@/lib/auth-session-client';

export default function CustomerSessionKeeper({
  userId,
}: {
  userId: string;
}) {
  const router = useRouter();

  useEffect(() => {
    let active = true;

    const syncCookie = async (
      session: {
        access_token: string;
        user: { id: string };
      } | null,
      refreshPage = false,
    ) => {
      if (!active || !session || session.user.id !== userId) return;
      try {
        const response = await syncCustomerSessionCookie(session.access_token);
        if (!response.ok) {
          console.error('Unable to refresh the customer session cookie.', response.status);
        } else if (refreshPage && active) {
          router.refresh();
        }
      } catch (error) {
        console.error('Unable to refresh the customer session cookie.', error);
      }
    };

    const { data: listener } = supabase.auth.onAuthStateChange(
      (event, session) => {
        if (event === 'TOKEN_REFRESHED') {
          void syncCookie(session, true);
        } else if (event === 'INITIAL_SESSION') {
          void syncCookie(session);
        } else if (event === 'SIGNED_OUT') {
          void clearCustomerAuthSessionCookie().catch(() => {
            console.error('Unable to clear customer session cookies.');
          });
        }
      },
    );

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [router, userId]);

  return null;
}
