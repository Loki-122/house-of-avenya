const { chromium } = require('@playwright/test');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto('http://localhost:3000/admin/login', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  const info = await page.evaluate(() => {
    const input = document.querySelector('#admin-password');
    const buttons = Array.from(document.querySelectorAll('button'));
    return {
      inputType: input ? input.getAttribute('type') : null,
      buttons: buttons.map(b => ({label: b.getAttribute('aria-label'), text: b.textContent.trim().substring(0,20), visible: b.offsetWidth>0&&b.offsetHeight>0}))
    };
  });
  console.log(JSON.stringify(info, null, 2));
  await browser.close();
})();
