import { expect, test } from '@playwright/test';

const EXPECTED_TITLE = 'AirlineManager — Turn-Based Airline Simulation';
const BUILD_STAMP_PATTERN = /^Build v\d+\.\d+\.\d+ · ([0-9a-f]{7}|dev)$/;
const DATA_JSON_PREFIX = '/AirlineManager/data/';
const MANIFEST_PATH = '/AirlineManager/data/manifest.json';
const EXPECTED_MIN_DATA_JSON_FILES = 11;

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 375, height: 667 },
] as const;

function isAllowedRequestUrl(rawUrl: string, expectedOrigin: string): boolean {
  if (rawUrl.startsWith('data:')) {
    return true;
  }
  try {
    const parsed = new URL(rawUrl);
    return parsed.origin === expectedOrigin && parsed.pathname.startsWith('/AirlineManager/');
  } catch {
    return false;
  }
}

function getDataJsonPathname(rawUrl: string, expectedOrigin: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.origin === expectedOrigin &&
      parsed.pathname.startsWith(DATA_JSON_PREFIX) &&
      parsed.pathname.endsWith('.json')
    ) {
      return parsed.pathname;
    }
    return null;
  } catch {
    return null;
  }
}

for (const viewport of VIEWPORTS) {
  test(`renders live globe HUD cleanly on ${viewport.name} (${viewport.width}x${viewport.height})`, async ({
    page,
    baseURL,
  }) => {
    const expectedOrigin = new URL(baseURL ?? 'http://127.0.0.1:4173/AirlineManager/').origin;
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const failedRequests: string[] = [];
    const errorResponses: string[] = [];
    const thirdPartyRequests: string[] = [];
    const dataJsonPaths: string[] = [];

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
        return;
      }
      if (response.status() === 200) {
        const dataPath = getDataJsonPathname(response.url(), expectedOrigin);
        if (dataPath !== null) {
          dataJsonPaths.push(dataPath);
        }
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

    const heading = page.getByRole('heading', { level: 1, name: 'AirlineManager', exact: true });
    await expect(heading).toBeVisible();

    const footer = page.locator('footer');
    await expect(footer).toBeVisible();
    await expect(footer).toHaveText(BUILD_STAMP_PATTERN);

    await expect(page.getByTestId('kpi-revenue')).toBeVisible();
    await expect(page.getByTestId('kpi-pax')).toBeVisible();
    await expect(page.getByTestId('kpi-turn')).toBeVisible();
    await expect(page.getByTestId('btn-next-turn')).toBeVisible();

    const canvas = page.locator('[data-testid="globe-viewport"] canvas');
    await expect(canvas).toBeVisible({ timeout: 10_000 });

    expect(dataJsonPaths).toContain(MANIFEST_PATH);
    expect(new Set(dataJsonPaths).size).toBeGreaterThanOrEqual(EXPECTED_MIN_DATA_JSON_FILES);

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
