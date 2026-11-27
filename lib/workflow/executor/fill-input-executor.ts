import { FillInputTask } from '@/lib/workflow/task/fill-input';
import { ExecutionEnvironment } from '@/types/executor';
import { failExecutor, requirePage } from '@/lib/workflow/executor/executor-helpers';
import { resolveResilientLocator } from '@/lib/workflow/self-healing';

export async function FillInputExecutor(
  environment: ExecutionEnvironment<typeof FillInputTask>
): Promise<boolean> {
  try {
    const selector = environment.getInput('Selector');
    if (!selector) {
      environment.log.error('input->selector not defined');
      return false;
    }

    const value = environment.getInput('Value');
    if (value === undefined || value === null) {
      environment.log.error('input->value not defined');
      return false;
    }

    const page = requirePage(environment);
    if (!page) return false;

    const { locator, effectiveSelector } = await resolveResilientLocator(environment, page, {
      selector,
      intent: 'Fill text input or textarea element',
      timeoutMs: 10_000,
      waitForState: 'visible',
    });

    await locator.fill(value, { timeout: 10_000 });
    environment.log.info(`Filled input (${effectiveSelector})`);
    return true;
  } catch (error: unknown) {
    return failExecutor(environment, error);
  }
}
