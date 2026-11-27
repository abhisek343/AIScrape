import { NextRequest } from 'next/server';
import { auth } from '@clerk/nextjs/server';

import prisma from '@/lib/prisma';
import {
  parseSummaryBullets,
  renderChangeDossierHtml,
  renderExecutiveDigestHtml,
  renderHtmlToPdfBuffer,
} from '@/lib/radar/report-generator';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const { userId } = await auth();
  if (!userId) {
    return new Response('Unauthorized', { status: 401 });
  }

  const changeId = request.nextUrl.searchParams.get('changeId');
  const inline = request.nextUrl.searchParams.get('inline') === '1';
  const format = request.nextUrl.searchParams.get('format') || 'pdf';
  const now = new Date();

  let html: string;
  let filename: string;

  if (changeId) {
    const change = await prisma.vendorChangeEvent.findFirst({
      where: { id: changeId, userId },
      include: {
        monitor: true,
      },
    });
    if (!change) {
      return new Response('Change event not found', { status: 404 });
    }

    const [prevSnap, currSnap] = await Promise.all([
      change.previousSnapshotId
        ? prisma.vendorSnapshot.findFirst({
            where: { id: change.previousSnapshotId, userId },
            select: { contentHash: true, screenshot: true },
          })
        : Promise.resolve(null),
      prisma.vendorSnapshot.findFirst({
        where: { id: change.currentSnapshotId, userId },
        select: { contentHash: true, screenshot: true },
      }),
    ]);

    html = renderChangeDossierHtml(
      {
        id: change.id,
        vendor: change.monitor.vendor,
        monitorName: change.monitor.name,
        monitorUrl: change.monitor.url,
        severity: change.severity,
        category: change.category,
        headline: change.headline,
        summaryBullets: parseSummaryBullets(change.summary),
        recommendedAction: change.recommendedAction,
        diffExcerpt: change.diffExcerpt,
        beforeQuote: change.beforeQuote,
        afterQuote: change.afterQuote,
        detectedAt: change.detectedAt,
        reviewedAt: change.reviewedAt,
        reviewedBy: change.reviewedBy,
        beforeHash: prevSnap?.contentHash,
        afterHash: currSnap?.contentHash,
        beforeScreenshot: prevSnap?.screenshot,
        afterScreenshot: currSnap?.screenshot,
      },
      now,
    );

    const slug = change.monitor.vendor.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    filename = `aiscrape-dossier-${slug}-${change.detectedAt.toISOString().slice(0, 10)}.pdf`;
  } else {
    const [monitors, changes, noiseCount] = await Promise.all([
      prisma.vendorMonitor.findMany({
        where: { userId },
        orderBy: [{ vendor: 'asc' }, { name: 'asc' }],
      }),
      prisma.vendorChangeEvent.findMany({
        where: { userId, isNoise: false },
        orderBy: { detectedAt: 'desc' },
        take: 30,
        include: { monitor: true },
      }),
      prisma.vendorChangeEvent.count({
        where: { userId, isNoise: true },
      }),
    ]);

    html = renderExecutiveDigestHtml({
      generatedAt: now,
      monitors,
      changes: changes.map(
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
      })),
      noiseSuppressedCount: noiseCount,
    });

    filename = `aiscrape-executive-brief-${now.toISOString().slice(0, 10)}.pdf`;
  }

  if (format === 'html') {
    return new Response(html, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
      },
    });
  }

  try {
    const pdfBuffer = await renderHtmlToPdfBuffer(html);
    return new Response(new Uint8Array(pdfBuffer), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    console.error('PDF generation failed:', error);
    return new Response(
      `PDF rendering failed: ${error instanceof Error ? error.message : String(error)}`,
      { status: 500 },
    );
  }
}
