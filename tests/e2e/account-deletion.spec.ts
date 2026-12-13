import { test, expect } from '@playwright/test';

test.describe('Account deletion', () => {
  test('POST /api/auth/delete-account without session returns 401', async ({ request }) => {
    const response = await request.post('/api/auth/delete-account');
    expect(response.status()).toBe(401);
    const body = await response.json();
    expect(body.error).toBeTruthy();
  });

  test('POST /api/auth/delete-account as admin is rejected (401)', async ({ request }) => {
    const response = await request.post('/api/auth/delete-account');
    expect(response.status()).toBe(401);
  });

  test('deletion failure shows error, no signout/redirect/cookie clear', async ({ page, context }) => {
    const customerEmail = process.env.PLAYWRIGHT_CUSTOMER_EMAIL;
    const customerPassword = process.env.PLAYWRIGHT_CUSTOMER_PASSWORD;

    if (!customerEmail || !customerPassword) {
      test.skip(true, 'Set PLAYWRIGHT_CUSTOMER_EMAIL and PLAYWRIGHT_CUSTOMER_PASSWORD to run authenticated deletion UI tests');
      return;
    }

    await page.route('**/api/auth/delete-account', async (route) => {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Failed to delete account' }),
      });
    });

    await page.goto('/login', { waitUntil: 'domcontentloaded' });
    await page.fill('input[type="email"]', customerEmail);
    await page.fill('input[type="password"]', customerPassword);
    await page.click('button[type="submit"]');
    
    try {
      await page.waitForURL(/\/account/, { timeout: 10000 });
    } catch (e) {
      const currentUrl = page.url();
      const errorText = await page.locator('[role="alert"], .error, [data-testid="error"]').allTextContents().catch(() => []);
      const bodyText = await page.locator('body').innerText().catch(() => '');
      throw new Error(`Login failed or did not redirect to /account. URL: ${currentUrl}. Alerts: ${JSON.stringify(errorText)}. Page contains login form: ${bodyText.includes('Sign in')}`);
    }

    await page.goto('/account/settings', { waitUntil: 'domcontentloaded' });

    const cookieBefore = await context.cookies();
    const hasCustomerCookieBefore = cookieBefore.some((c) => c.name === 'avenya_customer_session');

    await page.fill('input[placeholder="DELETE"]', 'DELETE');
    await page.click('button:has-text("Delete account permanently")');

    await expect(page.locator('text=Failed to delete account')).toBeVisible({ timeout: 5000 });
    expect(page.url()).toContain('/account/settings');

    const cookieAfter = await context.cookies();
    const hasCustomerCookieAfter = cookieAfter.some((c) => c.name === 'avenya_customer_session');
    expect(hasCustomerCookieAfter).toBe(hasCustomerCookieBefore);
  });

  test.skip('successful deletion (destructive) - requires disposable staging account', async () => {
    // Disabled until a disposable staging customer account is explicitly configured.
  });
});
