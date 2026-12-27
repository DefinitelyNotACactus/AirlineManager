import { test } from '@playwright/test';

const EXPECTED_SHA_PATTERN = /^[0-9a-f]{7}$/;
const MAX_POLL_DURATION_MS = 90_000;
const INITIAL_BACKOFF_MS = 2_000;
const MAX_BACKOFF_MS = 5_000;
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

test('verifies live deployment responds cleanly with expected build SHA', async ({ browser }) => {
  const { smokeUrl, expectedSha } = readSmokeConfig();
  const expectedStampPattern = new RegExp(`^Build v\\d+\\.\\d+\\.\\d+ · ${expectedSha}$`);
  const deadline = Date.now() + MAX_POLL_DURATION_MS;
  let backoffMs = INITIAL_BACKOFF_MS;
  let attempt = 0;
  let lastFailureReason = 'No smoke attempt completed.';

  while (Date.now() < deadline) {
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

      const remainingMs = Math.max(1_000, deadline - Date.now());
      const response = await page.goto(targetUrl.toString(), {
        waitUntil: 'networkidle',
        timeout: Math.min(NAVIGATION_TIMEOUT_MS, remainingMs),
      });

      const status = response?.status();
      if (status !== 200) {
        lastFailureReason = `Expected HTTP 200, received ${String(status)}.`;
      } else if (errorResponses.length > 0) {
        lastFailureReason = `Observed HTTP error responses: ${errorResponses.join('; ')}`;
      } else if (failedRequests.length > 0) {
        lastFailureReason = `Observed failed requests: ${failedRequests.join('; ')}`;
      } else if (consoleErrors.length > 0) {
        lastFailureReason = `Observed console errors: ${consoleErrors.join('; ')}`;
      } else if (pageErrors.length > 0) {
        lastFailureReason = `Observed page errors: ${pageErrors.join('; ')}`;
      } else {
        const heading = page.getByRole('heading', {
          level: 1,
          name: 'AirlineManager',
          exact: true,
        });
        await heading.waitFor({ state: 'visible', timeout: VISIBILITY_TIMEOUT_MS });

        const footer = page.locator('footer');
        await footer.waitFor({ state: 'visible', timeout: VISIBILITY_TIMEOUT_MS });
        const footerText = (await footer.innerText()).trim();

        if (errorResponses.length > 0) {
          lastFailureReason = `Observed HTTP error responses: ${errorResponses.join('; ')}`;
        } else if (failedRequests.length > 0) {
          lastFailureReason = `Observed failed requests: ${failedRequests.join('; ')}`;
        } else if (consoleErrors.length > 0) {
          lastFailureReason = `Observed console errors: ${consoleErrors.join('; ')}`;
        } else if (pageErrors.length > 0) {
          lastFailureReason = `Observed page errors: ${pageErrors.join('; ')}`;
        } else if (expectedStampPattern.test(footerText)) {
          return;
        } else {
          lastFailureReason = `Expected footer stamp for ${expectedSha}, received: "${footerText}".`;
        }
      }
    } catch (error: unknown) {
      lastFailureReason = error instanceof Error ? error.message : String(error);
    } finally {
      await context.close();
    }

    const remainingAfterAttempt = deadline - Date.now();
    if (remainingAfterAttempt <= 0) {
      break;
    }

    await sleep(Math.min(backoffMs, remainingAfterAttempt));
    backoffMs = Math.min(MAX_BACKOFF_MS, backoffMs + 1_000);
  }

  throw new Error(
    `Smoke check failed after ${attempt} attempt(s) for ${smokeUrl.toString()} (expected SHA ${expectedSha}): ${lastFailureReason}`,
  );
});
