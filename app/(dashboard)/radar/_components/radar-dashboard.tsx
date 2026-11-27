'use client';

import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import {
  CheckCircle2Icon,
  ChevronRightIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FilterIcon,
  Loader2Icon,
  PackagePlusIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  RadarIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
  SparklesIcon,
  Trash2Icon,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

import {
  acknowledgeChangeEvent,
  createVendorMonitor,
  deleteVendorMonitor,
  getRadarDashboardData,
  installVendorPack,
  simulateVendorChange,
  toggleVendorMonitorStatus,
  triggerMonitorCheck,
} from '@/actions/radar/manage-monitors';
import {
  VENDOR_PACKS,
  type MonitorCadence,
  type MonitorCategory,
} from '@/lib/radar/vendor-packs';
import { cn } from '@/lib/utils';

type RadarData = Awaited<ReturnType<typeof getRadarDashboardData>>;
type RadarMonitorItem = RadarData['monitors'][number];
type RadarChangeItem = RadarData['changes'][number];

function parseBullets(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [raw];
  } catch {
    return raw ? [raw] : [];
  }
}

function severityBadgeClass(severity: string): string {
  switch (severity) {
    case 'CRITICAL':
      return 'bg-red-500/15 text-red-600 dark:text-red-400 border-red-500/40';
    case 'HIGH':
      return 'bg-orange-500/15 text-orange-600 dark:text-orange-400 border-orange-500/40';
    case 'MEDIUM':
      return 'bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/40';
    case 'LOW':
      return 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/40';
    default:
      return 'bg-muted text-muted-foreground';
  }
}

export default function RadarDashboard({ initialData }: { initialData: RadarData }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [severityFilter, setSeverityFilter] = useState<string>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [addOpen, setAddOpen] = useState(false);

  // Add Monitor form state
  const [vendor, setVendor] = useState('');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [category, setCategory] = useState<MonitorCategory>('PRICING');
  const [cadence, setCadence] = useState<MonitorCadence>('DAILY');
  const [minSeverity, setMinSeverity] = useState('MEDIUM');
  const [webhookUrl, setWebhookUrl] = useState('');

  const filteredChanges = useMemo(() => {
    return initialData.changes.filter((c: RadarChangeItem) => {
      if (severityFilter !== 'ALL' && c.severity !== severityFilter) return false;
      if (categoryFilter !== 'ALL' && c.category !== categoryFilter) return false;
      return true;
    });
  }, [initialData.changes, severityFilter, categoryFilter]);

  const handleInstallPack = (packId: string) => {
    setBusyId(`pack-${packId}`);
    toast.loading('Installing vendor pack...', { id: 'radar-pack' });
    startTransition(async () => {
      try {
        const res = await installVendorPack(packId);
        toast.success(`Installed ${res.installed} monitors from ${res.packTitle}`, { id: 'radar-pack' });
        router.refresh();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to install pack', { id: 'radar-pack' });
      } finally {
        setBusyId(null);
      }
    });
  };

  const handleCreateMonitor = (e: React.FormEvent) => {
    e.preventDefault();
    if (!vendor.trim() || !name.trim() || !url.trim()) {
      toast.error('Vendor, Monitor Name, and URL are required');
      return;
    }
    setBusyId('create-monitor');
    toast.loading('Adding vendor monitor...', { id: 'create-mon' });
    startTransition(async () => {
      try {
        await createVendorMonitor({
          vendor,
          name,
          url,
          category,
          cadence,
          minSeverity,
          webhookUrl: webhookUrl || undefined,
        });
        toast.success('Vendor monitor added', { id: 'create-mon' });
        setVendor('');
        setName('');
        setUrl('');
        setWebhookUrl('');
        setAddOpen(false);
        router.refresh();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to add monitor', { id: 'create-mon' });
      } finally {
        setBusyId(null);
      }
    });
  };

  const handleCheckNow = (monitorId: string, monitorName: string) => {
    setBusyId(`check-${monitorId}`);
    toast.loading(`Checking ${monitorName} with Playwright...`, { id: `check-${monitorId}` });
    startTransition(async () => {
      try {
        const res = await triggerMonitorCheck(monitorId);
        const label =
          res.outcome === 'BASELINE'
            ? 'Baseline snapshot captured'
            : res.outcome === 'UNCHANGED'
              ? 'Verified unchanged ($0 AI cost)'
              : res.outcome === 'NOISE_SUPPRESSED'
                ? 'Minor noise suppressed automatically'
                : `Change detected (${res.severity})`;
        toast.success(`${monitorName}: ${label}`, { id: `check-${monitorId}` });
        router.refresh();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Live check failed', { id: `check-${monitorId}` });
      } finally {
        setBusyId(null);
      }
    });
  };

  const handleSimulateChange = (monitorId: string, monitorName: string) => {
    setBusyId(`sim-${monitorId}`);
    toast.loading(`Simulating vendor change on ${monitorName}...`, { id: `sim-${monitorId}` });
    startTransition(async () => {
      try {
        await simulateVendorChange(monitorId);
        toast.success('Simulated change triaged — ready for dossier & PDF export!', { id: `sim-${monitorId}` });
        router.refresh();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Simulation failed', { id: `sim-${monitorId}` });
      } finally {
        setBusyId(null);
      }
    });
  };

  const handleSignOff = (changeId: string) => {
    setBusyId(`ack-${changeId}`);
    startTransition(async () => {
      try {
        await acknowledgeChangeEvent(changeId);
        toast.success('Change signed off for compliance audit trail');
        router.refresh();
      } catch {
        toast.error('Failed to sign off change');
      } finally {
        setBusyId(null);
      }
    });
  };

  return (
    <div className="space-y-6 pb-10">
      {/* Executive Masthead */}
      <div className="rounded-xl border bg-gradient-to-br from-slate-950 via-slate-900 to-emerald-950 text-slate-50 p-6 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-xs uppercase tracking-widest text-emerald-400 font-semibold">
              <RadarIcon size={15} />
              <span>Vendor Change Intelligence &amp; Audit Radar</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
              Pricing, API &amp; Compliance Change Radar
            </h1>
            <p className="text-sm text-slate-300 max-w-2xl">
              Track vendor pricing tiers, API deprecations, Terms of Service, and SOC2 subprocessors with noise-filtered semantic diffs and boardroom-ready PDF audit dossiers.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a href="/api/radar/reports/pdf" target="_blank" rel="noreferrer">
              <Button className="gap-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold">
                <DownloadIcon size={16} />
                Executive PDF Brief
              </Button>
            </a>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="secondary" className="gap-1.5">
                  <FileTextIcon size={15} />
                  Export
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem asChild>
                  <a href="/api/radar/reports/pdf?format=html" target="_blank" rel="noreferrer" className="gap-2">
                    <ExternalLinkIcon size={14} />
                    Preview HTML Brief
                  </a>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <a href="/api/radar/reports/export?format=markdown" className="gap-2">
                    <FileTextIcon size={14} />
                    Download Markdown / Notion Brief
                  </a>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <a href="/api/radar/reports/export?format=csv" className="gap-2">
                    <FileSpreadsheetIcon size={14} />
                    Download CSV Ledger
                  </a>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <Dialog open={addOpen} onOpenChange={setAddOpen}>
              <DialogTrigger asChild>
                <Button variant="outline" className="gap-1.5 bg-white/10 border-white/20 text-white hover:bg-white/20">
                  <PlusIcon size={15} />
                  Add Monitor
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-lg">
                <DialogHeader>
                  <DialogTitle>Add Vendor Page Monitor</DialogTitle>
                  <DialogDescription>
                    Monitor any public pricing, changelog, Terms of Service, or subprocessor URL for semantic changes.
                  </DialogDescription>
                </DialogHeader>
                <form className="space-y-4" onSubmit={handleCreateMonitor}>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label>Vendor</Label>
                      <Input
                        placeholder="e.g. Stripe"
                        value={vendor}
                        onChange={(e) => setVendor(e.target.value)}
                        required
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Monitor Name</Label>
                      <Input
                        placeholder="e.g. Stripe — Pricing"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        required
                      />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Target URL</Label>
                    <Input
                      type="url"
                      placeholder="https://stripe.com/pricing"
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      required
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div className="space-y-1.5">
                      <Label>Category</Label>
                      <Select value={category} onValueChange={(v) => setCategory(v as MonitorCategory)}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="PRICING">Pricing</SelectItem>
                          <SelectItem value="CHANGELOG">API / Changelog</SelectItem>
                          <SelectItem value="LEGAL_TOS">Legal / ToS</SelectItem>
                          <SelectItem value="SUBPROCESSOR">Subprocessors</SelectItem>
                          <SelectItem value="DOCS">Docs</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label>Cadence</Label>
                      <Select value={cadence} onValueChange={(v) => setCadence(v as MonitorCadence)}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="HOURLY">Hourly</SelectItem>
                          <SelectItem value="DAILY">Daily</SelectItem>
                          <SelectItem value="WEEKLY">Weekly</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label>Alert Threshold</Label>
                      <Select value={minSeverity} onValueChange={setMinSeverity}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="CRITICAL">Critical Only</SelectItem>
                          <SelectItem value="HIGH">High+</SelectItem>
                          <SelectItem value="MEDIUM">Medium+</SelectItem>
                          <SelectItem value="LOW">All Real Changes</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Slack / Discord / Webhook URL (optional)</Label>
                    <Input
                      type="url"
                      placeholder="https://hooks.slack.com/services/..."
                      value={webhookUrl}
                      onChange={(e) => setWebhookUrl(e.target.value)}
                    />
                  </div>
                  <Button type="submit" className="w-full" disabled={busyId === 'create-monitor'}>
                    {busyId === 'create-monitor' ? 'Adding...' : 'Create Vendor Monitor'}
                  </Button>
                </form>
              </DialogContent>
            </Dialog>
          </div>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="Active Monitors"
          value={initialData.stats.activeMonitors}
          sub={`${initialData.stats.totalMonitors} total configured`}
        />
        <KpiCard
          label="Unreviewed Critical / High"
          value={initialData.stats.unreviewedHigh}
          sub="Requires leadership or SOC2 sign-off"
          accent={initialData.stats.unreviewedHigh > 0 ? 'danger' : 'emerald'}
        />
        <KpiCard
          label="Actionable Changes"
          value={initialData.stats.totalRealChanges}
          sub="Verified semantic diffs"
        />
        <KpiCard
          label="Noise Suppressed"
          value={initialData.stats.noiseSuppressed}
          sub="Dates, banners & fluff filtered out"
          accent="emerald"
        />
      </div>

      {/* Main Tabs */}
      <Tabs defaultValue={initialData.monitors.length === 0 ? 'packs' : 'feed'} className="space-y-4">
        <TabsList>
          <TabsTrigger value="feed" className="gap-1.5">
            <ShieldAlertIcon size={14} />
            Intelligence Feed ({initialData.changes.length})
          </TabsTrigger>
          <TabsTrigger value="monitors" className="gap-1.5">
            <RadarIcon size={14} />
            Monitors ({initialData.monitors.length})
          </TabsTrigger>
          <TabsTrigger value="packs" className="gap-1.5">
            <PackagePlusIcon size={14} />
            1-Click Vendor Packs
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Intelligence Feed */}
        <TabsContent value="feed" className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <FilterIcon size={14} />
              Filters:
            </div>
            <Select value={severityFilter} onValueChange={setSeverityFilter}>
              <SelectTrigger className="w-40 h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Severities</SelectItem>
                <SelectItem value="CRITICAL">Critical</SelectItem>
                <SelectItem value="HIGH">High</SelectItem>
                <SelectItem value="MEDIUM">Medium</SelectItem>
                <SelectItem value="LOW">Low</SelectItem>
              </SelectContent>
            </Select>
            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger className="w-44 h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Categories</SelectItem>
                <SelectItem value="BREAKING_API">Breaking API</SelectItem>
                <SelectItem value="PRICING">Pricing</SelectItem>
                <SelectItem value="LEGAL_TOS">Legal / ToS</SelectItem>
                <SelectItem value="SUBPROCESSOR">Subprocessors</SelectItem>
                <SelectItem value="FEATURE">Feature</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {filteredChanges.length === 0 ? (
            <Card className="p-8 text-center space-y-3">
              <SparklesIcon className="mx-auto h-8 w-8 text-emerald-500" />
              <div className="space-y-1">
                <p className="font-semibold">No actionable vendor changes yet</p>
                <p className="text-sm text-muted-foreground max-w-md mx-auto">
                  Install a Vendor Pack, run a live check on any monitor, or click &ldquo;Simulate Change&rdquo; on a monitor to preview the full Semantic Diff Dossier and Executive PDF report.
                </p>
              </div>
            </Card>
          ) : (
            <div className="space-y-4">
              {filteredChanges.map((change: RadarChangeItem) => {
                const bullets = parseBullets(change.summary);
                return (
                  <Card key={change.id} className="overflow-hidden border-l-4 border-l-primary">
                    <CardHeader className="pb-3">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant="outline" className={cn('font-bold', severityBadgeClass(change.severity))}>
                              {change.severity}
                            </Badge>
                            <Badge variant="secondary">{change.category.replace('_', ' ')}</Badge>
                            <span className="text-xs font-semibold text-foreground">{change.monitor.vendor}</span>
                            <span className="text-xs text-muted-foreground">
                              · {formatDistanceToNow(new Date(change.detectedAt), { addSuffix: true })}
                            </span>
                            {change.reviewedAt && (
                              <Badge className="gap-1 bg-emerald-600 text-white">
                                <CheckCircle2Icon size={11} />
                                Signed Off
                              </Badge>
                            )}
                          </div>
                          <CardTitle className="text-lg">{change.headline}</CardTitle>
                          <CardDescription className="text-xs">
                            {change.monitor.name} · {change.monitor.url}
                          </CardDescription>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <a href={`/api/radar/reports/pdf?changeId=${change.id}`} target="_blank" rel="noreferrer">
                            <Button size="sm" variant="outline" className="gap-1.5">
                              <DownloadIcon size={13} />
                              Audit PDF
                            </Button>
                          </a>
                          <Link href={`/radar/${change.monitorId}`}>
                            <Button size="sm" variant="secondary" className="gap-1">
                              Dossier
                              <ChevronRightIcon size={14} />
                            </Button>
                          </Link>
                          {!change.reviewedAt && (
                            <Button
                              size="sm"
                              disabled={busyId === `ack-${change.id}` || isPending}
                              onClick={() => handleSignOff(change.id)}
                            >
                              Sign Off
                            </Button>
                          )}
                        </div>
                      </div>
                    </CardHeader>

                    <CardContent className="space-y-3 pt-0">
                      <ul className="list-disc pl-5 text-sm space-y-1">
                        {bullets.map((b, i) => (
                          <li key={i}>{b}</li>
                        ))}
                      </ul>

                      {change.recommendedAction && (
                        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs">
                          <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                            Recommended Action:{' '}
                          </span>
                          <span>{change.recommendedAction}</span>
                        </div>
                      )}

                      <pre className="rounded-md bg-slate-950 text-slate-200 p-3 text-xs font-mono overflow-x-auto max-h-40">
                        {change.diffExcerpt.split('\n').slice(0, 12).join('\n')}
                      </pre>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>

        {/* Tab 2: Configured Monitors */}
        <TabsContent value="monitors" className="space-y-3">
          {initialData.monitors.length === 0 ? (
            <Card className="p-8 text-center space-y-2">
              <p className="font-semibold">No monitors configured yet</p>
              <p className="text-sm text-muted-foreground">
                Start with a 1-Click Vendor Pack or add any custom vendor URL above.
              </p>
            </Card>
          ) : (
            initialData.monitors.map((monitor: RadarMonitorItem) => (
              <Card key={monitor.id} className="p-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link href={`/radar/${monitor.id}`} className="font-bold hover:underline">
                        {monitor.name}
                      </Link>
                      <Badge variant="outline">{monitor.category}</Badge>
                      <Badge variant="secondary">{monitor.cadence}</Badge>
                      <Badge
                        variant="outline"
                        className={cn(
                          monitor.lastStatus === 'CHANGED' && 'border-orange-500 text-orange-500',
                          monitor.lastStatus === 'UNCHANGED' && 'border-emerald-500 text-emerald-500',
                          monitor.lastStatus === 'ERROR' && 'border-red-500 text-red-500'
                        )}
                      >
                        {monitor.lastStatus || 'NEVER CHECKED'}
                      </Badge>
                      {monitor.status === 'PAUSED' && <Badge variant="destructive">PAUSED</Badge>}
                    </div>
                    <p className="text-xs text-muted-foreground truncate">{monitor.url}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {monitor.lastCheckedAt
                        ? `Last verified ${formatDistanceToNow(new Date(monitor.lastCheckedAt), { addSuffix: true })}`
                        : 'Pending initial baseline capture'}
                      {monitor.lastHash ? ` · SHA-256 ${monitor.lastHash.slice(0, 12)}` : ''}
                      {` · ${monitor._count.snapshots} snapshot(s)`}
                    </p>
                    {monitor.lastError && (
                      <p className="text-xs text-destructive">Last error: {monitor.lastError}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Button
                      size="sm"
                      variant="default"
                      className="gap-1.5"
                      disabled={busyId === `check-${monitor.id}`}
                      onClick={() => handleCheckNow(monitor.id, monitor.name)}
                    >
                      {busyId === `check-${monitor.id}` ? (
                        <Loader2Icon size={13} className="animate-spin" />
                      ) : (
                        <RefreshCwIcon size={13} />
                      )}
                      Check Live
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="gap-1.5"
                      disabled={busyId === `sim-${monitor.id}`}
                      onClick={() => handleSimulateChange(monitor.id, monitor.name)}
                    >
                      <SparklesIcon size={13} className="text-amber-500" />
                      Simulate Change
                    </Button>
                    <Link href={`/radar/${monitor.id}`}>
                      <Button size="sm" variant="secondary">
                        Dossier
                      </Button>
                    </Link>
                    <Button
                      size="icon"
                      variant="ghost"
                      title={monitor.status === 'ACTIVE' ? 'Pause' : 'Resume'}
                      onClick={() =>
                        startTransition(async () => {
                          await toggleVendorMonitorStatus(monitor.id);
                          router.refresh();
                        })
                      }
                    >
                      {monitor.status === 'ACTIVE' ? <PauseIcon size={14} /> : <PlayIcon size={14} />}
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="text-destructive"
                      title="Delete monitor"
                      onClick={() =>
                        startTransition(async () => {
                          await deleteVendorMonitor(monitor.id);
                          toast.success('Monitor deleted');
                          router.refresh();
                        })
                      }
                    >
                      <Trash2Icon size={14} />
                    </Button>
                  </div>
                </div>
              </Card>
            ))
          )}
        </TabsContent>

        {/* Tab 3: 1-Click Vendor Packs */}
        <TabsContent value="packs">
          <div className="grid md:grid-cols-2 gap-4">
            {VENDOR_PACKS.map((pack) => (
              <Card key={pack.id} className="flex flex-col justify-between">
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="secondary">{pack.badge}</Badge>
                    <span className="text-xs text-muted-foreground">{pack.items.length} endpoints</span>
                  </div>
                  <CardTitle className="text-lg pt-1">{pack.title}</CardTitle>
                  <CardDescription>{pack.subtitle}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-1.5">
                    {pack.items.map((item) => (
                      <div
                        key={item.url}
                        className="flex items-center justify-between text-xs rounded border px-2.5 py-1.5 bg-muted/30"
                      >
                        <span className="font-medium truncate">{item.name}</span>
                        <Badge variant="outline" className="text-[10px] shrink-0">
                          {item.category}
                        </Badge>
                      </div>
                    ))}
                  </div>
                  <Button
                    className="w-full gap-2"
                    disabled={busyId === `pack-${pack.id}`}
                    onClick={() => handleInstallPack(pack.id)}
                  >
                    {busyId === `pack-${pack.id}` ? (
                      <Loader2Icon size={14} className="animate-spin" />
                    ) : (
                      <PackagePlusIcon size={14} />
                    )}
                    Install Pack ({pack.items.length} Monitors)
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}

function KpiCard({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: number;
  sub: string;
  accent?: 'danger' | 'emerald';
}) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardDescription className="text-xs uppercase tracking-wider font-semibold">{label}</CardDescription>
        <CardTitle
          className={cn(
            'text-3xl font-extrabold',
            accent === 'danger' && 'text-red-500',
            accent === 'emerald' && 'text-emerald-500'
          )}
        >
          {value}
        </CardTitle>
      </CardHeader>
      <CardContent className="text-xs text-muted-foreground">{sub}</CardContent>
    </Card>
  );
}
