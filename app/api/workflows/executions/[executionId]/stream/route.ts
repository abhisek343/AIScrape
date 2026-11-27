import { NextRequest } from 'next/server';
import { auth } from '@clerk/nextjs/server';

import prisma from '@/lib/prisma';
import { subscribeExecutionEvents } from '@/lib/queue/execution-events';
import { WorkflowExecutionStatus } from '@/types/workflow';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ executionId: string }> },
) {
  const { userId } = await auth();
  if (!userId) {
    return new Response('Unauthorized', { status: 401 });
  }

  const { executionId } = await context.params;
  if (!executionId) {
    return new Response('Missing executionId', { status: 400 });
  }

  const execution = await prisma.workflowExecution.findUnique({
    where: { id: executionId, userId },
    include: {
      phases: {
        orderBy: { number: 'asc' },
        select: {
          id: true,
          name: true,
          number: true,
          status: true,
          startedAt: true,
          completedAt: true,
          creditsConsumed: true,
          healMetadata: true,
          screenshot: true,
        },
      },
    },
  });

  if (!execution) {
    return new Response('Execution not found', { status: 404 });
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      let unsubscribe: (() => Promise<void>) | null = null;
      let heartbeat: ReturnType<typeof setInterval> | null = null;

      const send = (eventName: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(
            encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`),
          );
        } catch {
          closed = true;
        }
      };

      const closeStream = async () => {
        if (closed) return;
        closed = true;
        if (heartbeat) {
          clearInterval(heartbeat);
          heartbeat = null;
        }
        if (unsubscribe) {
          await unsubscribe().catch(() => {});
          unsubscribe = null;
        }
        try {
          controller.close();
        } catch {
          // already closed
        }
      };

      request.signal.addEventListener('abort', () => {
        void closeStream();
      });

      send('snapshot', {
        executionId: execution.id,
        status: execution.status,
        startedAt: execution.startedAt,
        completedAt: execution.completedAt,
        creditsConsumed: execution.creditsConsumed,
        chaosFaultConfig: execution.chaosFaultConfig,
        phases: execution.phases,
      });

      const isTerminal =
        execution.status === WorkflowExecutionStatus.COMPLETED ||
        execution.status === WorkflowExecutionStatus.FAILED;

      if (isTerminal) {
        await closeStream();
        return;
      }

      heartbeat = setInterval(() => {
        if (!closed) {
          try {
            controller.enqueue(encoder.encode(': heartbeat\n\n'));
          } catch {
            void closeStream();
          }
        }
      }, 15_000);

      try {
        unsubscribe = await subscribeExecutionEvents(executionId, (event) => {
          send(event.type, event);
          if (event.type === 'execution:completed') {
            void closeStream();
          }
        });
      } catch (err) {
        send('stream:fallback', {
          reason: err instanceof Error ? err.message : 'Pub/Sub unavailable',
        });
        await closeStream();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
