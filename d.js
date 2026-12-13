const { chromium } = require('@playwright/test');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);
  const before = await page.evaluate(() => {
    const btn = document.querySelector('button[aria-label=\"Open navigation menu\"]');
    return btn ? { exists: true, disabled: btn.disabled } : { exists: false };
  });
  console.log('BEFORE:', JSON.stringify(before));
  await page.locator('button[aria-label=\"Open navigation menu\"]').first().click();
  await page.waitForTimeout(1000);
  const after = await page.evaluate(() => {
    const btn = document.querySelector('button[aria-label=\"Close navigation menu\"]');
    const dialog = document.querySelector('#avenya-mobile-navigation');
    return { closeExists: !!btn, dialogExists: !!dialog, dialogVisible: dialog ? dialog.offsetWidth > 0 : false };
  });
  console.log('AFTER:', JSON.stringify(after));
  await browser.close();
})();
