/**
 * Middleware keeps full document visits behind fresh admin credentials.
 * Non-document requests continue to the server-side admin layout/action checks;
 * this middleware never treats cookie presence as authorization.
 */
import { NextResponse, type NextRequest } from 'next/server';
import {
  ADMIN_SESSION_COOKIE,
  clearAdminSessionCookie,
} from '@/lib/admin-cookie';
import {
  classifyAdminNavigation,
  requiresFreshAdminLogin,
} from '@/lib/admin-navigation';

const PRIVATE_NO_STORE = 'private, no-store, max-age=0, must-revalidate';

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  const classification = classifyAdminNavigation(
    request.headers,
    request.nextUrl,
  );
  const hasAdminCookie = Boolean(
    request.cookies.get(ADMIN_SESSION_COOKIE)?.value,
  );

  // Keep the login form reachable and drop any admin session on entry.
  if (pathname === '/admin/login') {
    const response = NextResponse.next();
    response.headers.set('Cache-Control', PRIVATE_NO_STORE);
    clearAdminSessionCookie(response);
    return response;
  }

  const requiresFreshLogin = requiresFreshAdminLogin(
    request.headers,
    hasAdminCookie,
    request.nextUrl,
  );

  if (process.env.NODE_ENV !== 'production') {
    const accept = request.headers.get('accept') ?? '';
    console.info(
      '[admin-auth] middleware_request_diagnostic',
      JSON.stringify({
        pathname,
        rscHeaderExists: request.headers.has('rsc'),
        rscQueryExists: request.nextUrl.searchParams.has('_rsc'),
        routerStateTreeExists: request.headers.has('next-router-state-tree'),
        routerPrefetchExists: request.headers.has('next-router-prefetch'),
        serverActionExists: request.headers.has('next-action'),
        secFetchDest: request.headers.get('sec-fetch-dest'),
        secFetchMode: request.headers.get('sec-fetch-mode'),
        acceptContainsHtml: accept.includes('text/html'),
        adminCookieExists: hasAdminCookie,
        documentRequest: classification.isDocumentRequest,
        navigationCondition: classification.condition,
        requiresFreshLogin,
      }),
    );
  }

  if (requiresFreshLogin) {
    if (process.env.NODE_ENV !== 'production') {
      const reason = classification.isDocumentRequest
        ? 'full_document_requires_fresh_login'
        : 'admin_cookie_missing';
      console.warn(`[admin-auth] middleware_redirect reason=${reason}`);
    }

    const url = request.nextUrl.clone();
    url.pathname = '/admin/login';
    url.search = '';
    const response = NextResponse.redirect(url);
    response.headers.set('Cache-Control', PRIVATE_NO_STORE);
    clearAdminSessionCookie(response);
    return response;
  }

  const response = NextResponse.next();
  response.headers.set('Cache-Control', PRIVATE_NO_STORE);
  return response;
}

export const config = {
  matcher: ['/admin/:path*'],
};
