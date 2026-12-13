const { chromium } = require('@playwright/test');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);
  const buttons = await page.evaluate(() => Array.from(document.querySelectorAll('button')).map(b => ({label: b.getAttribute('aria-label'), text: b.textContent.trim().substring(0,30), visible: b.offsetWidth>0&&b.offsetHeight>0})));
  console.log(JSON.stringify(buttons, null, 2));
  await browser.close();
})();
