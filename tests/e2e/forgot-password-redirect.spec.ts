import { test, expect } from '@playwright/test';

test('forgot password redirect uses browser origin', async ({ page }) => {
  let capturedUrl: string | null = null;
  await page.route('**/auth/v1/recover**', async (route) => {
    capturedUrl = route.request().url();
    await route.abort();
  });

  await page.goto('/forgot-password');
  await page.fill('#reset-email', 'test@example.com');
  await page.click('button[type="submit"]');

  await expect.poll(() => capturedUrl).not.toBeNull();
  const url = new URL(capturedUrl!);
  const redirectTo = url.searchParams.get('redirect_to');
  expect(redirectTo).toBe('http://localhost:3000/reset-password');
  // query params cannot override origin
  expect(new URL(redirectTo!).origin).toBe('http://localhost:3000');
});