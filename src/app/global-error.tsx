/**
 * Global error boundary for the House of Avenya application.
 *
 * Catches unhandled errors from Server Components, Server Actions,
 * and client-side renders that escape route-level error.tsx files.
 *
 * In production builds, React omits the real error message and only
 * provides a `digest` property. We capture the digest here so it can
 * be matched against server-side logs.
 */
'use client';
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  console.error('[global-error]', {
    message: error.message,
    digest: error.digest,
    stack: error.stack,
  });

  return (
    <html>
      <head>
        <title>Something went wrong — House of Avenya</title>
      </head>
      <body>
        <div style={{ padding: '2rem', fontFamily: 'system-ui, sans-serif' }}>
          <h1>Something went wrong</h1>
          <p>
            We encountered an unexpected error. Please try refreshing the page.
          </p>
          {process.env.NODE_ENV !== 'production' && (
            <details>
              <summary>Error details</summary>
              <pre>{error.message}</pre>
              {error.digest && <pre>Digest: {error.digest}</pre>}
            </details>
          )}
          <button
            onClick={() => reset()}
            style={{ marginTop: '1rem', padding: '0.5rem 1rem', cursor: 'pointer' }}
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
