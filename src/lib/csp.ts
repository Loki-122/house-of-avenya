/**
 * Content Security Policy for the House of Avenya Next.js application.
 *
 * The CSP is deliberately conservative: it allow-lists only the third-party
 * origins the application actually embeds, keeps 'unsafe-inline' for scripts
 * and styles because Next.js injects inline bootstrap without a nonce, and
 * omits 'unsafe-eval' in production (React never uses eval() in production;
 * only Turbopack HMR needs it in development).
 *
 * Directives are applied to every route via next.config.js `async headers()`.
 * No wildcard origins are used, and CSP is never disabled.
 */

export const RAZORPAY_CHECKOUT_SCRIPT = 'https://checkout.razorpay.com';
export const RAZORPAY_API = 'https://api.razorpay.com';
export const RAZORPAY_LUMBERJACK = 'https://lumberjack.razorpay.com';

/** Endpoint that receives CSP violation reports. Same-origin, no third-party target. */
export const CSP_REPORT_URI = '/api/csp-report';

const SUPABASE_URL = 'https://fyfbxtzjvjzmbzprubiy.supabase.co';

export function buildContentSecurityPolicy(isDev: boolean): string {
  const scriptSrc = isDev
    ? `script-src 'self' 'unsafe-inline' 'unsafe-eval' ${RAZORPAY_CHECKOUT_SCRIPT}`
    : `script-src 'self' 'unsafe-inline' ${RAZORPAY_CHECKOUT_SCRIPT}`;

  const csp = [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    `img-src 'self' data: blob: https://cdn.shopify.com https://houseofavenya.com ${SUPABASE_URL}`,
    "font-src 'self' https://fonts.gstatic.com",
    `connect-src 'self' ${SUPABASE_URL} ${RAZORPAY_API} ${RAZORPAY_LUMBERJACK}`,
    `frame-src ${RAZORPAY_CHECKOUT_SCRIPT} ${RAZORPAY_API}`,
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    `report-uri ${CSP_REPORT_URI}`,
  ].join('; ');

  return csp;
}
