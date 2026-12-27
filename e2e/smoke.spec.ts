import { expect, test } from '@playwright/test';

const EXPECTED_SHA_PATTERN = /^[0-9a-f]{7}$/;
const MAX_POLL_DURATION_MS = 90_000;
const POLL_INTERVALS_MS = [1_000, 2_000, 5_000];
const NAVIGATION_TIMEOUT_MS = 15_000;
const VISIBILITY_TIMEOUT_MS = 3_000;

interface SmokeConfig {
  smokeUrl: URL;
  expectedSha: string;
}

function readSmokeConfig(): SmokeConfig {
  const rawUrl = process.env['SMOKE_URL']?.trim();
  if (rawUrl === undefined || rawUrl.length === 0) {
    throw new Error('SMOKE_URL environment variable is required.');
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    throw new Error(`SMOKE_URL must be a valid URL, received: ${rawUrl}`);
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error(`SMOKE_URL must use http or https protocol, received: ${parsedUrl.protocol}`);
  }

  const expectedSha = process.env['EXPECTED_SHA']?.trim();
  if (expectedSha === undefined || !EXPECTED_SHA_PATTERN.test(expectedSha)) {
    throw new Error(
      `EXPECTED_SHA must match /^[0-9a-f]{7}$/, received: ${expectedSha ?? '<missing>'}`,
    );
  }

  return { smokeUrl: parsedUrl, expectedSha };
}

test('verifies live deployment responds cleanly with expected build SHA', async ({ browser }) => {
  const { smokeUrl, expectedSha } = readSmokeConfig();
  const expectedStampPattern = new RegExp(`^Build v\\d+\\.\\d+\\.\\d+ · ${expectedSha}$`);
  let attempt = 0;

  await expect(async () => {
    attempt += 1;
    const context = await browser.newContext({
      extraHTTPHeaders: {
        'Cache-Control': 'no-cache',
      },
    });

    try {
      const page = await context.newPage();
      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];
      const failedRequests: string[] = [];
      const errorResponses: string[] = [];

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

      const targetUrl = new URL(smokeUrl.toString());
      targetUrl.searchParams.set('smoke_cb', `${Date.now()}-${attempt}`);

      const response = await page.goto(targetUrl.toString(), {
        waitUntil: 'networkidle',
        timeout: NAVIGATION_TIMEOUT_MS,
      });

      expect(response?.status(), 'Expected HTTP 200 response').toBe(200);

      const heading = page.getByRole('heading', {
        level: 1,
        name: 'AirlineManager',
        exact: true,
      });
      await expect(heading).toBeVisible({ timeout: VISIBILITY_TIMEOUT_MS });

      const footer = page.locator('footer');
      await expect(footer).toBeVisible({ timeout: VISIBILITY_TIMEOUT_MS });
      const footerText = (await footer.innerText()).trim();

      expect(errorResponses, 'Observed HTTP error responses').toEqual([]);
      expect(failedRequests, 'Observed failed requests').toEqual([]);
      expect(consoleErrors, 'Observed console errors').toEqual([]);
      expect(pageErrors, 'Observed page errors').toEqual([]);
      expect(footerText, `Expected footer stamp for ${expectedSha}`).toMatch(expectedStampPattern);
    } finally {
      await context.close();
    }
  }).toPass({
    timeout: MAX_POLL_DURATION_MS,
    intervals: POLL_INTERVALS_MS,
  });
});
