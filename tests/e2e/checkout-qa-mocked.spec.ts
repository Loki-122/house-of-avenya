import { test, expect } from '@playwright/test';

test.describe('Mocked checkout/payment QA', () => {
  test('expired-order endpoint rejects without secret', async ({ request }) => {
    const res = await request.get('/api/payments/razorpay/restore-expired');
    expect(res.status()).toBe(401);
  });

  test('checkout page loads', async ({ page }) => {
    await page.goto('/checkout');
    await expect(page.locator('body')).toBeVisible();
  });

  test('invalid signature scenario is mocked', async ({ page }) => {
    await page.route('**/api/payments/razorpay/verify', async (route) => {
      await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'Invalid signature' }) });
    });
    await page.goto('/checkout');
    const status = await page.evaluate(async () => {
      const r = await fetch('/api/payments/razorpay/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ razorpay_order_id: 'order_x', razorpay_payment_id: 'pay_x', razorpay_signature: 'bad' }) });
      return r.status;
    });
    expect(status).toBe(400);
  });

  test('amount mismatch scenario is mocked', async ({ page }) => {
    await page.route('**/api/payments/razorpay/verify', async (route) => {
      await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'Amount mismatch' }) });
    });
    await page.goto('/checkout');
    const status = await page.evaluate(async () => {
      const r = await fetch('/api/payments/razorpay/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ razorpay_order_id: 'order_x', razorpay_payment_id: 'pay_x', razorpay_signature: 'sig' }) });
      return r.status;
    });
    expect(status).toBe(400);
  });

  test('duplicate verification scenario is mocked', async ({ page }) => {
    await page.route('**/api/payments/razorpay/verify', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ already_verified: true }) });
    });
    await page.goto('/checkout');
    const status = await page.evaluate(async () => {
      const r = await fetch('/api/payments/razorpay/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ razorpay_order_id: 'order_x', razorpay_payment_id: 'pay_x', razorpay_signature: 'sig' }) });
      return r.status;
    });
    expect(status).toBe(200);
  });
});
