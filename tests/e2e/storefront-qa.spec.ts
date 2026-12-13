import { test, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';

const viewports = [
  { name: 'desktop', width: 1920, height: 1080 },
  { name: 'laptop', width: 1440, height: 900 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'mobile', width: 390, height: 844 },
  { name: 'small-mobile', width: 360, height: 800 },
];

const pages = [
  { name: 'home', path: '/' },
  { name: 'collections', path: '/collections' },
  { name: 'women', path: '/women' },
  { name: 'new-arrivals', path: '/new-arrivals' },
  { name: 'cart', path: '/cart' },
  { name: 'wishlist', path: '/wishlist' },
  { name: 'about', path: '/about' },
  { name: 'contact', path: '/contact' },
  { name: 'privacy', path: '/privacy' },
  { name: 'terms', path: '/terms' },
  { name: 'shipping-returns', path: '/shipping-returns' },
];

const harmless = /favicon|third-party|extension|chrome-extension|ResizeObserver/i;

for (const vp of viewports) {
  for (const pg of pages) {
    test(`${pg.name} @ ${vp.name}`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(`PAGEERROR: ${e.message}`));
      page.on('console', (m) => {
        if (m.type() === 'error') {
          const t = m.text();
          if (!harmless.test(t)) errors.push(`CONSOLE: ${t}`);
        }
      });
      const resp = await page.goto(pg.path, { waitUntil: 'networkidle' });
      expect(resp?.ok(), `HTTP ${resp?.status()} for ${pg.path}`).toBeTruthy();
      await expect(page.locator('body')).toBeVisible();
      // scroll to trigger lazy images
      await page.evaluate(async () => {
        await new Promise<void>((resolve) => {
          let y = 0;
          const step = 400;
          const id = setInterval(() => {
            window.scrollBy(0, step);
            y += step;
            if (y >= document.body.scrollHeight) {
              clearInterval(id);
              window.scrollTo(0, 0);
              resolve();
            }
          }, 50);
        });
      });
      await page.waitForTimeout(1500);
      // broken images
      const broken = await page.evaluate(() =>
        Array.from(document.images)
          .filter((img) => img.complete && img.naturalWidth === 0)
          .map((img) => ({ src: img.src, alt: img.alt }))
      );
      if (broken.length) console.warn(`BROKEN_IMAGES ${pg.name} ${vp.name}: ${JSON.stringify(broken)}`);
      // horizontal overflow
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
      if (overflow) console.warn(`HORIZONTAL_OVERFLOW ${pg.name} ${vp.name}`);
      const dir = path.join('qa-screenshots', pg.name, vp.name);
      fs.mkdirSync(dir, { recursive: true });
      await page.screenshot({ path: path.join(dir, 'full.png'), fullPage: true });
      expect(broken, `broken images on ${pg.name}/${vp.name}`).toHaveLength(0);
      expect(overflow, `horizontal overflow on ${pg.name}/${vp.name}`).toBeFalsy();
      expect(errors, `errors on ${pg.name}/${vp.name}`).toHaveLength(0);
    });
  }
}
