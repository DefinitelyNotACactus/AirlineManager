import { expect, test, type Page } from '@playwright/test';

const CANVAS2D_FALLBACK_MESSAGE = '3D WebGL is unavailable on this device. Running in 2D map mode.';
const BUILD_STAMP_PATTERN = /^Build v\d+\.\d+\.\d+ · ([0-9a-f]{7}|dev)$/;
const DATA_JSON_PREFIX = '/AirlineManager/data/';
const MANIFEST_PATH = '/AirlineManager/data/manifest.json';
const EXPECTED_MIN_DATA_JSON_FILES = 11;
const WORLD_LOAD_ERROR_MESSAGE = 'Unable to load world data. Please try again.';
const WORLD_UNAVAILABLE_MESSAGE = 'World data is currently unavailable.';
const PREVIEW_KPI_IDS = ['kpi-cash', 'kpi-profit-loss', 'kpi-debt', 'kpi-cargo'] as const;
const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 375, height: 667 },
] as const;

const NON_ZERO_CURRENCY_PATTERN = /^\$[\d,.]*[1-9][\d,.]*[KMB]?$/;
const NON_ZERO_INTEGER_PATTERN = /^[1-9][\d,]*$/;
const IDLE_TIMEOUT_MS = 10_000;

interface PageDiagnostics {
  readonly consoleErrors: string[];
  readonly pageErrors: string[];
  readonly failedRequests: string[];
  readonly errorResponses: string[];
  readonly thirdPartyRequests: string[];
  readonly dataJsonPaths: string[];
}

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

function createEmptyDiagnostics(): PageDiagnostics {
  return {
    consoleErrors: [],
    pageErrors: [],
    failedRequests: [],
    errorResponses: [],
    thirdPartyRequests: [],
    dataJsonPaths: [],
  };
}

function attachDiagnostics(page: Page, baseURL: string | undefined): PageDiagnostics {
  const expectedOrigin = new URL(baseURL ?? 'http://127.0.0.1:4173/AirlineManager/').origin;
  const diagnostics = createEmptyDiagnostics();

  page.on('console', (message) => {
    if (message.type() === 'error') {
      diagnostics.consoleErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => {
    diagnostics.pageErrors.push(error.message);
  });
  page.on('requestfailed', (request) => {
    diagnostics.failedRequests.push(
      `${request.url()} (${request.failure()?.errorText ?? 'unknown'})`,
    );
  });
  page.on('response', (response) => {
    if (response.status() >= 400) {
      diagnostics.errorResponses.push(`${response.status()} ${response.url()}`);
      return;
    }
    if (response.status() === 200) {
      const dataPath = getDataJsonPathname(response.url(), expectedOrigin);
      if (dataPath !== null) {
        diagnostics.dataJsonPaths.push(dataPath);
      }
    }
  });
  page.on('request', (request) => {
    const requestUrl = request.url();
    if (!isAllowedRequestUrl(requestUrl, expectedOrigin)) {
      diagnostics.thirdPartyRequests.push(requestUrl);
    }
  });

  return diagnostics;
}

function assertDataAssetsHydrated(diagnostics: PageDiagnostics): void {
  expect(diagnostics.dataJsonPaths).toContain(MANIFEST_PATH);
  expect(new Set(diagnostics.dataJsonPaths).size).toBeGreaterThanOrEqual(
    EXPECTED_MIN_DATA_JSON_FILES,
  );
}

function assertCleanDiagnostics(diagnostics: PageDiagnostics): void {
  expect(diagnostics.consoleErrors).toEqual([]);
  expect(diagnostics.pageErrors).toEqual([]);
  expect(diagnostics.failedRequests).toEqual([]);
  expect(diagnostics.errorResponses).toEqual([]);
  expect(diagnostics.thirdPartyRequests).toEqual([]);
}

for (const viewport of VIEWPORTS) {
  test(`drives live HUD, turn advance, overlays, drawers, and LIFO Escape on ${viewport.name}`, async ({
    page,
    baseURL,
  }) => {
    const diagnostics = attachDiagnostics(page, baseURL);

    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/AirlineManager/', { waitUntil: 'networkidle' });

    const canvas = page.locator('[data-testid="globe-viewport"] canvas');
    await expect(canvas).toBeVisible({ timeout: IDLE_TIMEOUT_MS });
    assertDataAssetsHydrated(diagnostics);

    const revenueValue = page.getByTestId('kpi-revenue-value');
    await expect(revenueValue).toHaveText(NON_ZERO_CURRENCY_PATTERN);

    const paxValue = page.getByTestId('kpi-pax-value');
    await expect(paxValue).toHaveText(NON_ZERO_INTEGER_PATTERN);

    const turnValue = page.getByTestId('kpi-turn-value');
    await expect(turnValue).toHaveText('Dec 2026');

    for (const testId of PREVIEW_KPI_IDS) {
      await expect(page.getByTestId(testId)).toHaveAttribute('data-preview', 'true');
    }

    await page.getByTestId('btn-next-turn').click();
    await expect(turnValue).toHaveText('Jan 2027');
    await expect(revenueValue).toHaveText(NON_ZERO_CURRENCY_PATTERN);
    await expect(paxValue).toHaveText(NON_ZERO_INTEGER_PATTERN);

    const isMobile = viewport.width < 640;
    if (isMobile) {
      await page.getByTestId('btn-toggle-overlays-drawer').click();
    }

    const bordersToggle = page.getByTestId('overlay-toggle-borders');
    await expect(bordersToggle).toBeVisible();
    await expect(bordersToggle).toHaveAttribute('aria-pressed', 'true');
    await bordersToggle.click();
    await expect(bordersToggle).toHaveAttribute('aria-pressed', 'false');
    await bordersToggle.click();
    await expect(bordersToggle).toHaveAttribute('aria-pressed', 'true');

    const odDemandToggle = page.getByTestId('overlay-toggle-odDemand');
    await expect(odDemandToggle).toBeVisible();
    await expect(odDemandToggle).toHaveAttribute('aria-pressed', 'false');
    await odDemandToggle.click();
    await expect(odDemandToggle).toHaveAttribute('aria-pressed', 'true');
    await odDemandToggle.click();
    await expect(odDemandToggle).toHaveAttribute('aria-pressed', 'false');

    if (isMobile) {
      await page.getByTestId('btn-toggle-overlays-drawer').click();
    }

    await page.getByTestId('dock-routes').click();
    const previewDrawer = page.getByTestId('preview-drawer');
    await expect(previewDrawer).toBeVisible();
    await expect(previewDrawer).toContainText('Planned Feature · Preview');

    await page.getByTestId('btn-attribution').click();
    const attributionPopover = page.getByTestId('attribution-popover');
    await expect(attributionPopover).toBeVisible();
    await expect(attributionPopover).toContainText('Natural Earth');

    await page.keyboard.press('Escape');
    await expect(attributionPopover).toBeHidden();
    await expect(previewDrawer).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(previewDrawer).toBeHidden();

    assertCleanDiagnostics(diagnostics);
  });
}

test('falls back cleanly to canvas2d when WebGL is unavailable', async ({ page, baseURL }) => {
  const diagnostics = attachDiagnostics(page, baseURL);

  await page.addInitScript(
    `(() => {
      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = new Proxy(originalGetContext, {
        apply(target, thisArg, argArray) {
          const contextId = argArray[0];
          if (
            contextId === 'webgl2' ||
            contextId === 'webgl' ||
            contextId === 'experimental-webgl'
          ) {
            return null;
          }
          return Reflect.apply(target, thisArg, argArray);
        },
      });
    })();`,
  );

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/AirlineManager/', { waitUntil: 'networkidle' });

  await expect(page.getByTestId('render-engine-kind')).toHaveText('canvas2d', {
    timeout: IDLE_TIMEOUT_MS,
  });
  const statusBanner = page.getByTestId('status-banner');
  await expect(statusBanner).toContainText(CANVAS2D_FALLBACK_MESSAGE);
  await page.getByRole('button', { name: 'Dismiss status message' }).click();
  await expect(statusBanner).toBeHidden();

  const canvas = page.locator('[data-testid="globe-viewport"] canvas');
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  expect(box?.width ?? 0).toBeGreaterThan(0);
  expect(box?.height ?? 0).toBeGreaterThan(0);
  expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
  expect(box?.y ?? -1).toBeGreaterThanOrEqual(0);

  const renderState = page.getByTestId('render-state');
  await expect(renderState).toHaveAttribute('data-render-state', 'idle', {
    timeout: IDLE_TIMEOUT_MS,
  });
  await expect(renderState).toHaveText('Idle · 0 fps');

  await page.getByTestId('btn-focus-brazil').click();
  await expect(renderState).toHaveAttribute('data-render-state', 'idle', {
    timeout: IDLE_TIMEOUT_MS,
  });
  await expect(renderState).toHaveText('Idle · 0 fps');

  if (box !== null) {
    const centerX = box.x + box.width * 0.5;
    const centerY = box.y + box.height * 0.5;
    await page.mouse.move(centerX, centerY);
    await page.mouse.down();
    await page.mouse.move(centerX + 80, centerY - 20, { steps: 4 });
    await page.mouse.up();
    await expect(renderState).toHaveAttribute('data-render-state', 'idle', {
      timeout: IDLE_TIMEOUT_MS,
    });
    await expect(renderState).toHaveText('Idle · 0 fps');
  }

  const turnValue = page.getByTestId('kpi-turn-value');
  await expect(turnValue).toHaveText('Dec 2026');
  await page.getByTestId('btn-next-turn').click();
  await expect(turnValue).toHaveText('Jan 2027');

  await page.setViewportSize({ width: 375, height: 667 });
  await expect(canvas).toBeVisible();
  const mobileHostBox = await page.getByTestId('globe-viewport').boundingBox();
  const mobileCanvasBox = await canvas.boundingBox();
  expect(mobileHostBox).not.toBeNull();
  expect(mobileCanvasBox).not.toBeNull();
  expect(mobileCanvasBox?.width ?? 0).toBeGreaterThan(0);
  expect(mobileCanvasBox?.height ?? 0).toBeGreaterThan(0);
  const noHorizontalOverflow = await page.evaluate<boolean>(
    'document.documentElement.scrollWidth <= window.innerWidth',
  );
  expect(noHorizontalOverflow).toBe(true);

  assertCleanDiagnostics(diagnostics);
});

test('settles render loop to idle 0 fps after mount and camera focus presets', async ({
  page,
  baseURL,
}) => {
  const diagnostics = attachDiagnostics(page, baseURL);

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/AirlineManager/', { waitUntil: 'networkidle' });

  await expect(page.getByTestId('render-engine-kind')).toHaveText(/^(webgl|canvas2d)$/, {
    timeout: IDLE_TIMEOUT_MS,
  });

  const renderState = page.getByTestId('render-state');
  await expect(renderState).toHaveAttribute('data-render-state', 'idle', {
    timeout: IDLE_TIMEOUT_MS,
  });
  await expect(renderState).toHaveText('Idle · 0 fps');

  const canvas = page.locator('[data-testid="globe-viewport"] canvas');
  await expect(canvas).toBeVisible();
  const beforeFocus = await canvas.screenshot();

  await page.getByTestId('btn-focus-brazil').click();
  await expect(renderState).toHaveAttribute('data-render-state', 'idle', {
    timeout: IDLE_TIMEOUT_MS,
  });
  await expect(renderState).toHaveText('Idle · 0 fps');

  const afterBrazilFocus = await canvas.screenshot();
  expect(Buffer.compare(beforeFocus, afterBrazilFocus)).not.toBe(0);

  await page.getByTestId('btn-focus-global').click();
  await expect(renderState).toHaveAttribute('data-render-state', 'idle', {
    timeout: IDLE_TIMEOUT_MS,
  });
  await expect(renderState).toHaveText('Idle · 0 fps');

  assertCleanDiagnostics(diagnostics);
});

test('centers globe canvas identically inside host at 2x Retina deviceScaleFactor', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2,
  });
  try {
    const page = await context.newPage();
    const diagnostics = attachDiagnostics(page, baseURL);

    await page.goto('/AirlineManager/', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('render-engine-kind')).toHaveText(/^(webgl|canvas2d)$/, {
      timeout: IDLE_TIMEOUT_MS,
    });

    const host = page.getByTestId('globe-viewport');
    const canvas = host.locator('canvas');
    await expect(canvas).toBeVisible({ timeout: IDLE_TIMEOUT_MS });

    const hostBox = await host.boundingBox();
    const canvasBox = await canvas.boundingBox();
    expect(hostBox).not.toBeNull();
    expect(canvasBox).not.toBeNull();
    if (hostBox !== null && canvasBox !== null) {
      expect(Math.abs(canvasBox.x - hostBox.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(canvasBox.y - hostBox.y)).toBeLessThanOrEqual(1);
      expect(Math.abs(canvasBox.width - hostBox.width)).toBeLessThanOrEqual(1);
      expect(Math.abs(canvasBox.height - hostBox.height)).toBeLessThanOrEqual(1);
    }

    assertCleanDiagnostics(diagnostics);
  } finally {
    await context.close();
  }
});

test('recovers cleanly after simulated manifest load failure', async ({ page, baseURL }) => {
  const expectedOrigin = new URL(baseURL ?? 'http://127.0.0.1:4173/AirlineManager/').origin;
  const manifestUrl = `${expectedOrigin}${MANIFEST_PATH}`;
  const preRetry = createEmptyDiagnostics();
  const postRetry = createEmptyDiagnostics();
  let phase: 'pre-retry' | 'post-retry' = 'pre-retry';
  let injectedManifest500Count = 0;

  const activeDiagnostics = (): PageDiagnostics => (phase === 'pre-retry' ? preRetry : postRetry);

  page.on('console', (message) => {
    if (message.type() !== 'error') {
      return;
    }
    const text = message.text();
    const locationUrl = message.location().url;
    const isInjectedManifestError =
      phase === 'pre-retry' && locationUrl === manifestUrl && /status of 500/i.test(text);
    if (isInjectedManifestError) {
      return;
    }
    activeDiagnostics().consoleErrors.push(text);
  });
  page.on('pageerror', (error) => {
    activeDiagnostics().pageErrors.push(error.message);
  });
  page.on('requestfailed', (request) => {
    activeDiagnostics().failedRequests.push(
      `${request.url()} (${request.failure()?.errorText ?? 'unknown'})`,
    );
  });
  page.on('response', (response) => {
    if (response.status() >= 400) {
      if (phase === 'pre-retry' && response.status() === 500 && response.url() === manifestUrl) {
        injectedManifest500Count += 1;
        return;
      }
      activeDiagnostics().errorResponses.push(`${response.status()} ${response.url()}`);
      return;
    }
    if (response.status() === 200) {
      const dataPath = getDataJsonPathname(response.url(), expectedOrigin);
      if (dataPath !== null) {
        activeDiagnostics().dataJsonPaths.push(dataPath);
      }
    }
  });
  page.on('request', (request) => {
    const requestUrl = request.url();
    if (!isAllowedRequestUrl(requestUrl, expectedOrigin)) {
      activeDiagnostics().thirdPartyRequests.push(requestUrl);
    }
  });

  await page.route('**/data/manifest.json', async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: '{}',
    });
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/AirlineManager/', { waitUntil: 'networkidle' });

  const heading = page.getByRole('heading', { level: 1, name: 'AirlineManager', exact: true });
  await expect(heading).toBeVisible();

  const footer = page.locator('footer');
  await expect(footer).toBeVisible();
  await expect(footer).toHaveText(BUILD_STAMP_PATTERN);

  const statusBanner = page.getByTestId('status-banner');
  await expect(statusBanner).toBeVisible();
  await expect(statusBanner).toContainText(WORLD_LOAD_ERROR_MESSAGE);

  await expect(page.locator('main')).toContainText(WORLD_UNAVAILABLE_MESSAGE);

  const retryButton = page.getByTestId('btn-retry-world-load');
  await expect(retryButton).toHaveCount(1);
  await expect(retryButton).toBeVisible();

  expect(injectedManifest500Count).toBe(1);
  expect(preRetry.dataJsonPaths).toEqual([]);
  assertCleanDiagnostics(preRetry);

  await page.unroute('**/data/manifest.json');
  phase = 'post-retry';
  await retryButton.click();

  const canvas = page.locator('[data-testid="globe-viewport"] canvas');
  await expect(canvas).toBeVisible({ timeout: IDLE_TIMEOUT_MS });
  await expect(heading).toBeVisible();
  await expect(footer).toBeVisible();
  await expect(footer).toHaveText(BUILD_STAMP_PATTERN);
  await expect(page.getByTestId('kpi-revenue-value')).toHaveText(NON_ZERO_CURRENCY_PATTERN);
  await expect(page.getByTestId('kpi-pax-value')).toHaveText(NON_ZERO_INTEGER_PATTERN);
  await expect(page.getByTestId('kpi-turn-value')).toHaveText('Dec 2026');
  await expect(retryButton).toBeHidden();

  assertDataAssetsHydrated(postRetry);
  assertCleanDiagnostics(postRetry);
});
