/**
 * Route-level error boundary for the admin products page.
 *
 * Catches errors during Server Component render or Server Action
 * execution in the products route. Captures the error digest so it
 * can be matched against server-side logs.
 */
'use client';
export default function ProductsError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  console.error('[products-error]', {
    message: error.message,
    digest: error.digest,
    stack: error.stack,
  });

  return (
    <div
      style={{
        padding: '2rem',
        fontFamily: 'system-ui, sans-serif',
        display: 'flex',
        flexDirection: 'column',
        gap: '1rem',
        maxWidth: '600px',
        margin: '0 auto',
      }}
    >
      <h1>Something went wrong</h1>
      <p>
        We encountered an error while loading the product catalogue.
        Please try refreshing the page.
      </p>
      {process.env.NODE_ENV !== 'production' && (
        <details style={{ textAlign: 'left' }}>
          <summary>Error details</summary>
          <pre style={{ fontSize: '0.875rem' }}>{error.message}</pre>
          {error.digest && (
            <pre style={{ fontSize: '0.875rem' }}>Digest: {error.digest}</pre>
          )}
        </details>
      )}
      <button
        onClick={() => reset()}
        style={{
          padding: '0.5rem 1rem',
          cursor: 'pointer',
          background: '#2d2d2d',
          color: '#fff',
          border: 'none',
          borderRadius: '0.375rem',
        }}
      >
        Try again
      </button>
    </div>
  );
}
