import { test as base, expect, type Page } from '@playwright/test';

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD;

const MOBILE_VIEWPORT = { width: 390, height: 844 };
const OVERLAY_VIEWPORT = { width: 480, height: 844 };

type SidebarFixtures = {
  consoleErrors: string[];
};

const test = base.extend<SidebarFixtures>({
  consoleErrors: async ({ page }, provide) => {
    const errors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    page.on('pageerror', (error) => errors.push(error.message));

    await provide(errors);

    expect(
      errors,
      `Unexpected console/page errors:\n${errors.join('\n')}`,
    ).toEqual([]);
  },
});

async function loginAdmin(page: Page) {
  await page.goto('/admin/login', { waitUntil: 'domcontentloaded' });

  // Log in through the API so the sidebar tests do not depend on the
  // login form's hydration timing. The Origin header is required by
  // the same-origin check on the login route.
  const response = await page.request.post('/api/auth/admin-login', {
    headers: { origin: new URL(page.url()).origin },
    data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  expect(response.ok(), await response.text()).toBe(true);

  await page.goto('/admin/inventory', { waitUntil: 'networkidle' });
}

function drawer(page: Page) {
  return page.locator('#admin-mobile-nav');
}

function drawerShell(page: Page) {
  return page.locator('div.fixed.inset-0.z-50').first();
}

async function expectDrawerOpen(page: Page) {
  await expect(drawer(page)).toHaveAttribute('class', /translate-x-0/);
  await expect(drawerShell(page)).toHaveAttribute('aria-hidden', 'false');
  await expect(drawerShell(page)).not.toHaveAttribute('inert');
  await expect(page.getByRole('dialog', { name: 'Admin navigation' })).toBeVisible();
}

async function expectDrawerClosed(page: Page) {
  await expect(drawer(page)).toHaveAttribute('class', /-translate-x-full/);
  await expect(drawerShell(page)).toHaveAttribute('aria-hidden', 'true');
  expect(await drawerShell(page).evaluate((el) => el.hasAttribute('inert'))).toBe(true);
  await expect(page.getByRole('dialog', { name: 'Admin navigation' })).toHaveCount(0);
}

async function openDrawer(page: Page) {
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await expectDrawerOpen(page);
  await expect(page.getByRole('button', { name: 'Close navigation' })).toBeFocused();
}

test.beforeEach(async ({ page }) => {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
    test.skip(true, 'Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run authenticated admin tests');
    return;
  }

  await page.setViewportSize(MOBILE_VIEWPORT);
  await loginAdmin(page);
});

test('opens and stays open after the transition (regression)', async ({
  page,
}) => {
  const toggle = page.getByRole('button', { name: 'Open navigation' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toHaveAttribute('aria-controls', 'admin-mobile-nav');

  await toggle.click();
  await expectDrawerOpen(page);
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');

  // Regression: the drawer used to close immediately because the
  // route-change effect re-ran on every parent render.
  await page.waitForTimeout(800);
  await expectDrawerOpen(page);
});

test('closes via the close button and returns focus to the toggle', async ({
  page,
}) => {
  await openDrawer(page);

  await page.getByRole('button', { name: 'Close navigation' }).click();
  await expectDrawerClosed(page);
  await expect(page.getByRole('button', { name: 'Open navigation' })).toBeFocused();
});

test('closes with Escape and traps keyboard focus inside the drawer', async ({
  page,
}) => {
  await openDrawer(page);

  const focusable = page.locator(
    '#admin-mobile-nav a[href], #admin-mobile-nav button:not([disabled])',
  );
  const count = await focusable.count();

  for (let index = 0; index < count + 2; index += 1) {
    await page.keyboard.press('Tab');
    expect(
      await page.locator('#admin-mobile-nav').evaluate((el) =>
        el.contains(document.activeElement),
      ),
    ).toBe(true);
  }

  await page.keyboard.press('Escape');
  await expectDrawerClosed(page);
  await expect(page.getByRole('button', { name: 'Open navigation' })).toBeFocused();
});

test('closes when clicking the backdrop', async ({ page }) => {
  await page.setViewportSize(OVERLAY_VIEWPORT);
  await openDrawer(page);

  await page
    .locator('div.fixed.inset-0.z-50:not(.pointer-events-none)')
    .first()
    .click({ position: { x: 460, y: 400 } });

  await expectDrawerClosed(page);
  await expect(page.getByRole('button', { name: 'Open navigation' })).toBeFocused();
});

test('closes the drawer after selecting a navigation route', async ({ page }) => {
  await openDrawer(page);
  await page.getByRole('link', { name: 'Orders', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/orders/);
  await expectDrawerClosed(page);

  await openDrawer(page);
  await page.getByRole('link', { name: 'Inventory', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/inventory/);
  await expectDrawerClosed(page);
});

test('opens and closes repeatedly without a refresh', async ({ page }) => {
  for (let index = 0; index < 5; index += 1) {
    await openDrawer(page);
    await page.keyboard.press('Escape');
    await expectDrawerClosed(page);
    await expect(page.getByRole('button', { name: 'Open navigation' })).toBeFocused();
  }
});

test('desktop layout shows the persistent sidebar and navigates', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.reload({ waitUntil: 'networkidle' });

  await expect(page.getByRole('button', { name: 'Open navigation' })).toBeHidden();
  await expect(page.locator('#admin-desktop-nav')).toBeVisible();

  await page.getByRole('link', { name: 'Orders', exact: true }).first().click();
  await expect(page).toHaveURL(/\/admin\/orders/);
});

test('closes the drawer when resizing to desktop and restores focus to desktop navigation', async ({
  page,
}) => {
  await openDrawer(page);
  await expect(page.getByRole('button', { name: 'Close navigation' })).toBeFocused();

  await page.setViewportSize({ width: 1280, height: 900 });

  await expectDrawerClosed(page);
  await expect(page.locator('#admin-desktop-nav')).toBeVisible();

  // Focus must move into the persistent desktop sidebar instead of
  // the hidden mobile hamburger trigger.
  await expect
    .poll(() =>
      page
        .locator('#admin-desktop-nav')
        .evaluate((el) => el.contains(document.activeElement)),
    )
    .toBe(true);

  const focusedLink = await page.evaluate(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLAnchorElement)) return null;
    return {
      text: active.textContent?.trim() ?? '',
      href: active.getAttribute('href'),
      current: active.getAttribute('aria-current'),
      insideDesktopNav: active.closest('#admin-desktop-nav') !== null,
    };
  });

  expect(focusedLink).not.toBeNull();
  expect(focusedLink!.insideDesktopNav).toBe(true);
  expect(focusedLink!.current).toBe('page');
  expect(focusedLink!.href).toMatch(/^\/admin\//);
  expect(focusedLink!.text.length).toBeGreaterThan(0);

  // The hidden mobile trigger must not retain focus.
  const mobileTrigger = page.locator('button[aria-label="Open navigation"]');
  await expect(mobileTrigger).toBeHidden();
  await expect(mobileTrigger).not.toBeFocused();
});
