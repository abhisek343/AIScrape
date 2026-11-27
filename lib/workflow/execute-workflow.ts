import { revalidatePath } from 'next/cache';
import { ExecutionPhase } from '@prisma/client';
import type { Browser, BrowserContext, Page } from 'playwright';
import { Edge } from '@xyflow/react';

import prisma from '@/lib/prisma';
import { TaskRegistry } from '@/lib/workflow/task/registry';
import { ExecutorRegistry } from '@/lib/workflow/executor/registry';
import { createLogCollector } from '@/lib/log';
import { safeJsonParse, validateJsonSchema } from '@/lib/safe-json';
import { ExecutionPhaseStatus, WorkflowExecutionStatus } from '@/types/workflow';
import { AppNode } from '@/types/appnode';
import { ChaosFaultConfig, Environment, ExecutionEnvironment, HealEventMetadata } from '@/types/executor';
import { TaskParamType } from '@/types/task';
import { LogCollector } from '@/types/log';
import { publishExecutionEvent } from '@/lib/queue/execution-events';
import {
  buildChaosReportFromDefinition,
  persistChaosSnapshotForExecution,
} from '@/lib/workflow/chaos-lab-storage';

const MAX_THUMBNAIL_BYTES = 75_000;

export async function executeWorkflow(executionId: string, nextRunAt?: Date) {
  const execution = await prisma.workflowExecution.findUnique({
    where: { id: executionId },
    include: {
      workflow: true,
      phases: { orderBy: [{ number: 'asc' }] },
    },
  });

  if (!execution) {
    throw new Error('execution not found');
  }

  const definitionParseResult = safeJsonParse(execution.definition, {
    maxSize: 5 * 1024 * 1024,
    maxDepth: 50,
  });

  if (!definitionParseResult.success) {
    throw new Error(`Failed to parse workflow definition: ${definitionParseResult.error}`);
  }

  const definitionValidation = validateJsonSchema(definitionParseResult.data, {
    type: 'object',
    required: ['edges'],
    properties: {
      edges: { type: 'array' },
      nodes: { type: 'array' },
    },
  });

  if (!definitionValidation.valid) {
    throw new Error(`Invalid workflow definition structure: ${definitionValidation.error}`);
  }

  const edges = definitionParseResult.data.edges as Edge[];

  let chaosConfig: ChaosFaultConfig | undefined;
  if (execution.chaosFaultConfig) {
    const parsedChaos = safeJsonParse<ChaosFaultConfig>(execution.chaosFaultConfig, {
      maxSize: 16_384,
      maxDepth: 5,
    });
    if (parsedChaos.success && parsedChaos.data && typeof parsedChaos.data === 'object') {
      chaosConfig = parsedChaos.data;
    }
  }

  let runtimeInputOverrides: Record<string, string> = {};
  if (execution.inputs) {
    const parsedInputs = safeJsonParse<Record<string, unknown>>(execution.inputs, {
      maxSize: 256_000,
      maxDepth: 10,
    });
    if (parsedInputs.success && parsedInputs.data && typeof parsedInputs.data === 'object') {
      runtimeInputOverrides = Object.fromEntries(
        Object.entries(parsedInputs.data)
          .filter(([, v]) => v !== undefined && v !== null)
          .map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]),
      );
    }
  }

  const environment: Environment = {
    phases: {},
    userId: execution.userId,
    workflowId: execution.workflowId,
    executionId,
    chaosConfig,
    healEvents: {},
  };

  try {
    const chaosReport = buildChaosReportFromDefinition(execution.definition, 180);
    if (chaosReport) {
      await persistChaosSnapshotForExecution(execution.id, chaosReport);
    }

    await initializeWorkflowExecution(execution.id, execution.workflowId, nextRunAt);
    await initializePhaseStatuses(execution);

    let creditsConsumed = 0;
    let executionFailed = false;

    const phasesByNumber: Record<number, ExecutionPhase[]> = {};
    for (const phase of execution.phases) {
      if (!phasesByNumber[phase.number]) phasesByNumber[phase.number] = [];
      phasesByNumber[phase.number].push(phase);
    }

    const sortedPhaseNumbers = Object.keys(phasesByNumber)
      .map(Number)
      .sort((a, b) => a - b);

    for (const phaseNumber of sortedPhaseNumbers) {
      const phasesInGroup = phasesByNumber[phaseNumber];
      const nodeIds = new Set(
        phasesInGroup
          .map(getPhaseNodeId)
          .filter((id): id is string => Boolean(id))
      );

      const hasInterDependencies = edges.some(
        (edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target)
      );

      if (hasInterDependencies) {
        console.error(`Phase group ${phaseNumber} contains an intra-phase dependency; refusing an unsafe execution plan.`);
        executionFailed = true;
        break;
      }

      const mustSerialize = phasesInGroup.some(phaseUsesSharedBrowser);

      if (mustSerialize) {
        for (const phase of phasesInGroup) {
          const result = await executeWorkflowPhase(phase, environment, edges, execution.userId, runtimeInputOverrides);
          creditsConsumed += result.creditsConsumed;
          if (!result.success) {
            executionFailed = true;
            break;
          }
        }
        if (executionFailed) break;
      } else {
        const phaseExecutions = await Promise.all(
          phasesInGroup.map((phase) =>
            executeWorkflowPhase(phase, environment, edges, execution.userId, runtimeInputOverrides)
          )
        );

        creditsConsumed += phaseExecutions.reduce((acc, result) => acc + result.creditsConsumed, 0);
        if (phaseExecutions.some((result) => !result.success)) {
          executionFailed = true;
          break;
        }
      }
    }

    await finalizeWorkflowExecution(executionId, execution.workflowId, executionFailed, creditsConsumed);

    if (executionFailed) {
      throw new Error(`Workflow execution ${executionId} failed`);
    }

    try {
      revalidatePath('/workflow/runs');
    } catch (error) {
      console.warn('Skipping Next cache revalidation outside request context:', error);
    }
  } finally {
    await cleanupEnvironment(environment);
  }
}

function getPhaseNodeId(phase: ExecutionPhase): string | null {
  const parsed = safeJsonParse<{ id?: unknown }>(phase.node, {
    maxSize: 1024 * 1024,
    maxDepth: 10,
  });
  return parsed.success && typeof parsed.data?.id === 'string' ? parsed.data.id : null;
}

function phaseUsesSharedBrowser(phase: ExecutionPhase): boolean {
  const parsed = safeJsonParse<{ data?: { type?: keyof typeof TaskRegistry } }>(phase.node, {
    maxSize: 1024 * 1024,
    maxDepth: 10,
  });
  if (!parsed.success || !parsed.data?.data?.type) return false;

  const task = TaskRegistry[parsed.data.data.type];
  if (!task) return false;

  return [...task.inputs, ...task.outputs].some(
    (param) => param.type === TaskParamType.BROWSER_INSTANCE
  );
}

async function initializeWorkflowExecution(executionId: string, workflowId: string, nextRunAt?: Date) {
  const now = new Date();

  await prisma.$transaction([
    prisma.workflowExecution.update({
      where: { id: executionId },
      data: {
        startedAt: now,
        completedAt: null,
        status: WorkflowExecutionStatus.RUNNING,
      },
    }),
    prisma.workflow.update({
      where: { id: workflowId },
      data: {
        lastRunAt: now,
        lastRunStatus: WorkflowExecutionStatus.RUNNING,
        lastRunId: executionId,
        ...(nextRunAt && { nextRunAt }),
      },
    }),
  ]);

  await publishExecutionEvent(executionId, {
    type: 'execution:started',
    executionId,
    status: WorkflowExecutionStatus.RUNNING,
    startedAt: now.toISOString(),
  });
}

async function initializePhaseStatuses(_execution: unknown) {
  // Phases are created with PENDING status directly.
}

async function finalizeWorkflowExecution(
  executionId: string,
  workflowId: string,
  executionFailed: boolean,
  creditsConsumed: number
) {
  const finalStatus = executionFailed ? WorkflowExecutionStatus.FAILED : WorkflowExecutionStatus.COMPLETED;
  const now = new Date();

  try {
    await prisma.$transaction([
      prisma.workflowExecution.update({
        where: { id: executionId },
        data: {
          status: finalStatus,
          completedAt: now,
          creditsConsumed,
        },
      }),
      prisma.workflow.updateMany({
        where: {
          id: workflowId,
          lastRunId: executionId,
        },
        data: {
          lastRunStatus: finalStatus,
          lastRunAt: now,
        },
      }),
    ]);

    await publishExecutionEvent(executionId, {
      type: 'execution:completed',
      executionId,
      status: finalStatus,
      completedAt: now.toISOString(),
      creditsConsumed,
    });
  } catch (error: unknown) {
    console.error(`Critical error in finalizeWorkflowExecution for ${executionId}:`, error);
    throw error;
  }
}

async function captureCompactThumbnail(page: Page | undefined): Promise<string | null> {
  if (!page) return null;
  try {
    if (page.isClosed()) return null;
    const buffer = await page.screenshot({
      type: 'jpeg',
      quality: 40,
      fullPage: false,
      timeout: 4_000,
    });
    if (buffer.byteLength > MAX_THUMBNAIL_BYTES) {
      return null;
    }
    return `data:image/jpeg;base64,${buffer.toString('base64')}`;
  } catch {
    return null;
  }
}

async function executeWorkflowPhase(
  phase: ExecutionPhase,
  environment: Environment,
  edges: Edge[],
  userId: string,
  runtimeInputOverrides: Record<string, string>,
) {
  const executionId = environment.executionId;
  const logCollector = createLogCollector((log) => {
    void publishExecutionEvent(executionId, {
      type: 'phase:log',
      executionId: executionId || '',
      phaseId: phase.id,
      level: log.level,
      message: log.message,
      timestamp: log.timestamp.toISOString(),
    });
  });
  const startedAt = new Date();

  const nodeParseResult = safeJsonParse(phase.node, {
    maxSize: 1024 * 1024,
    maxDepth: 10,
  });

  if (!nodeParseResult.success) {
    logCollector.error(`Failed to parse phase node: ${nodeParseResult.error}`);
    await finalizePhase(phase.id, executionId, false, {}, logCollector, 0);
    return { success: false, creditsConsumed: 0 };
  }

  const nodeValidation = validateJsonSchema(nodeParseResult.data, {
    type: 'object',
    required: ['id', 'data'],
    properties: {
      id: { type: 'string' },
      data: { type: 'object' },
    },
  });

  if (!nodeValidation.valid) {
    logCollector.error(`Invalid node structure: ${nodeValidation.error}`);
    await finalizePhase(phase.id, executionId, false, {}, logCollector, 0);
    return { success: false, creditsConsumed: 0 };
  }

  const node = nodeParseResult.data as AppNode;

  if (phase.status === ExecutionPhaseStatus.COMPLETED) {
    const previousOutputs = phase.outputs
      ? safeJsonParse<Record<string, string>>(phase.outputs, { maxSize: 10 * 1024 * 1024, maxDepth: 20 })
      : { success: true as const, data: {} };

    environment.phases[node.id] = {
      inputs: {},
      outputs: previousOutputs.success ? previousOutputs.data : {},
    };

    return {
      success: true,
      creditsConsumed: phase.creditsConsumed ?? 0,
    };
  }

  setupEnvironmentForPhase(node, environment, edges, runtimeInputOverrides);

  await prisma.executionPhase.update({
    where: { id: phase.id },
    data: {
      status: ExecutionPhaseStatus.RUNNING,
      startedAt,
      inputs: JSON.stringify(redactInputsForPersistence(environment.phases[node.id].inputs)),
    },
  });

  await publishExecutionEvent(executionId, {
    type: 'phase:started',
    executionId: executionId || '',
    phaseId: phase.id,
    name: phase.name,
    number: phase.number,
    startedAt: startedAt.toISOString(),
  });

  const taskDefinition = TaskRegistry[node.data.type];
  if (!taskDefinition) {
    logCollector.error(`Unknown task type: ${node.data.type}`);
    await finalizePhase(phase.id, executionId, false, {}, logCollector, 0);
    return { success: false, creditsConsumed: 0 };
  }

  const creditsRequired = taskDefinition.credits ?? 0;

  let success = creditsRequired === 0 || (await chargePhaseCredits(phase.id, userId, creditsRequired, logCollector));
  const creditsConsumed = success ? creditsRequired : 0;

  if (success) {
    success = await executePhase(phase, node, environment, logCollector);
  }

  // Capture a compact visual filmstrip frame for browser-context phases
  let screenshot: string | null = null;
  if (phaseUsesSharedBrowser(phase) && environment.page) {
    screenshot = await captureCompactThumbnail(environment.page);
    if (screenshot) {
      await publishExecutionEvent(executionId, {
        type: 'phase:screenshot',
        executionId: executionId || '',
        phaseId: phase.id,
        name: phase.name,
        screenshot,
      });
    }
  }

  const healMetadata = environment.healEvents?.[node.id] ?? null;
  const outputs = environment.phases[node.id].outputs;
  await finalizePhase(phase.id, executionId, success, outputs, logCollector, creditsConsumed, healMetadata, screenshot);

  return { success, creditsConsumed };
}

async function finalizePhase(
  phaseId: string,
  executionId: string | undefined,
  success: boolean,
  outputs: Record<string, string>,
  logCollector: LogCollector,
  creditsConsumed: number,
  healMetadata?: HealEventMetadata | null,
  screenshot?: string | null,
) {
  const finalStatus = success ? ExecutionPhaseStatus.COMPLETED : ExecutionPhaseStatus.FAILED;
  const completedAt = new Date();

  await prisma.executionPhase.update({
    where: { id: phaseId },
    data: {
      status: finalStatus,
      completedAt,
      outputs: JSON.stringify(outputs),
      creditsConsumed,
      ...(healMetadata ? { healMetadata: JSON.stringify(healMetadata) } : {}),
      ...(screenshot ? { screenshot } : {}),
      logs: {
        createMany: {
          data: logCollector.getAll().map((log) => ({
            message: log.message,
            timestamp: log.timestamp,
            logLevel: log.level,
          })),
        },
      },
    },
  });

  await publishExecutionEvent(executionId, {
    type: 'phase:completed',
    executionId: executionId || '',
    phaseId,
    status: finalStatus,
    completedAt: completedAt.toISOString(),
    creditsConsumed,
  });
}

async function executePhase(
  phase: ExecutionPhase,
  node: AppNode,
  environment: Environment,
  logCollector: LogCollector
): Promise<boolean> {
  const runFn = ExecutorRegistry[node.data.type];
  if (!runFn) {
    logCollector.error(`Not found executor for ${node.data.type}`);
    return false;
  }

  const executionEnvironment: ExecutionEnvironment<any> = createExecutionEnvironment(
    node,
    environment,
    logCollector,
    phase.id
  );

  return await runFn(executionEnvironment);
}

function setupEnvironmentForPhase(
  node: AppNode,
  environment: Environment,
  edges: Edge[],
  runtimeInputOverrides: Record<string, string>,
) {
  environment.phases[node.id] = { inputs: {}, outputs: {} };

  const taskDef = TaskRegistry[node.data.type];
  if (!taskDef) {
    console.error('Unknown node type in setupEnvironmentForPhase:', node.data.type);
    return;
  }

  const inputs = taskDef.inputs;
  for (const input of inputs) {
    if (input.type === TaskParamType.BROWSER_INSTANCE) continue;

    // Allow MCP / Public API runtime input overrides (keyed by `${node.id}.${input.name}` or `input.name` on entry points)
    const scopedOverride = runtimeInputOverrides[`${node.id}.${input.name}`];
    const directOverride = taskDef.isEntryPoint ? runtimeInputOverrides[input.name] : undefined;
    const overrideValue = scopedOverride ?? directOverride;
    if (overrideValue !== undefined && overrideValue !== '') {
      environment.phases[node.id].inputs[input.name] = overrideValue;
      continue;
    }

    const inputValue = node.data.inputs[input.name];
    if (inputValue !== undefined && inputValue !== null && inputValue !== '') {
      environment.phases[node.id].inputs[input.name] = inputValue;
      continue;
    }

    const connectedEdge = edges.find((edge) => edge.target === node.id && edge.targetHandle === input.name);
    if (!connectedEdge) {
      continue;
    }
    if (!connectedEdge.sourceHandle) {
      continue;
    }

    const sourcePhase = environment.phases[connectedEdge.source];
    const outputValue = sourcePhase?.outputs?.[connectedEdge.sourceHandle];
    if (outputValue === undefined || outputValue === null) {
      continue;
    }

    environment.phases[node.id].inputs[input.name] = outputValue;
  }
}

const SENSITIVE_INPUT_NAME = /(credential|authorization|headers?|cookies?|token|secret|password|api.?key|local.?storage)/i;

function redactInputsForPersistence(inputs: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(inputs).map(([name, value]) => [
      name,
      SENSITIVE_INPUT_NAME.test(name) ? '[redacted]' : value,
    ]),
  );
}

function createExecutionEnvironment(
  node: AppNode,
  environment: Environment,
  logCollector: LogCollector,
  phaseId: string,
): ExecutionEnvironment<any> {
  return {
    getInput: (name: string) => environment.phases[node.id]?.inputs[name],
    setOutput: (name: string, value: string) => {
      environment.phases[node.id].outputs[name] = value;
    },

    getBrowser: () => environment.browser,
    setBrowser: (browser: Browser) => {
      environment.browser = browser;
    },

    getContext: () => environment.context,
    setContext: (context: BrowserContext) => {
      environment.context = context;
    },

    setIsRemoteBrowser: (isRemote: boolean) => {
      environment.isRemoteBrowser = isRemote;
    },

    getPage: () => environment.page,
    setPage: (page: Page) => {
      environment.page = page;
    },

    getUserId: () => environment.userId,
    getWorkflowId: () => environment.workflowId,
    getExecutionId: () => environment.executionId,
    getPhaseId: () => phaseId,
    getNodeId: () => node.id,
    getChaosConfig: () => environment.chaosConfig,
    recordHealEvent: (event: HealEventMetadata) => {
      environment.healEvents ??= {};
      environment.healEvents[node.id] = event;
    },

    log: logCollector,
  };
}

async function chargePhaseCredits(
  phaseId: string,
  userId: string,
  amount: number,
  logCollector: LogCollector,
) {
  if (!phaseId || !userId || !Number.isFinite(amount) || amount <= 0) {
    logCollector.error('Invalid credit charge request');
    return false;
  }

  try {
    const rows = await prisma.$queryRaw<Array<{ success: boolean; credits: number | null }>>`
      WITH phase AS MATERIALIZED (
        SELECT "creditsConsumed"
        FROM "ExecutionPhase"
        WHERE id = ${phaseId}
        FOR UPDATE
      ),
      charge AS (
        UPDATE "UserBalance"
        SET credits = credits - ${amount}
        WHERE "userId" = ${userId}
          AND credits >= ${amount}
          AND COALESCE((SELECT "creditsConsumed" FROM phase), 0) = 0
        RETURNING credits
      ),
      mark AS (
        UPDATE "ExecutionPhase"
        SET "creditsConsumed" = ${amount}
        WHERE id = ${phaseId}
          AND EXISTS (SELECT 1 FROM charge)
        RETURNING "creditsConsumed"
      )
      SELECT
        CASE
          WHEN COALESCE((SELECT "creditsConsumed" FROM phase), 0) = ${amount} THEN TRUE
          WHEN EXISTS (SELECT 1 FROM mark) THEN TRUE
          ELSE FALSE
        END AS success,
        COALESCE(
          (SELECT credits FROM charge),
          (SELECT credits FROM "UserBalance" WHERE "userId" = ${userId})
        ) AS credits
    `;

    const result = rows[0];
    if (!result?.success) {
      logCollector.error('Insufficient balance');
      return false;
    }

    logCollector.info(`Credit reservation confirmed. Remaining: ${result.credits ?? 'unchanged'}`);
    return true;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    logCollector.error(`Cannot reserve credits: ${message}`);
    return false;
  }
}

async function cleanupEnvironment(environment: Environment) {
  try {
    if (environment.page && !environment.page.isClosed()) {
      await environment.page.close().catch((err: unknown) =>
        console.error('Cannot close page, reason:', err)
      );
    }

    if (environment.context) {
      await environment.context.close().catch((err: unknown) =>
        console.error('Cannot close browser context, reason:', err)
      );
    }

    if (environment.browser && !environment.isRemoteBrowser) {
      await environment.browser.close().catch((err: unknown) =>
        console.error('Cannot close browser, reason:', err)
      );
    }

    environment.browser = undefined;
    environment.context = undefined;
    environment.page = undefined;
    environment.phases = {};
  } catch (error) {
    console.error('Error during environment cleanup:', error);
  }
}
