'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import {
  ArrowLeftIcon,
  CameraIcon,
  CheckCircle2Icon,
  DownloadIcon,
  ExternalLinkIcon,
  Loader2Icon,
  RefreshCwIcon,
  SparklesIcon,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { VendorChangeEvent, VendorSnapshot } from '@prisma/client';
import {
  acknowledgeChangeEvent,
  getMonitorDossierData,
  simulateVendorChange,
  triggerMonitorCheck,
} from '@/actions/radar/manage-monitors';
import { cn } from '@/lib/utils';

type MonitorDossierType = NonNullable<Awaited<ReturnType<typeof getMonitorDossierData>>>;

function parseBullets(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [raw];
  } catch {
    return raw ? [raw] : [];
  }
}

export default function MonitorDossier({ monitor }: { monitor: MonitorDossierType }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const latestSnap = monitor.snapshots[0] ?? null;
  const prevSnap = monitor.snapshots[1] ?? null;

  const runLiveCheck = () => {
    setBusyAction('check');
    toast.loading(`Capturing live snapshot for ${monitor.name}...`, { id: 'dossier-check' });
    startTransition(async () => {
      try {
        const res = await triggerMonitorCheck(monitor.id);
        toast.success(`Check finished: ${res.outcome}`, { id: 'dossier-check' });
        router.refresh();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Check failed', { id: 'dossier-check' });
      } finally {
        setBusyAction(null);
      }
    });
  };

  const runSimulation = () => {
    setBusyAction('sim');
    toast.loading('Simulating change event...', { id: 'dossier-sim' });
    startTransition(async () => {
      try {
        await simulateVendorChange(monitor.id);
        toast.success('Simulated change recorded', { id: 'dossier-sim' });
        router.refresh();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Simulation failed', { id: 'dossier-sim' });
      } finally {
        setBusyAction(null);
      }
    });
  };

  return (
    <div className="space-y-6 pb-10">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <Link
            href="/radar"
            className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
          >
            <ArrowLeftIcon size={13} />
            Back to Vendor Change Radar
          </Link>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            {monitor.name}
            <Badge variant="outline">{monitor.category}</Badge>
          </h1>
          <a
            href={monitor.url}
            target="_blank"
            rel="noreferrer"
            className="text-xs text-primary hover:underline inline-flex items-center gap-1"
          >
            {monitor.url}
            <ExternalLinkIcon size={12} />
          </a>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={runLiveCheck} disabled={busyAction === 'check' || isPending} className="gap-1.5">
            {busyAction === 'check' ? <Loader2Icon size={14} className="animate-spin" /> : <RefreshCwIcon size={14} />}
            Check Live
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={runSimulation}
            disabled={busyAction === 'sim' || isPending}
            className="gap-1.5"
          >
            <SparklesIcon size={14} className="text-amber-500" />
            Simulate Change
          </Button>
          <a href="/api/radar/reports/pdf" target="_blank" rel="noreferrer">
            <Button size="sm" variant="secondary" className="gap-1.5">
              <DownloadIcon size={14} />
              Executive PDF
            </Button>
          </a>
        </div>
      </div>

      {/* Visual Proof Comparison */}
      {(prevSnap?.screenshot || latestSnap?.screenshot) && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <CameraIcon size={16} />
              Visual Proof Captures
            </CardTitle>
            <CardDescription className="text-xs">
              Side-by-side Playwright viewport captures archived for audit verification
            </CardDescription>
          </CardHeader>
          <CardContent className="grid md:grid-cols-2 gap-4">
            {prevSnap?.screenshot && (
              <div className="rounded-lg border overflow-hidden">
                <div className="px-3 py-1.5 text-xs font-semibold bg-muted border-b">
                  Previous Snapshot ({formatDistanceToNow(new Date(prevSnap.capturedAt), { addSuffix: true })})
                </div>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={prevSnap.screenshot} alt="Previous snapshot" className="w-full h-auto" />
              </div>
            )}
            {latestSnap?.screenshot && (
              <div className="rounded-lg border overflow-hidden">
                <div className="px-3 py-1.5 text-xs font-semibold bg-muted border-b">
                  Latest Snapshot ({formatDistanceToNow(new Date(latestSnap.capturedAt), { addSuffix: true })})
                </div>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={latestSnap.screenshot} alt="Latest snapshot" className="w-full h-auto" />
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Change Dossiers */}
      <div className="space-y-4">
        <h2 className="text-lg font-bold">Detected Change Dossiers ({monitor.changes.length})</h2>
        {monitor.changes.length === 0 ? (
          <Card className="p-6 text-sm text-muted-foreground">
            No changes recorded yet for this monitor. Click &ldquo;Check Live&rdquo; to establish a baseline or &ldquo;Simulate Change&rdquo; to preview a full Audit Dossier PDF.
          </Card>
        ) : (
          monitor.changes.map((change: VendorChangeEvent) => (
            <Card key={change.id}>
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Badge
                        variant="outline"
                        className={cn(
                          change.severity === 'CRITICAL' && 'border-red-500 text-red-500',
                          change.severity === 'HIGH' && 'border-orange-500 text-orange-500',
                          change.severity === 'MEDIUM' && 'border-blue-500 text-blue-500'
                        )}
                      >
                        {change.severity}
                      </Badge>
                      <Badge variant="secondary">{change.category}</Badge>
                      {change.isNoise && <Badge variant="outline">NOISE SUPPRESSED</Badge>}
                      {change.reviewedAt && (
                        <Badge className="gap-1 bg-emerald-600 text-white">
                          <CheckCircle2Icon size={11} />
                          Signed Off
                        </Badge>
                      )}
                    </div>
                    <CardTitle className="text-base">{change.headline}</CardTitle>
                    <CardDescription className="text-xs">
                      Detected {new Date(change.detectedAt).toUTCString()}
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-2">
                    <a href={`/api/radar/reports/pdf?changeId=${change.id}`} target="_blank" rel="noreferrer">
                      <Button size="sm" variant="outline" className="gap-1.5">
                        <DownloadIcon size={13} />
                        Download Audit Dossier PDF
                      </Button>
                    </a>
                    {!change.reviewedAt && (
                      <Button
                        size="sm"
                        onClick={() =>
                          startTransition(async () => {
                            await acknowledgeChangeEvent(change.id);
                            toast.success('Signed off');
                            router.refresh();
                          })
                        }
                      >
                        Sign Off
                      </Button>
                    )}
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <ul className="list-disc pl-5 text-sm space-y-1">
                  {parseBullets(change.summary).map((b, idx) => (
                    <li key={idx}>{b}</li>
                  ))}
                </ul>

                {(change.beforeQuote || change.afterQuote) && (
                  <div className="grid md:grid-cols-2 gap-3 text-xs">
                    <div className="rounded border border-red-500/30 bg-red-500/5 p-3">
                      <p className="font-semibold text-red-500 mb-1">BEFORE</p>
                      <p>{change.beforeQuote || '(Added content)'}</p>
                    </div>
                    <div className="rounded border border-emerald-500/30 bg-emerald-500/5 p-3">
                      <p className="font-semibold text-emerald-500 mb-1">AFTER</p>
                      <p>{change.afterQuote || '(Removed content)'}</p>
                    </div>
                  </div>
                )}

                <pre className="rounded-md bg-slate-950 text-slate-200 p-3 text-xs font-mono overflow-x-auto max-h-60">
                  {change.diffExcerpt}
                </pre>
              </CardContent>
            </Card>
          ))
        )}
      </div>

      {/* Snapshot Verification Ledger */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Snapshot Verification Ledger</CardTitle>
          <CardDescription className="text-xs">
            Cryptographic SHA-256 history of every captured Markdown snapshot
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Captured At</TableHead>
                <TableHead>HTTP</TableHead>
                <TableHead>SHA-256 Digest</TableHead>
                <TableHead>Size</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {monitor.snapshots.map((snap: VendorSnapshot) => (
                <TableRow key={snap.id}>
                  <TableCell className="text-xs">{new Date(snap.capturedAt).toUTCString()}</TableCell>
                  <TableCell className="text-xs">{snap.httpStatus ?? '—'}</TableCell>
                  <TableCell className="font-mono text-xs">{snap.contentHash.slice(0, 24)}…</TableCell>
                  <TableCell className="text-xs">{snap.markdown.length.toLocaleString()} chars</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
