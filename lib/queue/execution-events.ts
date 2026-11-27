import { redisConnection, redisProducerConnection } from '@/lib/queue/client';
import type { HealEventMetadata } from '@/types/executor';
import type { LogLevel } from '@/types/log';

export type ExecutionStreamEvent =
  | {
      type: 'execution:started';
      executionId: string;
      status: string;
      startedAt: string;
    }
  | {
      type: 'execution:completed';
      executionId: string;
      status: string;
      completedAt: string;
      creditsConsumed: number;
    }
  | {
      type: 'phase:started';
      executionId: string;
      phaseId: string;
      name: string;
      number: number;
      startedAt: string;
    }
  | {
      type: 'phase:log';
      executionId: string;
      phaseId: string;
      level: LogLevel;
      message: string;
      timestamp: string;
    }
  | {
      type: 'phase:healed';
      executionId: string;
      phaseId: string;
      heal: HealEventMetadata;
    }
  | {
      type: 'phase:screenshot';
      executionId: string;
      phaseId: string;
      name: string;
      screenshot: string;
    }
  | {
      type: 'phase:completed';
      executionId: string;
      phaseId: string;
      status: string;
      completedAt: string;
      creditsConsumed: number;
    };

export function executionChannel(executionId: string): string {
  return `aiscrape:exec:${executionId}`;
}

export async function publishExecutionEvent(
  executionId: string | undefined,
  event: ExecutionStreamEvent,
): Promise<void> {
  if (!executionId || process.env.NODE_ENV === 'test') {
    return;
  }

  try {
    await redisProducerConnection.publish(executionChannel(executionId), JSON.stringify(event));
  } catch (error) {
    // Live streaming is best-effort; never fail workflow execution if Pub/Sub is unavailable.
    console.debug('publishExecutionEvent skipped:', error instanceof Error ? error.message : String(error));
  }
}

export async function subscribeExecutionEvents(
  executionId: string,
  onEvent: (event: ExecutionStreamEvent) => void,
): Promise<() => Promise<void>> {
  const subscriber = redisConnection.duplicate({
    maxRetriesPerRequest: 1,
    lazyConnect: true,
  });

  const channel = executionChannel(executionId);

  subscriber.on('message', (msgChannel: string, payload: string) => {
    if (msgChannel !== channel) return;
    try {
      const parsed = JSON.parse(payload) as ExecutionStreamEvent;
      onEvent(parsed);
    } catch {
      // Ignore malformed events
    }
  });

  await subscriber.subscribe(channel);

  let closed = false;
  return async () => {
    if (closed) return;
    closed = true;
    try {
      await subscriber.unsubscribe(channel);
    } catch {
      // Ignore unsubscribe errors on teardown
    }
    try {
      await subscriber.quit();
    } catch {
      subscriber.disconnect();
    }
  };
}
