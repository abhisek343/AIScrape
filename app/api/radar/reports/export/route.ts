import { NextRequest } from 'next/server';
import { auth } from '@clerk/nextjs/server';

import prisma from '@/lib/prisma';
import {
  buildCsvExport,
  buildMarkdownBrief,
  parseSummaryBullets,
} from '@/lib/radar/report-generator';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const { userId } = await auth();
  if (!userId) {
    return new Response('Unauthorized', { status: 401 });
  }

  const format = (request.nextUrl.searchParams.get('format') || 'markdown').toLowerCase();
  const now = new Date();
  const dateTag = now.toISOString().slice(0, 10);

  const [monitorsCount, rawChanges] = await Promise.all([
    prisma.vendorMonitor.count({ where: { userId } }),
    prisma.vendorChangeEvent.findMany({
      where: { userId, isNoise: false },
      orderBy: { detectedAt: 'desc' },
      take: 100,
      include: { monitor: true },
    }),
  ]);

  const changes = rawChanges.map(
    (c: {
      id: string;
      severity: string;
      category: string;
      headline: string;
      summary: string;
      recommendedAction: string | null;
      diffExcerpt: string;
      beforeQuote: string | null;
      afterQuote: string | null;
      detectedAt: Date;
      reviewedAt: Date | null;
      reviewedBy: string | null;
      monitor: { vendor: string; name: string; url: string };
    }) => ({
    id: c.id,
    vendor: c.monitor.vendor,
    monitorName: c.monitor.name,
    monitorUrl: c.monitor.url,
    severity: c.severity,
    category: c.category,
    headline: c.headline,
    summaryBullets: parseSummaryBullets(c.summary),
    recommendedAction: c.recommendedAction,
    diffExcerpt: c.diffExcerpt,
    beforeQuote: c.beforeQuote,
    afterQuote: c.afterQuote,
    detectedAt: c.detectedAt,
    reviewedAt: c.reviewedAt,
    reviewedBy: c.reviewedBy,
  }));

  if (format === 'csv') {
    const csv = buildCsvExport(changes);
    return new Response(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="aiscrape-vendor-changes-${dateTag}.csv"`,
      },
    });
  }

  const md = buildMarkdownBrief({
    generatedAt: now,
    changes,
    monitorsCount,
  });
  return new Response(md, {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Disposition': `attachment; filename="aiscrape-vendor-brief-${dateTag}.md"`,
    },
  });
}
