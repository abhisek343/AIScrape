import { ExecutionEnvironment } from '@/types/executor';
import { failExecutor, requirePage } from '@/lib/workflow/executor/executor-helpers';
import { SetViewportTask } from '@/lib/workflow/task/set-viewport';

export async function SetViewportExecutor(
  environment: ExecutionEnvironment<typeof SetViewportTask>
): Promise<boolean> {
  try {
    const widthStr = environment.getInput('Width');
    const heightStr = environment.getInput('Height');

    const width = Number(widthStr || 1280);
    const height = Number(heightStr || 720);

    const page = requirePage(environment);
    if (!page) return false;

    await page.setViewportSize({ width, height });
    return true;
  } catch (error: unknown) {
    return failExecutor(environment, error);
  }
}
