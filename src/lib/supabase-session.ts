import { getSupabasePublicConfig } from './supabase-env';

export type VerifiedSupabaseSession = {
  user: {
    id: string;
    email: string | null;
  };
  profile: {
    id: string;
    email: string;
    full_name: string | null;
    phone: string | null;
    role: string;
  };
};

export type SupabaseSessionVerification =
  | { session: VerifiedSupabaseSession; reason: null }
  | {
      session: null;
      reason:
        | 'supabase_configuration_missing'
        | 'access_token_rejected'
        | 'supabase_profile_unavailable'
        | 'supabase_profile_missing'
        | 'supabase_profile_identity_mismatch'
        | 'supabase_request_failed';
    };

const supabaseConfig = (() => {
  try {
    return getSupabasePublicConfig();
  } catch {
    return null;
  }
})();
const supabaseUrl = supabaseConfig?.url;
const supabaseAnonKey = supabaseConfig?.anonKey;

function authHeaders(accessToken: string): HeadersInit {
  return {
    apikey: supabaseAnonKey!,
    Authorization: `Bearer ${accessToken}`,
  };
}

export async function verifySupabaseAccessToken(
  accessToken: string,
): Promise<VerifiedSupabaseSession | null> {
  return (await verifySupabaseAccessTokenDetailed(accessToken)).session;
}

export async function verifySupabaseAccessTokenDetailed(
  accessToken: string,
): Promise<SupabaseSessionVerification> {
  if (!supabaseUrl || !supabaseAnonKey) {
    return { session: null, reason: 'supabase_configuration_missing' };
  }

  try {
    const userResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: authHeaders(accessToken),
      cache: 'no-store',
    });
    if (!userResponse.ok) {
      return { session: null, reason: 'access_token_rejected' };
    }

    const user = (await userResponse.json()) as VerifiedSupabaseSession['user'];
    if (!user.id) {
      return { session: null, reason: 'access_token_rejected' };
    }

    const profileResponse = await fetch(
      `${supabaseUrl}/rest/v1/profiles?select=id,email,full_name,phone,role&id=eq.${encodeURIComponent(user.id)}`,
      { headers: authHeaders(accessToken), cache: 'no-store' },
    );
    if (!profileResponse.ok) {
      return { session: null, reason: 'supabase_profile_unavailable' };
    }

    const profiles: unknown = await profileResponse.json();
    if (!Array.isArray(profiles)) {
      return { session: null, reason: 'supabase_profile_unavailable' };
    }
    const profile = profiles[0];
    if (!profile || typeof profile !== 'object') {
      return { session: null, reason: 'supabase_profile_missing' };
    }
    if (
      !('id' in profile) ||
      typeof profile.id !== 'string' ||
      profile.id !== user.id
    ) {
      return {
        session: null,
        reason: 'supabase_profile_identity_mismatch',
      };
    }
    if (
      !('role' in profile) ||
      typeof profile.role !== 'string' ||
      !('email' in profile) ||
      typeof profile.email !== 'string' ||
      !('full_name' in profile) ||
      !(typeof profile.full_name === 'string' || profile.full_name === null) ||
      !('phone' in profile) ||
      !(typeof profile.phone === 'string' || profile.phone === null)
    ) {
      return { session: null, reason: 'supabase_profile_missing' };
    }

    return {
      session: {
        user: { id: user.id, email: user.email ?? null },
        profile: {
          id: profile.id,
          email: profile.email,
          full_name: profile.full_name,
          phone: profile.phone,
          role: profile.role,
        },
      },
      reason: null,
    };
  } catch {
    return { session: null, reason: 'supabase_request_failed' };
  }
}
