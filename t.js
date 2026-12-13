const { chromium } = require('@playwright/test');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto('http://localhost:3000/admin/login', { waitUntil: 'networkidle' });
  await page.waitForTimeout(3000);
  const before = await page.evaluate(() => document.querySelector('#admin-password').getAttribute('type'));
  console.log('BEFORE:', before);
  await page.getByRole('button', { name: 'Show password' }).click({ force: true });
  await page.waitForTimeout(1000);
  const after = await page.evaluate(() => document.querySelector('#admin-password').getAttribute('type'));
  console.log('AFTER:', after);
  await browser.close();
})();
