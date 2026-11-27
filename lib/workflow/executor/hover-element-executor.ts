import { ExecutionEnvironment } from '@/types/executor';
import { failExecutor, requirePage } from '@/lib/workflow/executor/executor-helpers';
import { HoverElementTask } from '@/lib/workflow/task/hover-element';
import { resolveResilientLocator } from '@/lib/workflow/self-healing';

export async function HoverElementExecutor(
  environment: ExecutionEnvironment<typeof HoverElementTask>
): Promise<boolean> {
  try {
    const selector = environment.getInput('Selector');
    if (!selector) {
      environment.log.error('Selector not provided');
      return false;
    }
    const page = requirePage(environment);
    if (!page) return false;

    const { locator } = await resolveResilientLocator(environment, page, {
      selector,
      intent: 'Hover over target element',
      timeoutMs: 10_000,
      waitForState: 'visible',
    });
    await locator.hover({ timeout: 10_000 });
    return true;
  } catch (error: unknown) {
    return failExecutor(environment, error);
  }
}
