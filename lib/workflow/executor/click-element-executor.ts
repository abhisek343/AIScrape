import { ClickElementTask } from '@/lib/workflow/task/click-element';
import { ExecutionEnvironment } from '@/types/executor';
import { failExecutor, requirePage } from '@/lib/workflow/executor/executor-helpers';
import { resolveResilientLocator } from '@/lib/workflow/self-healing';

const MAX_SELECTOR_LENGTH = 1000;
const FORBIDDEN_SELECTORS = [
  'script',
  'iframe',
  'object',
  'embed',
  'applet',
  'meta',
  'link',
  'style',
  'title',
  'head',
];

function validateSelector(selector: string): { valid: boolean; error?: string } {
  if (!selector || typeof selector !== 'string' || selector.trim().length === 0) {
    return { valid: false, error: 'Selector is required and must be a non-empty string' };
  }
  if (selector.length > MAX_SELECTOR_LENGTH) {
    return { valid: false, error: `Selector exceeds maximum length of ${MAX_SELECTOR_LENGTH}` };
  }
  const lower = selector.toLowerCase();
  for (const forbidden of FORBIDDEN_SELECTORS) {
    if (new RegExp(`(^|[\\s>+~,(])${forbidden}([\\s.#\\[:>+~,)]|$)`).test(lower)) {
      return { valid: false, error: `Selector cannot target '${forbidden}' elements` };
    }
  }
  return { valid: true };
}

export async function ClickElementExecutor(
  environment: ExecutionEnvironment<typeof ClickElementTask>
): Promise<boolean> {
  try {
    const selector = environment.getInput('Selector');
    const page = requirePage(environment);
    if (!page) return false;

    if (!selector) {
      environment.log.error('input->selector not defined');
      return false;
    }

    const validation = validateSelector(selector);
    if (!validation.valid) {
      environment.log.error(`Selector validation failed: ${validation.error}`);
      return false;
    }

    environment.log.info(`Clicking element with selector: ${selector}`);

    const { locator, effectiveSelector } = await resolveResilientLocator(environment, page, {
      selector,
      intent: 'Click target button, link, or interactive control',
      timeoutMs: 10_000,
      waitForState: 'visible',
    });

    await locator.click({ timeout: 10_000 });
    environment.log.info(`Element clicked successfully (${effectiveSelector})`);
    return true;
  } catch (error: unknown) {
    return failExecutor(environment, error);
  }
}
