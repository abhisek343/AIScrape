import { NextRequest, NextResponse } from 'next/server';

import { authenticateApiKey } from '@/lib/auth/api-key';
import {
  enqueuePublishedWorkflowForApi,
  waitForExecutionResult,
} from '@/lib/mcp/workflow-tools';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ workflowId: string }> },
) {
  const authResult = await authenticateApiKey(request, 'workflows:run');
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }

  const { workflowId } = await context.params;
  if (!workflowId) {
    return NextResponse.json({ error: 'workflowId is required' }, { status: 400 });
  }

  let body: { inputs?: Record<string, unknown>; mode?: 'sync' | 'async'; timeoutMs?: number } = {};
  try {
    const raw = await request.text();
    if (raw.trim()) {
      body = JSON.parse(raw);
    }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
  }

  try {
    const execution = await enqueuePublishedWorkflowForApi({
      userId: authResult.key.userId,
      workflowId,
      inputs: body.inputs,
      trigger: 'API',
    });

    if (body.mode === 'sync') {
      const result = await waitForExecutionResult(
        execution.id,
        authResult.key.userId,
        body.timeoutMs ?? 45_000,
      );
      return NextResponse.json(result, { status: 200 });
    }

    return NextResponse.json(
      {
        executionId: execution.id,
        workflowId,
        status: execution.status,
        pollUrl: `/api/v1/executions/${execution.id}`,
      },
      { status: 202 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = message.includes('not found') ? 404 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
