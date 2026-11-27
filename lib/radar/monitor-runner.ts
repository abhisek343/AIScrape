import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';

import prisma from '@/lib/prisma';
import { htmlToCleanMarkdown } from '@/lib/workflow/executor/page-to-markdown-executor';
import {
  computeLineDiff,
  hashNormalizedMarkdown,
  triageVendorDiff,
} from '@/lib/radar/semantic-diff';
import {
  meetsSeverityThreshold,
  type MonitorCategory,
} from '@/lib/radar/vendor-packs';
import { SCRAPE_USER_AGENT } from '@/lib/scraping/user-agent';

const PAGE_TIMEOUT_MS = 30_000;
const MAX_PROOF_SCREENSHOT_BYTES = 220_000;

/**
 * Validates that a vendor monitor URL or webhook URL is public HTTP(S) and does
 * not target loopback, RFC1918 private networks, or cloud metadata endpoints.
 */
export async function validatePublicVendorUrl(rawUrl: string): Promise<{ ok: true; url: URL; address: string } | { ok: false; error: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: 'Invalid URL format' };
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    return { ok: false, error: 'Only http:// and https:// URLs are supported' };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '169.254.169.254' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return { ok: false, error: 'Loopback, local, and metadata hosts are blocked' };
  }

  try {
    const records = isIP(host)
      ? [{ address: host }]
      : await dnsLookup(host, { all: true, verbatim: true });

    if (records.length === 0) {
      return { ok: false, error: `Could not resolve hostname ${host}` };
    }

    for (const rec of records) {
      const addr = rec.address;
      if (
        addr.startsWith('127.') ||
        addr.startsWith('10.') ||
        addr.startsWith('192.168.') ||
        addr.startsWith('169.254.') ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(addr) ||
        addr === '::1' ||
        /^f[cd][0-9a-f]{2}:/i.test(addr) ||
        /^fe80:/i.test(addr)
      ) {
        return { ok: false, error: `Hostname ${host} resolved to a non-public IP address` };
      }
    }

    return { ok: true, url: parsed, address: records[0].address };
  } catch {
    return { ok: false, error: `DNS lookup failed for ${host}` };
  }
}

export async function captureVendorPage(rawUrl: string): Promise<{
  markdown: string;
  contentHash: string;
  screenshot: string | null;
  httpStatus: number | null;
}> {
  const validated = await validatePublicVendorUrl(rawUrl);
  if (!validated.ok) {
    throw new Error(validated.error);
  }

  let browser: Browser | null = null;
  let context: BrowserContext | null = null;
  let page: Page | null = null;
  const remoteWs = process.env.BROWSER_CDP_WS_ENDPOINT || process.env.BRIGHT_DATA_BROWSER_WS;
  const useRemote = process.env.BROWSER_MODE === 'remote' && Boolean(remoteWs);

  try {
    if (useRemote && remoteWs) {
      browser = await chromium.connectOverCDP(remoteWs, { timeout: PAGE_TIMEOUT_MS });
    } else {
      const disableSandbox = process.env.CHROMIUM_DISABLE_SANDBOX === 'true';
      browser = await chromium.launch({
        headless: true,
        args: [
          ...(disableSandbox ? ['--no-sandbox', '--disable-setuid-sandbox'] : []),
          '--disable-dev-shm-usage',
          '--disable-gpu',
          '--no-first-run',
        ],
        timeout: PAGE_TIMEOUT_MS,
      });
    }

    context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
      userAgent: SCRAPE_USER_AGENT,
    });

    page = await context.newPage();
    page.setDefaultTimeout(PAGE_TIMEOUT_MS);

    const response = await page.goto(validated.url.toString(), {
      waitUntil: 'domcontentloaded',
      timeout: PAGE_TIMEOUT_MS,
    });
    // Allow brief hydration on SPA pricing/changelog pages
    await page.waitForLoadState('networkidle', { timeout: 6_000 }).catch(() => {});

    const html = await page.content();
    const { markdown } = htmlToCleanMarkdown(html);
    if (!markdown.trim()) {
      throw new Error('Captured page contained no readable content');
    }

    let screenshot: string | null = null;
    try {
      const buf = await page.screenshot({
        type: 'jpeg',
        quality: 55,
        fullPage: false,
        timeout: 6_000,
      });
      if (buf.byteLength <= MAX_PROOF_SCREENSHOT_BYTES) {
        screenshot = `data:image/jpeg;base64,${buf.toString('base64')}`;
      }
    } catch {
      screenshot = null;
    }

    return {
      markdown,
      contentHash: hashNormalizedMarkdown(markdown),
      screenshot,
      httpStatus: response?.status() ?? null,
    };
  } finally {
    if (page && !page.isClosed()) await page.close().catch(() => {});
    if (context) await context.close().catch(() => {});
    if (browser && !useRemote) await browser.close().catch(() => {});
  }
}

export async function dispatchRadarWebhook(params: {
  webhookUrl: string;
  vendor: string;
  monitorName: string;
  monitorUrl: string;
  severity: string;
  category: string;
  headline: string;
  summaryBullets: string[];
  recommendedAction?: string | null;
  changeId: string;
}): Promise<boolean> {
  const validated = await validatePublicVendorUrl(params.webhookUrl);
  if (!validated.ok) return false;

  const isDiscord = validated.url.hostname.includes('discord.com');
  const bulletText = params.summaryBullets.map((b) => `• ${b}`).join('\n');
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/$/, '');
  const pdfUrl = `${appUrl}/api/radar/reports/pdf?changeId=${params.changeId}`;

  const payload = isDiscord
    ? {
        content: `**[${params.severity}] ${params.headline}**`,
        embeds: [
          {
            title: `${params.vendor} — ${params.monitorName}`,
            url: params.monitorUrl,
            description: `${bulletText}\n\n**Action:** ${params.recommendedAction || 'Review change dossier'}\n[Download Audit PDF](${pdfUrl})`,
            color: params.severity === 'CRITICAL' ? 0xef4444 : params.severity === 'HIGH' ? 0xf97316 : 0x3b82f6,
          },
        ],
      }
    : {
        // Slack Block Kit + generic JSON compatible
        text: `[${params.severity}] ${params.headline} (${params.monitorUrl})`,
        vendor: params.vendor,
        monitor: params.monitorName,
        url: params.monitorUrl,
        severity: params.severity,
        category: params.category,
        headline: params.headline,
        summary: params.summaryBullets,
        recommendedAction: params.recommendedAction,
        auditPdfUrl: pdfUrl,
      };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(validated.url.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function runVendorMonitorCheck(monitorId: string, userId: string) {
  const monitor = await prisma.vendorMonitor.findFirst({
    where: { id: monitorId, userId },
    include: {
      snapshots: {
        orderBy: { capturedAt: 'desc' },
        take: 1,
      },
    },
  });

  if (!monitor) {
    throw new Error('Monitor not found');
  }

  const now = new Date();
  const previousSnapshot = monitor.snapshots[0] ?? null;

  try {
    const captured = await captureVendorPage(monitor.url);

    // First snapshot -> Baseline
    if (!previousSnapshot) {
      const snapshot = await prisma.vendorSnapshot.create({
        data: {
          monitorId: monitor.id,
          userId,
          contentHash: captured.contentHash,
          markdown: captured.markdown,
          screenshot: captured.screenshot,
          httpStatus: captured.httpStatus,
        },
      });

      await prisma.vendorMonitor.update({
        where: { id: monitor.id },
        data: {
          lastCheckedAt: now,
          lastStatus: 'BASELINE',
          lastError: null,
          lastHash: captured.contentHash,
        },
      });

      return { outcome: 'BASELINE' as const, snapshotId: snapshot.id, changeId: null };
    }

    // Fast path: identical hash -> $0 AI cost
    if (previousSnapshot.contentHash === captured.contentHash) {
      await prisma.vendorMonitor.update({
        where: { id: monitor.id },
        data: {
          lastCheckedAt: now,
          lastStatus: 'UNCHANGED',
          lastError: null,
        },
      });

      return { outcome: 'UNCHANGED' as const, snapshotId: previousSnapshot.id, changeId: null };
    }

    // Content changed -> persist snapshot, compute diff, run AI semantic triage
    const newSnapshot = await prisma.vendorSnapshot.create({
      data: {
        monitorId: monitor.id,
        userId,
        contentHash: captured.contentHash,
        markdown: captured.markdown,
        screenshot: captured.screenshot,
        httpStatus: captured.httpStatus,
      },
    });

    const diff = computeLineDiff(previousSnapshot.markdown, captured.markdown);
    if (!diff.changed) {
      await prisma.vendorMonitor.update({
        where: { id: monitor.id },
        data: {
          lastCheckedAt: now,
          lastStatus: 'UNCHANGED',
          lastError: null,
          lastHash: captured.contentHash,
        },
      });
      return { outcome: 'UNCHANGED' as const, snapshotId: newSnapshot.id, changeId: null };
    }

    const triaged = await triageVendorDiff({
      vendor: monitor.vendor,
      monitorName: monitor.name,
      url: monitor.url,
      monitorCategory: monitor.category as MonitorCategory,
      diff,
    });

    const changeEvent = await prisma.vendorChangeEvent.create({
      data: {
        monitorId: monitor.id,
        userId,
        previousSnapshotId: previousSnapshot.id,
        currentSnapshotId: newSnapshot.id,
        isNoise: triaged.isNoise,
        severity: triaged.severity,
        category: triaged.category,
        headline: triaged.headline,
        summary: JSON.stringify(triaged.summaryBullets),
        recommendedAction: triaged.recommendedAction,
        diffExcerpt: diff.unifiedDiff,
        beforeQuote: triaged.beforeQuote,
        afterQuote: triaged.afterQuote,
      },
    });

    let webhookDelivered = false;
    if (
      !triaged.isNoise &&
      monitor.webhookUrl &&
      meetsSeverityThreshold(triaged.severity, monitor.minSeverity)
    ) {
      webhookDelivered = await dispatchRadarWebhook({
        webhookUrl: monitor.webhookUrl,
        vendor: monitor.vendor,
        monitorName: monitor.name,
        monitorUrl: monitor.url,
        severity: triaged.severity,
        category: triaged.category,
        headline: triaged.headline,
        summaryBullets: triaged.summaryBullets,
        recommendedAction: triaged.recommendedAction,
        changeId: changeEvent.id,
      });

      if (webhookDelivered) {
        await prisma.vendorChangeEvent.update({
          where: { id: changeEvent.id },
          data: { webhookDelivered: true },
        });
      }
    }

    await prisma.vendorMonitor.update({
      where: { id: monitor.id },
      data: {
        lastCheckedAt: now,
        lastStatus: triaged.isNoise ? 'UNCHANGED' : 'CHANGED',
        lastError: null,
        lastHash: captured.contentHash,
        ...(!triaged.isNoise ? { lastChangedAt: now } : {}),
      },
    });

    return {
      outcome: triaged.isNoise ? ('NOISE_SUPPRESSED' as const) : ('CHANGED' as const),
      snapshotId: newSnapshot.id,
      changeId: changeEvent.id,
      severity: triaged.severity,
      webhookDelivered,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await prisma.vendorMonitor.update({
      where: { id: monitor.id },
      data: {
        lastCheckedAt: now,
        lastStatus: 'ERROR',
        lastError: message.slice(0, 500),
      },
    });
    throw error;
  }
}
