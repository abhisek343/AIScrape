'use server';

import { auth } from '@clerk/nextjs/server';
import { revalidatePath } from 'next/cache';

import prisma from '@/lib/prisma';
import { VENDOR_PACKS, type MonitorCadence, type MonitorCategory } from '@/lib/radar/vendor-packs';
import { runVendorMonitorCheck, validatePublicVendorUrl } from '@/lib/radar/monitor-runner';
import { computeLineDiff, hashNormalizedMarkdown, triageVendorDiff } from '@/lib/radar/semantic-diff';

export async function getRadarDashboardData() {
  const { userId } = await auth();
  if (!userId) throw new Error('Unauthorized');

  const [monitors, changes, totalNoiseCount] = await Promise.all([
    prisma.vendorMonitor.findMany({
      where: { userId },
      orderBy: [{ lastChangedAt: 'desc' }, { createdAt: 'desc' }],
      include: {
        _count: { select: { snapshots: true, changes: true } },
      },
    }),
    prisma.vendorChangeEvent.findMany({
      where: { userId, isNoise: false },
      orderBy: { detectedAt: 'desc' },
      take: 40,
      include: {
        monitor: {
          select: { id: true, name: true, vendor: true, url: true, category: true },
        },
      },
    }),
    prisma.vendorChangeEvent.count({
      where: { userId, isNoise: true },
    }),
  ]);

  const unreviewedHigh = changes.filter(
    (c: { reviewedAt: Date | null; severity: string }) =>
      !c.reviewedAt && (c.severity === 'CRITICAL' || c.severity === 'HIGH')
  ).length;

  return {
    monitors,
    changes,
    stats: {
      totalMonitors: monitors.length,
      activeMonitors: monitors.filter((m: { status: string }) => m.status === 'ACTIVE').length,
      unreviewedHigh,
      totalRealChanges: changes.length,
      noiseSuppressed: totalNoiseCount,
    },
  };
}

export async function getMonitorDossierData(monitorId: string) {
  const { userId } = await auth();
  if (!userId) throw new Error('Unauthorized');

  const monitor = await prisma.vendorMonitor.findFirst({
    where: { id: monitorId, userId },
    include: {
      snapshots: {
        orderBy: { capturedAt: 'desc' },
        take: 10,
      },
      changes: {
        orderBy: { detectedAt: 'desc' },
        take: 25,
      },
    },
  });

  if (!monitor) return null;
  return monitor;
}

export async function createVendorMonitor(input: {
  vendor: string;
  name: string;
  url: string;
  category: MonitorCategory;
  cadence: MonitorCadence;
  minSeverity: string;
  webhookUrl?: string;
}) {
  const { userId } = await auth();
  if (!userId) throw new Error('Unauthorized');

  const validated = await validatePublicVendorUrl(input.url);
  if (!validated.ok) {
    throw new Error(validated.error);
  }

  if (input.webhookUrl && input.webhookUrl.trim()) {
    const whValidated = await validatePublicVendorUrl(input.webhookUrl.trim());
    if (!whValidated.ok) {
      throw new Error(`Invalid webhook URL: ${whValidated.error}`);
    }
  }

  const monitor = await prisma.vendorMonitor.create({
    data: {
      userId,
      vendor: input.vendor.trim(),
      name: input.name.trim(),
      url: validated.url.toString(),
      category: input.category,
      cadence: input.cadence,
      minSeverity: input.minSeverity || 'MEDIUM',
      webhookUrl: input.webhookUrl?.trim() || null,
    },
  });

  revalidatePath('/radar');
  return monitor;
}

export async function installVendorPack(packId: string) {
  const { userId } = await auth();
  if (!userId) throw new Error('Unauthorized');

  const pack = VENDOR_PACKS.find((p) => p.id === packId);
  if (!pack) {
    throw new Error('Vendor pack not found');
  }

  let installed = 0;
  for (const item of pack.items) {
    try {
      await prisma.vendorMonitor.upsert({
        where: { userId_url: { userId, url: item.url } },
        update: {},
        create: {
          userId,
          vendor: item.vendor,
          name: item.name,
          url: item.url,
          category: item.category,
          cadence: item.cadence,
          minSeverity: item.minSeverity,
        },
      });
      installed += 1;
    } catch {
      // skip duplicates cleanly
    }
  }

  revalidatePath('/radar');
  return { installed, packTitle: pack.title };
}

export async function triggerMonitorCheck(monitorId: string) {
  const { userId } = await auth();
  if (!userId) throw new Error('Unauthorized');

  const result = await runVendorMonitorCheck(monitorId, userId);
  revalidatePath('/radar');
  revalidatePath(`/radar/${monitorId}`);
  return result;
}

export async function toggleVendorMonitorStatus(monitorId: string) {
  const { userId } = await auth();
  if (!userId) throw new Error('Unauthorized');

  const existing = await prisma.vendorMonitor.findFirst({
    where: { id: monitorId, userId },
    select: { id: true, status: true },
  });
  if (!existing) throw new Error('Monitor not found');

  const nextStatus = existing.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
  await prisma.vendorMonitor.update({
    where: { id: existing.id },
    data: { status: nextStatus },
  });

  revalidatePath('/radar');
  revalidatePath(`/radar/${monitorId}`);
  return { status: nextStatus };
}

export async function deleteVendorMonitor(monitorId: string) {
  const { userId } = await auth();
  if (!userId) throw new Error('Unauthorized');

  await prisma.vendorMonitor.deleteMany({
    where: { id: monitorId, userId },
  });

  revalidatePath('/radar');
  return { ok: true };
}

export async function acknowledgeChangeEvent(changeId: string) {
  const { userId } = await auth();
  if (!userId) throw new Error('Unauthorized');

  const existing = await prisma.vendorChangeEvent.findFirst({
    where: { id: changeId, userId },
    select: { id: true, monitorId: true },
  });
  if (!existing) throw new Error('Change event not found');

  await prisma.vendorChangeEvent.update({
    where: { id: existing.id },
    data: {
      reviewedAt: new Date(),
      reviewedBy: userId,
    },
  });

  revalidatePath('/radar');
  revalidatePath(`/radar/${existing.monitorId}`);
  return { ok: true };
}

/**
 * Generates a realistic simulated change event on a monitor so teams can preview
 * the semantic diff dossier, severity badges, and boardroom PDF report immediately
 * without waiting weeks for a vendor to update their site.
 */
export async function simulateVendorChange(monitorId: string) {
  const { userId } = await auth();
  if (!userId) throw new Error('Unauthorized');

  const monitor = await prisma.vendorMonitor.findFirst({
    where: { id: monitorId, userId },
    include: { snapshots: { orderBy: { capturedAt: 'desc' }, take: 1 } },
  });
  if (!monitor) throw new Error('Monitor not found');

  let baseSnapshot = monitor.snapshots[0];
  if (!baseSnapshot) {
    const baseMd = [
      `# ${monitor.vendor} — ${monitor.name}`,
      '',
      '## Standard Plan',
      '- Price: $29/month per workspace',
      '- Rate Limit: 1,000 requests/minute',
      '- API v2 Webhooks: Supported with 90-day retention',
      '- Subprocessors: Amazon Web Services (US-East), Cloudflare',
    ].join('\n');

    baseSnapshot = await prisma.vendorSnapshot.create({
      data: {
        monitorId: monitor.id,
        userId,
        contentHash: hashNormalizedMarkdown(baseMd),
        markdown: baseMd,
        httpStatus: 200,
      },
    });
  }

  const nextMd = `${baseSnapshot.markdown}\n\n## Updated Policy (${new Date().toISOString().slice(0, 10)})\n- Pro Plan pricing increased from $29/mo to $49/mo per seat effective next billing cycle.\n- Legacy API v1 endpoints deprecated and scheduled for removal on 2027-03-01.\n- Added new EU data subprocessor: Hetzner Cloud GmbH (Germany).`;

  const nextSnapshot = await prisma.vendorSnapshot.create({
    data: {
      monitorId: monitor.id,
      userId,
      contentHash: hashNormalizedMarkdown(nextMd),
      markdown: nextMd,
      screenshot: baseSnapshot.screenshot,
      httpStatus: 200,
    },
  });

  const diff = computeLineDiff(baseSnapshot.markdown, nextMd);
  const triaged = await triageVendorDiff({
    vendor: monitor.vendor,
    monitorName: monitor.name,
    url: monitor.url,
    monitorCategory: monitor.category as MonitorCategory,
    diff,
  });

  const change = await prisma.vendorChangeEvent.create({
    data: {
      monitorId: monitor.id,
      userId,
      previousSnapshotId: baseSnapshot.id,
      currentSnapshotId: nextSnapshot.id,
      isNoise: false,
      severity: triaged.severity === 'NOISE' ? 'HIGH' : triaged.severity,
      category: triaged.category,
      headline: triaged.headline,
      summary: JSON.stringify(triaged.summaryBullets),
      recommendedAction: triaged.recommendedAction,
      diffExcerpt: diff.unifiedDiff,
      beforeQuote: triaged.beforeQuote || baseSnapshot.markdown.slice(0, 220),
      afterQuote:
        triaged.afterQuote ||
        'Pro Plan pricing increased from $29/mo to $49/mo per seat; legacy API v1 deprecated.',
    },
  });

  const now = new Date();
  await prisma.vendorMonitor.update({
    where: { id: monitor.id },
    data: {
      lastCheckedAt: now,
      lastChangedAt: now,
      lastStatus: 'CHANGED',
      lastHash: nextSnapshot.contentHash,
    },
  });

  revalidatePath('/radar');
  revalidatePath(`/radar/${monitor.id}`);
  return { changeId: change.id };
}
