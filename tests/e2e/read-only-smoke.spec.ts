import { test, expect } from '@playwright/test';

const PAGES = [
  '/',
  '/collections',
  '/women',
  '/new-arrivals',
  '/about',
  '/contact',
  '/privacy',
  '/terms',
  '/shipping-returns',
  '/cart',
  '/wishlist',
  '/admin/login',
];

test.describe('Read-only smoke tests', () => {
  for (const path of PAGES) {
    test(`loads ${path} without Next.js error page`, async ({ page }) => {
      const consoleErrors: string[] = [];
      const networkFailures: string[] = [];
      const uncaught: string[] = [];

      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          consoleErrors.push(msg.text());
        }
      });
      page.on('pageerror', (err) => {
        uncaught.push(err.message);
      });
      page.on('requestfailed', (req) => {
        networkFailures.push(`${req.method()} ${req.url()} -> ${req.failure()?.errorText}`);
      });

      const response = await page.goto(path, { waitUntil: 'domcontentloaded' });
      expect(response, `No response for ${path}`).not.toBeNull();

      // Check for Next.js error indicators
      const bodyText = await page.locator('body').innerText();
      expect(bodyText, `Next.js error page detected on ${path}`).not.toMatch(/Application error/i);
      expect(bodyText, `Next.js error page detected on ${path}`).not.toMatch(/Internal Server Error/i);
      expect(bodyText, `Next.js error page detected on ${path}`).not.toMatch(/This page could not be found/i);
      // Don't fail on 404 text alone if it's a custom 404, but check for error boundaries
      expect(bodyText, `Error boundary detected on ${path}`).not.toMatch(/Something went wrong/i);

      // Report issues for this test (will be visible in output)
      if (consoleErrors.length > 0) {
        console.log(`CONSOLE ERRORS on ${path}:`, consoleErrors);
      }
      if (uncaught.length > 0) {
        console.log(`UNCAUGHT EXCEPTIONS on ${path}:`, uncaught);
      }
      if (networkFailures.length > 0) {
        console.log(`NETWORK FAILURES on ${path}:`, networkFailures);
      }
    });
  }

  test('unauthenticated navigation to /admin redirects to /admin/login', async ({ page }) => {
    const consoleErrors: string[] = [];
    const networkFailures: string[] = [];
    const uncaught: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      uncaught.push(err.message);
    });
    page.on('requestfailed', (req) => {
      networkFailures.push(`${req.method()} ${req.url()} -> ${req.failure()?.errorText}`);
    });

    await page.goto('/admin', { waitUntil: 'domcontentloaded' });
    await page.waitForURL(/\/admin\/login/, { timeout: 5000 });
    expect(page.url()).toMatch(/\/admin\/login/);

    if (consoleErrors.length > 0) {
      console.log('CONSOLE ERRORS on /admin redirect:', consoleErrors);
    }
    if (uncaught.length > 0) {
      console.log('UNCAUGHT EXCEPTIONS on /admin redirect:', uncaught);
    }
    if (networkFailures.length > 0) {
      console.log('NETWORK FAILURES on /admin redirect:', networkFailures);
    }
  });
});
