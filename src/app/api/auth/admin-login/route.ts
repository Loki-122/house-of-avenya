import { createClient } from '@supabase/supabase-js';
import { NextResponse, type NextRequest } from 'next/server';
import {
  ADMIN_SESSION_MAX_AGE_SECONDS,
  createAdminSessionCookieValue,
  getRecentPasswordAuthenticationTime,
} from '@/lib/admin-session-cookie';
import { isSameOriginRequest } from '@/lib/request-origin';
import {
  getAccessTokenExpiry,
  clearAdminSessionCookie,
  setAdminSessionCookie,
} from '@/lib/session-cookies';
import { verifySupabaseAccessToken } from '@/lib/supabase-session';
import { getSupabasePublicConfig } from '@/lib/supabase-env';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function errorResponse(message: string, status: number): NextResponse {
  const response = NextResponse.json({ error: message }, { status });
  response.headers.set('Cache-Control', 'no-store');
  clearAdminSessionCookie(response);
  return response;
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse('Invalid request body', 400);
  }

  if (
    !isRecord(body) ||
    typeof body.email !== 'string' ||
    !body.email.trim() ||
    body.email.length > 320 ||
    typeof body.password !== 'string' ||
    !body.password ||
    body.password.length > 1024
  ) {
    return errorResponse('Email and password are required', 400);
  }

  let supabaseUrl: string;
  let supabaseAnonKey: string;
  try {
    ({ url: supabaseUrl, anonKey: supabaseAnonKey } = getSupabasePublicConfig());
  } catch {
    return errorResponse('Admin sign-in is temporarily unavailable', 503);
  }

  try {
    const authClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
    const { data, error } = await authClient.auth.signInWithPassword({
      email: body.email.trim(),
      password: body.password,
    });

    if (error || !data.session) {
      if (error?.status === 429) {
        return errorResponse(
          'Too many sign-in attempts. Please wait and try again.',
          429,
        );
      }
      return errorResponse('Invalid email or password', 401);
    }

    const verified = await verifySupabaseAccessToken(data.session.access_token);
    if (!verified) {
      return errorResponse('Invalid session', 401);
    }
    if (verified.profile.role !== 'admin') {
      return errorResponse('Admin access required', 403);
    }

    const passwordAuthTime = getRecentPasswordAuthenticationTime(
      data.session.access_token,
    );
    const tokenExpiresAt = getAccessTokenExpiry(data.session.access_token);
    const now = Math.floor(Date.now() / 1000);
    if (
      passwordAuthTime === null ||
      tokenExpiresAt === null ||
      tokenExpiresAt <= now
    ) {
      return errorResponse('Admin sign-in could not be verified', 401);
    }

    const expiresAt = passwordAuthTime + ADMIN_SESSION_MAX_AGE_SECONDS;
    const maxAge = Math.min(
      ADMIN_SESSION_MAX_AGE_SECONDS,
      expiresAt - now,
    );
    if (maxAge <= 0) {
      return errorResponse('Admin sign-in could not be verified', 401);
    }

    const response = NextResponse.json({
      ok: true,
      session: {
        accessToken: data.session.access_token,
        refreshToken: data.session.refresh_token,
      },
    });
    response.headers.set('Cache-Control', 'no-store');
    setAdminSessionCookie(
      response,
      createAdminSessionCookieValue(
        data.session.access_token,
        data.session.refresh_token,
        verified.user.id,
        passwordAuthTime,
      ),
      maxAge,
    );
    return response;
  } catch {
    return errorResponse('Admin sign-in is temporarily unavailable', 503);
  }
}
