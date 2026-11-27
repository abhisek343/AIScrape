'use client';

import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatDistanceToNow } from 'date-fns';
import { ExecutionLog, ExecutionPhase } from '@prisma/client';
import { toast } from 'sonner';
import {
  CalendarIcon,
  CameraIcon,
  CheckCircle2Icon,
  CircleDashedIcon,
  ClockIcon,
  CoinsIcon,
  FlameIcon,
  Loader2Icon,
  LucideIcon,
  RadioIcon,
  SparklesIcon,
  WorkflowIcon,
  XIcon,
} from 'lucide-react';

import { Separator } from '@/components/ui/separator';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import PhaseStatusBadge from '@/app/workflow/runs/[workflowId]/[executionId]/_components/phase-status-badge';
import ReactCountUpWrapper from '@/components/react-count-up-wrapper';

import { getWorkflowExecutionWithPhases } from '@/actions/workflows/get-workflow-execution-with-phases';
import { getWorkflowPhaseDetails } from '@/actions/workflows/get-workflow-phase-details';
import { applyHealedSelector } from '@/actions/workflows/apply-healed-selector';
import { cn } from '@/lib/utils';
import { datesToDurationString } from '@/lib/helper/dates';
import { getPhasesTotalCost } from '@/lib/helper/phases';
import { ExecutionPhaseStatus, WorkflowExecutionStatus } from '@/types/workflow';
import type { ChaosFaultConfig, HealEventMetadata } from '@/types/executor';
import { LogLevel } from '@/types/log';

type ExecutionData = Awaited<ReturnType<typeof getWorkflowExecutionWithPhases>>;

type LiveLogLine = {
  id: string;
  phaseId: string;
  level: LogLevel;
  message: string;
  timestamp: string;
};

type FilmstripFrame = {
  phaseId: string;
  name: string;
  screenshot: string;
};

function parseHealMetadata(raw: string | null | undefined): HealEventMetadata | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as HealEventMetadata;
  } catch {
    return null;
  }
}

function parseChaosFaults(raw: string | null | undefined): ChaosFaultConfig | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as ChaosFaultConfig;
  } catch {
    return null;
  }
}

export default function ExecutionViewer({ initialData }: { initialData: ExecutionData }) {
  const queryClient = useQueryClient();
  const [selectedPhase, setSelectedPhase] = useState<string | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [liveLogs, setLiveLogs] = useState<LiveLogLine[]>([]);
  const [liveFrames, setLiveFrames] = useState<Record<string, FilmstripFrame>>({});
  const [liveHeals, setLiveHeals] = useState<Record<string, HealEventMetadata>>({});
  const [lightboxFrame, setLightboxFrame] = useState<FilmstripFrame | null>(null);

  const executionId = initialData?.id;

  const query = useQuery({
    queryKey: ['execution', executionId],
    initialData,
    queryFn: () => getWorkflowExecutionWithPhases(executionId!),
    // Only poll as a fallback when SSE is disconnected and execution is active
    refetchInterval: (q) => {
      const status = q.state.data?.status;
      const active =
        status === WorkflowExecutionStatus.RUNNING || status === WorkflowExecutionStatus.PENDING;
      return active && !sseConnected ? 1500 : false;
    },
  });

  const isRunning =
    query.data?.status === WorkflowExecutionStatus.RUNNING ||
    query.data?.status === WorkflowExecutionStatus.PENDING;

  const isLiveSse = isRunning && sseConnected;

  // Live SSE streaming subscription while execution is active
  useEffect(() => {
    if (!executionId || !isRunning) {
      return;
    }

    const source = new EventSource(`/api/workflows/executions/${executionId}/stream`);

    source.onopen = () => setSseConnected(true);
    source.onerror = () => {
      setSseConnected(false);
    };

    const refreshExecution = () => {
      void queryClient.invalidateQueries({ queryKey: ['execution', executionId] });
    };

    source.addEventListener('execution:started', refreshExecution);
    source.addEventListener('phase:started', refreshExecution);
    source.addEventListener('phase:completed', refreshExecution);
    source.addEventListener('execution:completed', () => {
      refreshExecution();
      setSseConnected(false);
      source.close();
    });

    source.addEventListener('phase:log', (event) => {
      try {
        const parsed = JSON.parse((event as MessageEvent).data) as {
          phaseId: string;
          level: LogLevel;
          message: string;
          timestamp: string;
        };
        setLiveLogs((prev) => [
          ...prev.slice(-199),
          {
            id: `${parsed.timestamp}-${Math.random().toString(36).slice(2, 7)}`,
            ...parsed,
          },
        ]);
      } catch {
        // ignore
      }
    });

    source.addEventListener('phase:screenshot', (event) => {
      try {
        const parsed = JSON.parse((event as MessageEvent).data) as FilmstripFrame;
        setLiveFrames((prev) => ({ ...prev, [parsed.phaseId]: parsed }));
      } catch {
        // ignore
      }
    });

    source.addEventListener('phase:healed', (event) => {
      try {
        const parsed = JSON.parse((event as MessageEvent).data) as {
          phaseId: string;
          heal: HealEventMetadata;
        };
        setLiveHeals((prev) => ({ ...prev, [parsed.phaseId]: parsed.heal }));
      } catch {
        // ignore
      }
    });

    return () => {
      setSseConnected(false);
      source.close();
    };
  }, [executionId, isRunning, queryClient]);

  const phases = useMemo(() => query.data?.phases || [], [query.data?.phases]);

  const filmstripFrames = useMemo<FilmstripFrame[]>(() => {
    const merged: FilmstripFrame[] = [];
    for (const phase of phases) {
      const screenshot = liveFrames[phase.id]?.screenshot || phase.screenshot;
      if (screenshot) {
        merged.push({ phaseId: phase.id, name: phase.name, screenshot });
      }
    }
    return merged;
  }, [phases, liveFrames]);

  const healedPhasesCount = useMemo(() => {
    return phases.filter((p: ExecutionPhase) => Boolean(liveHeals[p.id] || p.healMetadata)).length;
  }, [phases, liveHeals]);

  const chaosFaults = useMemo(
    () => parseChaosFaults(query.data?.chaosFaultConfig),
    [query.data?.chaosFaultConfig]
  );

  const autoSelectedPhase = useMemo(() => {
    return (
      phases.toSorted((a: ExecutionPhase, b: ExecutionPhase) => {
        const aDate = isRunning ? a.startedAt : a.completedAt;
        const bDate = isRunning ? b.startedAt : b.completedAt;
        return (bDate ? new Date(bDate).getTime() : 0) - (aDate ? new Date(aDate).getTime() : 0);
      })[0]?.id ?? null
    );
  }, [phases, isRunning]);

  const activePhase = selectedPhase ?? autoSelectedPhase;

  const phaseDetails = useQuery({
    queryKey: ['phaseDetails', activePhase, query.data?.status],
    enabled: activePhase !== null && !isRunning,
    queryFn: () => getWorkflowPhaseDetails(activePhase!),
  });

  const applyFixMutation = useMutation({
    mutationFn: applyHealedSelector,
    onSuccess: () => {
      toast.success('Healed selector committed to workflow & version saved!');
    },
    onError: (err: Error) => {
      toast.error(`Failed to apply selector fix: ${err.message}`);
    },
  });

  const duration = datesToDurationString(query.data?.completedAt, query.data?.startedAt);
  const creditsConsumed = getPhasesTotalCost(phases);

  const activePhaseHeal = useMemo(() => {
    if (!activePhase) return null;
    return liveHeals[activePhase] || parseHealMetadata(phaseDetails.data?.healMetadata);
  }, [activePhase, liveHeals, phaseDetails.data?.healMetadata]);

  return (
    <div className="flex w-full h-full flex-col md:flex-row">
      <aside className="w-full md:w-[320px] md:min-w-[320px] md:max-w-[360px] border-b-2 md:border-b-0 md:border-r-2 border-separate flex flex-grow flex-col overflow-hidden">
        <div className="py-4 px-2">
          <ExecutionLabel
            icon={CircleDashedIcon}
            label="Status"
            value={
              <div className="font-semibold capitalize flex gap-2 items-center">
                <PhaseStatusBadge status={query.data?.status as ExecutionPhaseStatus} />
                <span>{query.data?.status}</span>
                {isLiveSse && (
                  <Badge variant="outline" className="gap-1 text-[10px] border-emerald-500/50 text-emerald-500">
                    <RadioIcon size={10} className="animate-pulse" />
                    LIVE
                  </Badge>
                )}
              </div>
            }
          />
          <ExecutionLabel
            icon={CalendarIcon}
            label="Started at"
            value={
              <span className="lowercase">
                {query.data?.startedAt
                  ? formatDistanceToNow(new Date(query.data.startedAt), {
                      addSuffix: true,
                    })
                  : '-'}
              </span>
            }
          />
          <ExecutionLabel
            icon={ClockIcon}
            label="Duration"
            value={duration ? duration : <Loader2Icon size={20} className="animate-spin" />}
          />
          <ExecutionLabel
            icon={CoinsIcon}
            label="Credits consumed"
            value={<ReactCountUpWrapper value={creditsConsumed} />}
          />
          {healedPhasesCount > 0 && (
            <div className="px-4 pt-2">
              <Badge className="w-full justify-center gap-1.5 bg-amber-500/15 text-amber-500 border border-amber-500/40 hover:bg-amber-500/20">
                <SparklesIcon size={14} />
                {healedPhasesCount} phase{healedPhasesCount > 1 ? 's' : ''} self-healed by AI
              </Badge>
            </div>
          )}
        </div>
        <Separator />
        <div className="flex justify-center items-center py-2 px-4">
          <div className="text-muted-foreground flex items-center gap-2">
            <WorkflowIcon size={20} className="stroke-muted-foreground/80" />
            <span className="font-semibold">Phases</span>
          </div>
        </div>
        <Separator />
        <div className="overflow-auto h-full px-2 py-4 space-y-1">
          {phases.map((phase: ExecutionPhase, index: number) => {
            const isHealed = Boolean(liveHeals[phase.id] || phase.healMetadata);
            return (
              <Button
                key={phase.id}
                variant={activePhase === phase.id ? 'secondary' : 'ghost'}
                className="w-full justify-between"
                onClick={() => {
                  if (isRunning) return;
                  setSelectedPhase(phase.id);
                }}
              >
                <div className="flex items-center gap-2 truncate">
                  <Badge variant="outline">{index + 1}</Badge>
                  <p className="font-semibold truncate">{phase.name}</p>
                  {isHealed && <SparklesIcon size={14} className="text-amber-500 shrink-0" />}
                </div>
                <PhaseStatusBadge status={phase.status as ExecutionPhaseStatus} />
              </Button>
            );
          })}
        </div>
      </aside>

      <div className="flex flex-col w-full h-full overflow-auto">
        {/* Chaos Lab v2 Fault-Injection Banner */}
        {(chaosFaults?.injectSelectorDrift || chaosFaults?.injectLatencyMs) && (
          <div className="border-b px-6 py-3 bg-orange-500/10 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm">
              <FlameIcon size={16} className="text-orange-500" />
              <span className="font-semibold">Chaos Lab Active Fault Injection:</span>
              {chaosFaults.injectSelectorDrift && <Badge variant="secondary">Selector Drift</Badge>}
              {chaosFaults.injectLatencyMs && (
                <Badge variant="secondary">+{chaosFaults.injectLatencyMs}ms Latency</Badge>
              )}
            </div>
            {query.data?.status === WorkflowExecutionStatus.COMPLETED && (
              <Badge className="gap-1 bg-emerald-600 text-white">
                <CheckCircle2Icon size={13} />
                Survived Chaos Run
              </Badge>
            )}
          </div>
        )}

        {/* Visual Step Filmstrip */}
        {filmstripFrames.length > 0 && (
          <div className="border-b px-6 py-3 bg-muted/20">
            <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground mb-2">
              <CameraIcon size={14} />
              <span>VISUAL EXECUTION FILMSTRIP ({filmstripFrames.length} frames)</span>
            </div>
            <div className="flex gap-3 overflow-x-auto pb-1">
              {filmstripFrames.map((frame, idx) => (
                <button
                  key={frame.phaseId}
                  type="button"
                  onClick={() => {
                    if (!isRunning) setSelectedPhase(frame.phaseId);
                    setLightboxFrame(frame);
                  }}
                  className={cn(
                    'group shrink-0 rounded-md border overflow-hidden text-left transition hover:border-primary',
                    activePhase === frame.phaseId && 'ring-2 ring-primary'
                  )}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={frame.screenshot}
                    alt={frame.name}
                    className="h-20 w-36 object-cover bg-black"
                  />
                  <div className="px-2 py-1 text-[11px] font-medium truncate w-36 bg-background">
                    {idx + 1}. {frame.name}
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Live SSE Console while running */}
        {isRunning && (
          <div className="flex flex-col p-6 gap-4 flex-1">
            <div className="flex items-center gap-2">
              <Loader2Icon size={18} className="animate-spin text-primary" />
              <p className="font-bold">Live execution in progress</p>
              {isLiveSse && (
                <Badge variant="outline" className="text-emerald-500 border-emerald-500/40">
                  Streaming via SSE
                </Badge>
              )}
            </div>
            <Card className="flex-1">
              <CardHeader className="py-3 border-b">
                <CardTitle className="text-sm">Live Log Stream</CardTitle>
                <CardDescription className="text-xs">
                  Events stream directly from the Playwright worker via Redis Pub/Sub
                </CardDescription>
              </CardHeader>
              <CardContent className="p-3 font-mono text-xs space-y-1 max-h-[420px] overflow-auto">
                {liveLogs.length === 0 ? (
                  <p className="text-muted-foreground">Waiting for worker events...</p>
                ) : (
                  liveLogs.map((log) => (
                    <div key={log.id} className="flex gap-2">
                      <span className="text-muted-foreground shrink-0">
                        {new Date(log.timestamp).toLocaleTimeString()}
                      </span>
                      <span
                        className={cn(
                          'uppercase font-bold w-12 shrink-0',
                          log.level === 'error' && 'text-destructive',
                          log.level === 'warn' && 'text-amber-500',
                          log.level === 'info' && 'text-primary'
                        )}
                      >
                        {log.level}
                      </span>
                      <span className="break-all">{log.message}</span>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        )}

        {!isRunning && !activePhase && (
          <div className="flex items-center flex-col gap-2 justify-center h-full w-full">
            <div className="flex flex-col gap-1 text-center">
              <p className="font-bold">No phase selected</p>
              <p className="text-sm text-muted-foreground">Select a phase to view details</p>
            </div>
          </div>
        )}

        {!isRunning && activePhase && phaseDetails.data && (
          <div className="flex flex-col py-4 container gap-4 overflow-auto">
            <div className="flex flex-wrap gap-2 items-center">
              <Badge variant="outline" className="space-x-4">
                <div className="flex gap-1 items-center">
                  <CoinsIcon size={18} className="stroke-muted-foreground" />
                  <span>Credits</span>
                </div>
                <span>{phaseDetails.data.creditsConsumed}</span>
              </Badge>
              <Badge variant="outline" className="space-x-4">
                <div className="flex gap-1 items-center">
                  <ClockIcon size={18} className="stroke-muted-foreground" />
                  <span>Duration</span>
                </div>
                <span>{datesToDurationString(phaseDetails.data.completedAt, phaseDetails.data.startedAt) || '-'}</span>
              </Badge>
            </div>

            {/* Self-Healing Diff Card */}
            {activePhaseHeal && query.data?.workflowId && (
              <Card className="border-amber-500/50 bg-amber-500/5">
                <CardHeader className="py-3 border-b border-amber-500/20 flex flex-row items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-base flex items-center gap-2 text-amber-500">
                      <SparklesIcon size={18} />
                      Selector Self-Healed ({activePhaseHeal.source === 'cache' ? 'Cached $0 AI' : 'Live AI Recovery'})
                    </CardTitle>
                    <CardDescription className="text-xs mt-1">
                      Confidence: {Math.round(activePhaseHeal.confidence * 100)}% — {activePhaseHeal.reasoning}
                    </CardDescription>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={applyFixMutation.isPending}
                    onClick={() =>
                      applyFixMutation.mutate({
                        workflowId: query.data!.workflowId,
                        nodeId: activePhaseHeal.nodeId,
                        healedSelector: activePhaseHeal.healedSelector,
                      })
                    }
                  >
                    {applyFixMutation.isPending ? 'Saving...' : 'Commit Fix to Workflow'}
                  </Button>
                </CardHeader>
                <CardContent className="py-3 font-mono text-xs space-y-1.5">
                  <div className="flex items-center gap-2">
                    <Badge variant="destructive" className="w-16 justify-center">BROKEN</Badge>
                    <code className="line-through text-muted-foreground">{activePhaseHeal.originalSelector}</code>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge className="w-16 justify-center bg-emerald-600 text-white">HEALED</Badge>
                    <code className="text-emerald-500 font-semibold">{activePhaseHeal.healedSelector}</code>
                  </div>
                </CardContent>
              </Card>
            )}

            <ParameterViewer
              title="Inputs"
              subtitle="Inputs used for this phase"
              paramsJson={phaseDetails.data.inputs}
            />
            <ParameterViewer
              title="Outputs"
              subtitle="Outputs generated by this phase"
              paramsJson={phaseDetails.data.outputs}
            />

            <LogViewer logs={phaseDetails.data.logs} />
          </div>
        )}
      </div>

      {/* Lightbox for Filmstrip Screenshot */}
      {lightboxFrame && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-6"
          onClick={() => setLightboxFrame(null)}
        >
          <div
            className="bg-background border rounded-lg max-w-4xl w-full overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-2 border-b">
              <span className="font-semibold text-sm">{lightboxFrame.name} — Browser Snapshot</span>
              <Button size="icon" variant="ghost" onClick={() => setLightboxFrame(null)}>
                <XIcon size={16} />
              </Button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={lightboxFrame.screenshot}
              alt={lightboxFrame.name}
              className="w-full max-h-[75vh] object-contain bg-black"
            />
          </div>
        </div>
      )}
    </div>
  );
}

function ExecutionLabel({ icon, label, value }: { icon: LucideIcon; label: React.ReactNode; value: React.ReactNode }) {
  const Icon = icon;

  return (
    <div className="flex justify-between items-center py-2 px-4 text-sm">
      <div className="text-muted-foreground flex items-center gap-2">
        <Icon size={20} className="stroke-muted-foreground/80" />
        <span>{label}</span>
      </div>
      <div className="font-semibold capitalize flex gap-2 items-center">{value}</div>
    </div>
  );
}

function ParameterViewer({
  title,
  subtitle,
  paramsJson,
}: {
  title: string;
  subtitle: string;
  paramsJson: string | null;
}) {
  let params: Record<string, unknown> | undefined;
  try {
    params = paramsJson ? JSON.parse(paramsJson) : undefined;
  } catch {
    params = undefined;
  }

  return (
    <Card>
      <CardHeader className="rounded-lg rounded-b-none border-b py-4 bg-gray-50 dark:bg-background">
        <CardTitle className="text-base">{title}</CardTitle>
        <CardDescription className="text-muted-foreground text-sm">{subtitle}</CardDescription>
      </CardHeader>
      <CardContent className="py-4">
        <div className="flex flex-col gap-2">
          {(!params || Object.keys(params).length === 0) && (
            <p className="text-sm">No parameters generated by this phase</p>
          )}
          {params &&
            Object.entries(params).map(([key, value]) => (
              <div key={key} className="flex justify-between items-center space-y-1 gap-2">
                <p className="text-sm text-muted-foreground flex-1 basis-1/3">{key}</p>
                <Input
                  readOnly
                  className="flex-1 basis-2/3"
                  value={typeof value === 'string' ? value : JSON.stringify(value)}
                />
              </div>
            ))}
        </div>
      </CardContent>
    </Card>
  );
}

function LogViewer({ logs }: { logs: ExecutionLog[] | undefined }) {
  if (!logs || logs.length === 0) return null;

  return (
    <Card className="w-full">
      <CardHeader className="rounded-lg rounded-b-none border-b py-4 bg-gray-50 dark:bg-background">
        <CardTitle className="text-base">Logs</CardTitle>
        <CardDescription className="text-muted-foreground text-sm">Logs generated by this phase</CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <Table>
          <TableHeader className="text-muted-foreground text-sm">
            <TableRow>
              <TableHead>Time</TableHead>
              <TableHead>Level</TableHead>
              <TableHead>Message</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {logs.map((log) => (
              <TableRow key={log.id} className="text-muted-foreground">
                <TableCell width={190} className="text-xs text-muted-foreground p-[2px] pl-4">
                  {new Date(log.timestamp).toISOString()}
                </TableCell>
                <TableCell
                  width={80}
                  className={cn(
                    'uppercase text-xs font-bold p-[3px] pl-4',
                    (log.logLevel as LogLevel) === 'error' && 'text-destructive',
                    (log.logLevel as LogLevel) === 'warn' && 'text-amber-500',
                    (log.logLevel as LogLevel) === 'info' && 'text-primary'
                  )}
                >
                  {log.logLevel}
                </TableCell>
                <TableCell className="text-sm flex-1 p-[3px] pl-4">{log.message}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
