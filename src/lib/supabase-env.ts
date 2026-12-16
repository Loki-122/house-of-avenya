const PRODUCTION_SUPABASE_HOST = 'fyfbxtzjvjzmbzprubiy.supabase.co';

export function supabaseHostOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

export function assertStagingUrlIsNotProduction(stagingUrl: string): void {
  if (supabaseHostOf(stagingUrl) === PRODUCTION_SUPABASE_HOST) {
    throw new Error(
      'Staging Supabase URL points at the production project (fyfbxtzjvjzmbzprubiy.supabase.co). Refusing to use it for staging.',
    );
  }
}

export function isStagingSupabaseConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(env.NEXT_PUBLIC_SUPABASE_STAGING_URL?.trim());
}

export function getSupabasePublicConfig(
  env: Record<string, string | undefined> = process.env,
): { url: string; anonKey: string; staging: boolean } {
  const stagingUrl = env.NEXT_PUBLIC_SUPABASE_STAGING_URL?.trim();
  if (stagingUrl) {
    assertStagingUrlIsNotProduction(stagingUrl);
    const stagingAnonKey = env.NEXT_PUBLIC_SUPABASE_STAGING_ANON_KEY?.trim();
    if (!stagingAnonKey) {
      throw new Error(
        'NEXT_PUBLIC_SUPABASE_STAGING_URL is set but NEXT_PUBLIC_SUPABASE_STAGING_ANON_KEY is missing. Refusing to fall back to the production anon key.',
      );
    }
    return { url: stagingUrl, anonKey: stagingAnonKey, staging: true };
  }

  const url = env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !anonKey) {
    throw new Error(
      'Missing Supabase environment variables. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local.',
    );
  }
  return { url, anonKey, staging: false };
}

export function getSupabaseServiceConfig(
  env: Record<string, string | undefined> = process.env,
): { url: string; serviceRoleKey: string; staging: boolean } {
  const stagingUrl = env.NEXT_PUBLIC_SUPABASE_STAGING_URL?.trim();
  if (stagingUrl) {
    assertStagingUrlIsNotProduction(stagingUrl);
    const stagingServiceRoleKey = env.SUPABASE_STAGING_SERVICE_ROLE_KEY?.trim();
    if (!stagingServiceRoleKey) {
      throw new Error(
        'Staging mode is active but SUPABASE_STAGING_SERVICE_ROLE_KEY is missing. Refusing to fall back to the production service-role key.',
      );
    }
    return { url: stagingUrl, serviceRoleKey: stagingServiceRoleKey, staging: true };
  }

  const url = env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceRoleKey) {
    throw new Error(
      'Missing Supabase service-role environment variables. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local.',
    );
  }
  return { url, serviceRoleKey, staging: false };
}
