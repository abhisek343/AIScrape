import { WaitForElementTask } from '@/lib/workflow/task/wait-for-element';
import { ExecutionEnvironment } from '@/types/executor';
import { requirePage } from '@/lib/workflow/executor/executor-helpers';
import { resolveResilientLocator } from '@/lib/workflow/self-healing';

const MAX_SELECTOR_LENGTH = 1000;
const DEFAULT_TIMEOUT = 30_000;

function validateWaitForElementInputs(selector: string, visibility: string): { valid: boolean; error?: string } {
  if (!selector || typeof selector !== 'string' || selector.trim().length === 0) {
    return { valid: false, error: 'Selector is required and must be a non-empty string' };
  }
  if (selector.length > MAX_SELECTOR_LENGTH) {
    return { valid: false, error: `Selector exceeds maximum length of ${MAX_SELECTOR_LENGTH}` };
  }
  if (!visibility || !['visible', 'hidden'].includes(visibility)) {
    return { valid: false, error: 'Visibility must be either "visible" or "hidden"' };
  }
  return { valid: true };
}

export async function WaitForElementExecutor(
  environment: ExecutionEnvironment<typeof WaitForElementTask>
): Promise<boolean> {
  const selector = environment.getInput('Selector');
  const visibility = environment.getInput('Visibility');
  const timeoutInput = environment.getInput('Timeout');
  const timeout = timeoutInput ? parseInt(timeoutInput, 10) : DEFAULT_TIMEOUT;

  if (Number.isNaN(timeout) || timeout < 1000 || timeout > 300_000) {
    environment.log.error('Invalid timeout. Must be between 1000ms and 300000ms');
    return false;
  }

  try {
    const page = requirePage(environment);
    if (!page) return false;

    const validation = validateWaitForElementInputs(selector, visibility);
    if (!validation.valid) {
      environment.log.error(`Wait for element validation failed: ${validation.error}`);
      return false;
    }

    environment.log.info(`Waiting for element '${selector}' to become ${visibility}`);

    const { effectiveSelector } = await resolveResilientLocator(environment, page, {
      selector,
      intent: `Wait for element to become ${visibility}`,
      timeoutMs: timeout,
      waitForState: visibility === 'hidden' ? 'hidden' : 'visible',
      allowSelfHeal: visibility === 'visible',
    });

    environment.log.info(`Element ${effectiveSelector} became ${visibility}`);
    return true;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    environment.log.error(`Wait for element failed: ${message}`);
    return false;
  }
}
