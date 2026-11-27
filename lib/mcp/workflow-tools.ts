import prisma from '@/lib/prisma';
import { safeJsonParse } from '@/lib/safe-json';
import { TaskRegistry } from '@/lib/workflow/task/registry';
import { submitWorkflowToQueue } from '@/lib/queue/workflow.queue';
import {
  ExecutionPhaseStatus,
  WorkflowExecutionPlan,
  WorkflowExecutionStatus,
  WorkflowExecutionTrigger,
  WorkflowStatus,
} from '@/types/workflow';
import { AppNode } from '@/types/appnode';
import { TaskParamType } from '@/types/task';

export type McpWorkflowToolSpec = {
  toolName: string;
  workflowId: string;
  workflowName: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, { type: 'string'; description: string; default?: string }>;
    required: string[];
  };
};

export function toMcpToolName(workflowName: string, workflowId: string): string {
  const slug = workflowName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36);
  const suffix = workflowId.slice(-6).toLowerCase().replace(/[^a-z0-9]/g, '');
  return `aiscrape_${slug || 'workflow'}_${suffix || 'run'}`;
}

/**
 * Inspects a workflow definition and builds an MCP JSON Schema describing its
 * overridable entry-point inputs (e.g. "Website Url").
 */
export function buildWorkflowMcpToolSpec(workflow: {
  id: string;
  name: string;
  description: string | null;
  definition: string;
}): McpWorkflowToolSpec {
  const properties: Record<string, { type: 'string'; description: string; default?: string }> = {};

  const parsed = safeJsonParse<{ nodes?: AppNode[] }>(workflow.definition, {
    maxSize: 5 * 1024 * 1024,
    maxDepth: 50,
  });

  if (parsed.success && Array.isArray(parsed.data?.nodes)) {
    const entryNode = parsed.data.nodes.find((n) => TaskRegistry[n.data?.type]?.isEntryPoint);
    if (entryNode) {
      const taskDef = TaskRegistry[entryNode.data.type];
      for (const input of taskDef.inputs) {
        if (input.type === TaskParamType.BROWSER_INSTANCE || input.type === TaskParamType.CREDENTIAL) {
          continue;
        }
        const existingVal = entryNode.data.inputs?.[input.name];
        properties[input.name] = {
          type: 'string',
          description: input.helperText || `Optional override for entry input "${input.name}"`,
          ...(existingVal ? { default: String(existingVal) } : {}),
        };
      }
    }
  }

  return {
    toolName: toMcpToolName(workflow.name, workflow.id),
    workflowId: workflow.id,
    workflowName: workflow.name,
    description:
      workflow.description?.trim() ||
      `Run published AIScrape workflow "${workflow.name}" and return structured phase outputs.`,
    inputSchema: {
      type: 'object',
      properties,
      required: [],
    },
  };
}

export async function listPublishedWorkflowToolSpecs(userId: string): Promise<McpWorkflowToolSpec[]> {
  const workflows = await prisma.workflow.findMany({
    where: { userId, status: WorkflowStatus.PUBLISHED },
    select: { id: true, name: true, description: true, definition: true },
    orderBy: { updatedAt: 'desc' },
    take: 50,
  });

  return workflows.map(buildWorkflowMcpToolSpec);
}

export async function enqueuePublishedWorkflowForApi(params: {
  userId: string;
  workflowId: string;
  inputs?: Record<string, unknown>;
  trigger?: string;
}) {
  const workflow = await prisma.workflow.findFirst({
    where: {
      id: params.workflowId,
      userId: params.userId,
      status: WorkflowStatus.PUBLISHED,
    },
  });

  if (!workflow) {
    throw new Error('Published workflow not found');
  }
  if (!workflow.executionPlan) {
    throw new Error('Published workflow is missing an execution plan');
  }

  const execPlanParse = safeJsonParse<WorkflowExecutionPlan>(workflow.executionPlan, {
    maxSize: 5 * 1024 * 1024,
    maxDepth: 50,
  });
  if (!execPlanParse.success || !Array.isArray(execPlanParse.data)) {
    throw new Error('Published workflow has an invalid execution plan');
  }

  const execution = await prisma.workflowExecution.create({
    data: {
      workflowId: workflow.id,
      userId: params.userId,
      status: WorkflowExecutionStatus.PENDING,
      trigger: params.trigger || WorkflowExecutionTrigger.MANUAL,
      definition: workflow.definition,
      ...(params.inputs && Object.keys(params.inputs).length > 0
        ? { inputs: JSON.stringify(params.inputs) }
        : {}),
      phases: {
        create: execPlanParse.data.flatMap((phase) =>
          phase.nodes.map((node) => ({
            userId: params.userId,
            status: ExecutionPhaseStatus.PENDING,
            number: phase.phase,
            node: JSON.stringify(node),
            name: TaskRegistry[node.data.type]?.label || node.data.type,
          })),
        ),
      },
    },
  });

  try {
    await submitWorkflowToQueue(workflow.id, execution.id);
  } catch (error) {
    await prisma.workflowExecution.update({
      where: { id: execution.id },
      data: { status: WorkflowExecutionStatus.FAILED, completedAt: new Date() },
    });
    throw new Error(
      `Failed to enqueue workflow execution: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  return execution;
}

export async function waitForExecutionResult(executionId: string, userId: string, timeoutMs = 45_000) {
  const deadline = Date.now() + Math.min(Math.max(timeoutMs, 1_000), 120_000);
  const pollMs = 800;

  while (Date.now() < deadline) {
    const exec = await prisma.workflowExecution.findFirst({
      where: { id: executionId, userId },
      include: {
        phases: {
          orderBy: { number: 'asc' },
          select: {
            id: true,
            name: true,
            number: true,
            status: true,
            outputs: true,
            creditsConsumed: true,
            healMetadata: true,
          },
        },
      },
    });

    if (!exec) {
      return { status: 'NOT_FOUND' as const, execution: null };
    }

    if (
      exec.status === WorkflowExecutionStatus.COMPLETED ||
      exec.status === WorkflowExecutionStatus.FAILED
    ) {
      return { status: exec.status, execution: formatApiExecution(exec) };
    }

    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }

  return {
    status: 'TIMEOUT' as const,
    execution: {
      id: executionId,
      status: WorkflowExecutionStatus.RUNNING,
      message: 'Execution is still running asynchronously. Poll GET /api/v1/executions/:id for final results.',
    },
  };
}

export function formatApiExecution(exec: {
  id: string;
  workflowId: string;
  status: string;
  startedAt: Date | null;
  completedAt: Date | null;
  creditsConsumed: number;
  phases: Array<{
    id: string;
    name: string;
    number: number;
    status: string;
    outputs: string | null;
    creditsConsumed: number | null;
    healMetadata: string | null;
  }>;
}) {
  const phases = exec.phases.map((phase) => {
    let outputs: Record<string, unknown> = {};
    if (phase.outputs) {
      try {
        outputs = JSON.parse(phase.outputs);
      } catch {
        outputs = {};
      }
    }
    let healMetadata: unknown = null;
    if (phase.healMetadata) {
      try {
        healMetadata = JSON.parse(phase.healMetadata);
      } catch {
        healMetadata = null;
      }
    }
    return {
      id: phase.id,
      number: phase.number,
      name: phase.name,
      status: phase.status,
      creditsConsumed: phase.creditsConsumed ?? 0,
      outputs,
      ...(healMetadata ? { healMetadata } : {}),
    };
  });

  return {
    id: exec.id,
    workflowId: exec.workflowId,
    status: exec.status,
    startedAt: exec.startedAt,
    completedAt: exec.completedAt,
    creditsConsumed: exec.creditsConsumed,
    phases,
  };
}
