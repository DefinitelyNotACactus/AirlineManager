import { expect, test, type Page } from '@playwright/test';

const CANVAS2D_FALLBACK_MESSAGE = '3D WebGL is unavailable on this device. Running in 2D map mode.';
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

function attachDiagnostics(page: Page, baseURL: string | undefined): PageDiagnostics {
  const expectedOrigin = new URL(baseURL ?? 'http://127.0.0.1:4173/AirlineManager/').origin;
  const diagnostics: PageDiagnostics = {
    consoleErrors: [],
    pageErrors: [],
    failedRequests: [],
    errorResponses: [],
    thirdPartyRequests: [],
  };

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
