import { expect, test } from '@playwright/test';

const EXPECTED_TITLE = 'AirlineManager — Turn-Based Airline Simulation';
const EXPECTED_SUBHEADLINE =
  'A standalone, single-player, turn-based airline simulation. Build routes, manage your fleet, and outmaneuver AI rivals—directly in your browser.';
const EXPECTED_STATUS = 'In active development. Pre-flight systems are coming online.';
const BUILD_STAMP_PATTERN = /^Build v\d+\.\d+\.\d+ · ([0-9a-f]{7}|dev)$/;

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 375, height: 667 },
] as const;

function isAllowedRequestUrl(rawUrl: string, expectedOrigin: string): boolean {
  if (rawUrl.startsWith('data:')) {
    return true;
  }
  try {
    return new URL(rawUrl).origin === expectedOrigin;
  } catch {
    return false;
  }
}

for (const viewport of VIEWPORTS) {
  test(`renders landing page cleanly on ${viewport.name} (${viewport.width}x${viewport.height})`, async ({
    page,
    baseURL,
  }) => {
    const expectedOrigin = new URL(baseURL ?? 'http://127.0.0.1:4173/AirlineManager/').origin;
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const failedRequests: string[] = [];
    const errorResponses: string[] = [];
    const thirdPartyRequests: string[] = [];

    page.on('console', (message) => {
      if (message.type() === 'error') {
        consoleErrors.push(message.text());
      }
    });
    page.on('pageerror', (error) => {
      pageErrors.push(error.message);
    });
    page.on('requestfailed', (request) => {
      failedRequests.push(`${request.url()} (${request.failure()?.errorText ?? 'unknown'})`);
    });
    page.on('response', (response) => {
      if (response.status() >= 400) {
        errorResponses.push(`${response.status()} ${response.url()}`);
      }
    });
    page.on('request', (request) => {
      const requestUrl = request.url();
      if (!isAllowedRequestUrl(requestUrl, expectedOrigin)) {
        thirdPartyRequests.push(requestUrl);
      }
    });

    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const response = await page.goto('/AirlineManager/', { waitUntil: 'networkidle' });

    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(EXPECTED_TITLE);

    await expect(page.getByText('COMING SOON', { exact: true })).toBeVisible();

    const heading = page.getByRole('heading', { level: 1, name: 'AirlineManager', exact: true });
    await expect(heading).toBeVisible();

    await expect(page.getByText(EXPECTED_SUBHEADLINE, { exact: true })).toBeVisible();
    await expect(page.getByText(EXPECTED_STATUS, { exact: true })).toBeVisible();

    const footer = page.locator('footer');
    await expect(footer).toBeVisible();
    await expect(footer).toHaveText(BUILD_STAMP_PATTERN);

    const hasNoHorizontalOverflow = await page.evaluate<boolean>(
      'document.documentElement.scrollWidth <= window.innerWidth',
    );
    expect(hasNoHorizontalOverflow).toBe(true);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(failedRequests).toEqual([]);
    expect(errorResponses).toEqual([]);
    expect(thirdPartyRequests).toEqual([]);
  });
}
