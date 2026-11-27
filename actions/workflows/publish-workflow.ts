'use server';

import { revalidatePath } from 'next/cache';
import { auth } from '@clerk/nextjs/server';

import prisma from '@/lib/prisma';
import { safeJsonParse } from '@/lib/safe-json';
import { flowToExecutionPlan } from '@/lib/workflow/execution-plan';
import { calculateWorkflowCost } from '@/lib/workflow/helpers';
import { WorkflowStatus } from '@/types/workflow';

export async function publishWorkflow({ id, flowDefinition }: { id: string; flowDefinition: string }) {
  const { userId } = await auth();

  if (!userId) {
    throw new Error('Unauthenticated');
  }

  const workflow = await prisma.workflow.findUnique({
    where: {
      id,
      userId,
    },
  });

  if (!workflow) {
    throw new Error('workflow not found');
  }

  if (workflow.status !== WorkflowStatus.DRAFT) {
    throw new Error('workflow is not a draft');
  }

  const parseResult = safeJsonParse(flowDefinition, { maxSize: 5 * 1024 * 1024, maxDepth: 50 });
  if (!parseResult.success) {
    throw new Error(`Invalid flow definition: ${parseResult.error}`);
  }
  const flow = parseResult.data;
  const result = flowToExecutionPlan(flow.nodes, flow.edges);

  if (result.error) {
    throw new Error('flow validation not valid');
  }

  if (!result.executionPlan) {
    throw new Error('no execution plan generated');
  }

  const creditsCost = calculateWorkflowCost(flow.nodes);

  const latestVersion = await prisma.workflowVersion.findFirst({
    where: { workflowId: id, userId },
    orderBy: { version: 'desc' },
    select: { version: true },
  });

  await prisma.$transaction([
    prisma.workflow.update({
      where: { id, userId },
      data: {
        definition: flowDefinition,
        executionPlan: JSON.stringify(result.executionPlan),
        creditsCost,
        status: WorkflowStatus.PUBLISHED,
      },
    }),
    prisma.workflowVersion.create({
      data: {
        workflowId: id,
        userId,
        version: (latestVersion?.version ?? 0) + 1,
        definition: flowDefinition,
        changeNote: 'Published workflow version',
      },
    }),
  ]);

  revalidatePath(`/workflow/editor/${id}`);
}
