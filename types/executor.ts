import type { Browser, BrowserContext, Page } from 'playwright';

import { WorkflowTask } from '@/types/workflow';
import { LogCollector } from '@/types/log';

export type ChaosFaultConfig = {
  injectSelectorDrift?: boolean;
  injectLatencyMs?: number;
};

export type HealEventMetadata = {
  originalSelector: string;
  healedSelector: string;
  confidence: number;
  reasoning: string;
  source: 'ai' | 'cache';
  nodeId: string;
};

export type Environment = {
  browser?: Browser;
  context?: BrowserContext;
  page?: Page;
  isRemoteBrowser?: boolean;

  // Auth/context
  userId?: string;
  workflowId?: string;
  executionId?: string;
  chaosConfig?: ChaosFaultConfig;

  // Per-node self-healing telemetry captured during execution
  healEvents?: Record<string, HealEventMetadata>;

  // Phases with nodeId/taskId as key
  phases: Record<
    string, //key: nodeId/taskId
    {
      inputs: Record<string, string>;
      outputs: Record<string, string>;
    }
  >;
};

export type ExecutionEnvironment<T extends WorkflowTask> = {
  getInput(name: T['inputs'][number]['name']): string;
  setOutput(name: T['outputs'][number]['name'], value: string): void;

  getBrowser(): Browser | undefined;
  setBrowser(browser: Browser): void;

  getContext(): BrowserContext | undefined;
  setContext(context: BrowserContext): void;

  setIsRemoteBrowser?(isRemote: boolean): void;

  getPage(): Page | undefined;
  setPage(page: Page): void;

  // Access execution-scoped identifiers for credential scoping, logging, caching, and idempotency.
  getUserId(): string | undefined;
  getWorkflowId?(): string | undefined;
  getExecutionId(): string | undefined;
  getPhaseId(): string;
  getNodeId?(): string;
  getChaosConfig?(): ChaosFaultConfig | undefined;
  recordHealEvent?(event: HealEventMetadata): void;

  log: LogCollector;
};
