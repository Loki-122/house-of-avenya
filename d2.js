const { chromium } = require('@playwright/test');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto('http://localhost:3000/admin/login', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);
  const before = await page.evaluate(() => {
    const input = document.querySelector('#admin-password');
    const btn = Array.from(document.querySelectorAll('button')).find(b => b.getAttribute('aria-label') === 'Show password');
    return { inputType: input ? input.getAttribute('type') : null, btnExists: !!btn, btnDisabled: btn ? btn.disabled : null };
  });
  console.log('BEFORE:', JSON.stringify(before));
  await page.getByRole('button', { name: 'Show password' }).click();
  await page.waitForTimeout(500);
  const after = await page.evaluate(() => {
    const input = document.querySelector('#admin-password');
    const btn = Array.from(document.querySelectorAll('button')).find(b => b.getAttribute('aria-label') === 'Hide password');
    return { inputType: input ? input.getAttribute('type') : null, btnExists: !!btn };
  });
  console.log('AFTER:', JSON.stringify(after));
  await browser.close();
})();
