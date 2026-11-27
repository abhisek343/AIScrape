import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { isIP } from 'node:net';

import { LaunchBrowserTask } from '@/lib/workflow/task/launch-browser';
import { ExecutionEnvironment } from '@/types/executor';
import { resolvePublicScrapeTarget, validateScrapeTarget } from '@/lib/scraping/target-policy';
import { reserveScrapeSlot } from '@/lib/scraping/rate-limit';
import { assertRobotsAllowed } from '@/lib/scraping/robots-policy';
import { SCRAPE_USER_AGENT } from '@/lib/scraping/user-agent';
import { redisConnection } from '@/lib/queue/client';

const BROWSER_TIMEOUT = 60_000;
const PAGE_LOAD_TIMEOUT = 30_000;

async function configureSecureContext(
  context: BrowserContext,
  allowedHostname: string,
  injectLatencyMs?: number,
): Promise<void> {
  await context.route('**/*', async (route) => {
    const request = route.request();
    const resourceType = request.resourceType();
    const url = request.url();

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      await route.abort();
      return;
    }

    // Reject cross-host requests so redirects/subresources cannot escape the
    // pinned connection boundary established at browser launch.
    if (
      !['http:', 'https:'].includes(parsedUrl.protocol) ||
      parsedUrl.hostname.toLowerCase() !== allowedHostname
    ) {
      await route.abort();
      return;
    }

    const syntaxError = validateScrapeTarget(url);
    if (syntaxError) {
      await route.abort();
      return;
    }

    if (
      resourceType === 'font' ||
      resourceType === 'media' ||
      url.includes('analytics') ||
      url.includes('tracking') ||
      url.includes('advertisement') ||
      url.includes('doubleclick') ||
      url.includes('googleads')
    ) {
      await route.abort();
      return;
    }

    if (injectLatencyMs && injectLatencyMs > 0) {
      const clampedDelay = Math.min(injectLatencyMs, 5_000);
      await new Promise((resolve) => setTimeout(resolve, clampedDelay));
    }

    await route.continue();
  });
}

export async function LaunchBrowserExecutor(
  environment: ExecutionEnvironment<typeof LaunchBrowserTask>
): Promise<boolean> {
  let browser: Browser | null = null;
  let context: BrowserContext | null = null;
  let page: Page | null = null;
  let isRemote = false;

  try {
    const websiteUrl = environment.getInput('Website Url');
    const timeoutInput = environment.getInput('Timeout');
    const timeout = timeoutInput ? parseInt(timeoutInput, 10) : PAGE_LOAD_TIMEOUT;

    if (Number.isNaN(timeout) || timeout < 1000 || timeout > 300_000) {
      environment.log.error('Invalid timeout. Must be between 1000ms and 300000ms');
      return false;
    }

    const resolved = await resolvePublicScrapeTarget(websiteUrl);
    if (typeof resolved === 'string') {
      environment.log.error(`Invalid website URL: ${resolved}`);
      return false;
    }

    const target = new URL(websiteUrl);
    const allowedHostname = target.hostname.toLowerCase();
    const robotsError = await assertRobotsAllowed(target);
    if (robotsError) {
      environment.log.error(`Scrape target rejected: ${robotsError}`);
      return false;
    }

    if (!(await reserveScrapeSlot(target.hostname, redisConnection.set.bind(redisConnection)))) {
      environment.log.error('Rate limit reached for target host; retry the workflow later');
      return false;
    }

    const chaosConfig = environment.getChaosConfig?.();
    environment.log.info(`Launching Playwright browser for URL: ${websiteUrl}`);

    const remoteWsEndpoint = process.env.BROWSER_CDP_WS_ENDPOINT || process.env.BRIGHT_DATA_BROWSER_WS;
    const useRemote = process.env.BROWSER_MODE === 'remote';

    if (!useRemote) {
      const disableSandbox = process.env.CHROMIUM_DISABLE_SANDBOX === 'true';
      browser = await chromium.launch({
        headless: true,
        args: [
          ...(disableSandbox ? ['--no-sandbox', '--disable-setuid-sandbox'] : []),
          '--disable-dev-shm-usage',
          '--disable-accelerated-2d-canvas',
          '--no-first-run',
          '--disable-gpu',
          '--disable-extensions',
          '--disable-default-apps',
          '--disable-background-timer-throttling',
          '--disable-backgrounding-occluded-windows',
          '--disable-renderer-backgrounding',
          '--disable-features=TranslateUI',
          '--disable-ipc-flooding-protection',
          ...(isIP(target.hostname) ? [] : [`--host-resolver-rules=MAP ${target.hostname} ${resolved.address}`]),
        ],
        timeout: BROWSER_TIMEOUT,
      });
      environment.log.info('Local Playwright Chromium launched successfully');
    } else {
      if (!remoteWsEndpoint) {
        environment.log.error('BROWSER_CDP_WS_ENDPOINT (or BRIGHT_DATA_BROWSER_WS) is not configured');
        return false;
      }
      if (!isIP(target.hostname)) {
        environment.log.error('Remote browser mode cannot enforce the pinned DNS policy for hostname targets');
        return false;
      }

      isRemote = true;
      browser = await chromium.connectOverCDP(remoteWsEndpoint, {
        timeout: BROWSER_TIMEOUT,
      });
      environment.log.info('Remote CDP browser connected successfully');
    }

    environment.setBrowser(browser);
    environment.setIsRemoteBrowser?.(isRemote);

    context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
      userAgent: SCRAPE_USER_AGENT,
      extraHTTPHeaders: {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5',
        'Accept-Encoding': 'gzip, deflate',
        DNT: '1',
      },
    });
    environment.setContext(context);

    await configureSecureContext(context, allowedHostname, chaosConfig?.injectLatencyMs);
    if (chaosConfig?.injectLatencyMs) {
      environment.log.warn(`Chaos Lab fault active: injecting +${chaosConfig.injectLatencyMs}ms network latency`);
    }

    page = await context.newPage();
    page.setDefaultTimeout(timeout);
    page.setDefaultNavigationTimeout(timeout);

    environment.log.info(`Navigating to: ${websiteUrl}`);
    await page.goto(websiteUrl, {
      waitUntil: 'domcontentloaded',
      timeout,
    });

    const currentUrl = page.url();
    if (!currentUrl || currentUrl === 'about:blank') {
      throw new Error('Page failed to load properly');
    }

    const finalUrl = new URL(currentUrl);
    if (finalUrl.hostname.toLowerCase() !== allowedHostname) {
      throw new Error('Redirected to a different hostname; cross-host browser navigation is disabled');
    }
    const finalTargetError = validateScrapeTarget(currentUrl);
    if (finalTargetError) {
      throw new Error(`Redirected to an unsafe URL: ${finalTargetError}`);
    }

    environment.setPage(page);
    environment.log.info(`Successfully opened page at: ${currentUrl}`);
    return true;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    environment.log.error(`Browser launch failed: ${message}`);

    try {
      if (page) await page.close().catch(() => {});
      if (context) await context.close().catch(() => {});
      if (browser && !isRemote) await browser.close().catch(() => {});
    } catch (cleanupError) {
      environment.log.warn(`Cleanup failed: ${cleanupError}`);
    }

    return false;
  }
}
