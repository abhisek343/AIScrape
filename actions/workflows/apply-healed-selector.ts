'use server';

import { auth } from '@clerk/nextjs/server';
import { revalidatePath } from 'next/cache';

import prisma from '@/lib/prisma';
import { AppNode } from '@/types/appnode';

export async function applyHealedSelector(params: {
  workflowId: string;
  nodeId: string;
  healedSelector: string;
}) {
  const { userId } = await auth();
  if (!userId) {
    throw new Error('Unauthorized');
  }

  const workflow = await prisma.workflow.findUnique({
    where: { id: params.workflowId, userId },
  });
  if (!workflow) {
    throw new Error('Workflow not found');
  }

  const parsed = JSON.parse(workflow.definition) as { nodes?: AppNode[]; edges?: unknown[]; viewport?: unknown };
  if (!Array.isArray(parsed.nodes)) {
    throw new Error('Invalid workflow definition');
  }

  let updated = false;
  parsed.nodes = parsed.nodes.map((node) => {
    if (node.id !== params.nodeId) return node;
    updated = true;
    return {
      ...node,
      data: {
        ...node.data,
        inputs: {
          ...node.data.inputs,
          Selector: params.healedSelector,
        },
      },
    };
  });

  if (!updated) {
    throw new Error(`Node ${params.nodeId} not found in workflow`);
  }

  const nextDefinition = JSON.stringify(parsed);

  const latestVersion = await prisma.workflowVersion.findFirst({
    where: { workflowId: workflow.id, userId },
    orderBy: { version: 'desc' },
    select: { version: true },
  });

  await prisma.$transaction([
    prisma.workflow.update({
      where: { id: workflow.id, userId },
      data: { definition: nextDefinition },
    }),
    prisma.workflowVersion.create({
      data: {
        workflowId: workflow.id,
        userId,
        version: (latestVersion?.version ?? 0) + 1,
        definition: nextDefinition,
        changeNote: `Applied AI-healed selector on node ${params.nodeId}`,
      },
    }),
  ]);

  revalidatePath(`/workflow/editor/${workflow.id}`);
  return { ok: true };
}
