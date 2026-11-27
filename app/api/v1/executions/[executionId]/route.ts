import { NextRequest, NextResponse } from 'next/server';

import prisma from '@/lib/prisma';
import { authenticateApiKey } from '@/lib/auth/api-key';
import { formatApiExecution } from '@/lib/mcp/workflow-tools';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ executionId: string }> },
) {
  const authResult = await authenticateApiKey(request, 'workflows:run');
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }

  const { executionId } = await context.params;
  if (!executionId) {
    return NextResponse.json({ error: 'executionId is required' }, { status: 400 });
  }

  const exec = await prisma.workflowExecution.findFirst({
    where: { id: executionId, userId: authResult.key.userId },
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
    return NextResponse.json({ error: 'Execution not found' }, { status: 404 });
  }

  return NextResponse.json(formatApiExecution(exec));
}
