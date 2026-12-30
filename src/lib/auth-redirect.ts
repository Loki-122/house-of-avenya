export function getAuthRedirect(path: string): string {
  if (!path.startsWith('/') || path.startsWith('//')) {
    throw new Error('Auth redirect path must be single-slash-relative');
  }

  if (typeof window !== 'undefined') {
    return `${window.location.origin}${path}`;
  }

  return `${process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'}${path}`;
}