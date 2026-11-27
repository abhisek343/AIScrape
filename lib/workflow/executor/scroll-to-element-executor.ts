import { ScrollToElementTask } from '@/lib/workflow/task/scroll-to-element';
import { ExecutionEnvironment } from '@/types/executor';
import { failExecutor, requirePage } from '@/lib/workflow/executor/executor-helpers';
import { resolveResilientLocator } from '@/lib/workflow/self-healing';

export async function ScrollToElementExecutor(
  environment: ExecutionEnvironment<typeof ScrollToElementTask>
): Promise<boolean> {
  try {
    const selector = environment.getInput('Selector');
    if (!selector) {
      environment.log.error('input->selector not defined');
      return false;
    }

    const page = requirePage(environment);
    if (!page) return false;

    const { locator } = await resolveResilientLocator(environment, page, {
      selector,
      intent: 'Scroll target element into view',
      timeoutMs: 10_000,
      waitForState: 'attached',
    });

    await locator.scrollIntoViewIfNeeded({ timeout: 10_000 });
    return true;
  } catch (error: unknown) {
    return failExecutor(environment, error);
  }
}
