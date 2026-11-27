import { A11ySnapshotTask } from '@/lib/workflow/task/a11y-snapshot';
import { ExecutionEnvironment } from '@/types/executor';
import { failExecutor, requirePage } from '@/lib/workflow/executor/executor-helpers';
import { exceedsUtf8Limit } from '@/lib/workflow/output-limits';

export async function A11ySnapshotExecutor(
  environment: ExecutionEnvironment<typeof A11ySnapshotTask>
): Promise<boolean> {
  try {
    const page = requirePage(environment);
    if (!page) return false;

    const rootSelector = environment.getInput('Selector')?.trim() || 'body';
    const locator = page.locator(rootSelector).first();
    const snapshot = await locator.ariaSnapshot();

    if (!snapshot || !snapshot.trim()) {
      environment.log.error(`Empty accessibility snapshot for selector '${rootSelector}'`);
      return false;
    }

    if (exceedsUtf8Limit(snapshot)) {
      environment.log.error('Accessibility snapshot exceeds the maximum persisted output size');
      return false;
    }

    environment.log.info(`Captured ARIA snapshot (${Buffer.byteLength(snapshot, 'utf8')} bytes)`);
    environment.setOutput('Snapshot', snapshot);
    return true;
  } catch (error: unknown) {
    return failExecutor(environment, error);
  }
}
