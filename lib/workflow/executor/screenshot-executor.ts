import { ExecutionEnvironment } from '@/types/executor';
import { MAX_SCREENSHOT_BYTES } from '@/lib/workflow/output-limits';
import { ScreenshotTask } from '@/lib/workflow/task/screenshot';
import { failExecutor, requirePage } from '@/lib/workflow/executor/executor-helpers';

export async function ScreenshotExecutor(
  environment: ExecutionEnvironment<typeof ScreenshotTask>
): Promise<boolean> {
  try {
    const selector = environment.getInput('Selector');
    const imageFormat = environment.getInput('Format') || 'png';
    const qualityStr = environment.getInput('Quality');
    const fullPageMode = environment.getInput('Mode') === 'fullpage';

    const page = requirePage(environment);
    if (!page) return false;

    const type = imageFormat === 'jpeg' ? 'jpeg' : 'png';
    const quality = type === 'jpeg' && qualityStr ? Number(qualityStr) : undefined;

    let buffer: Buffer;
    if (fullPageMode || !selector) {
      buffer = await page.screenshot({
        type,
        quality,
        fullPage: true,
      });
    } else {
      const locator = page.locator(selector).first();
      if ((await locator.count()) === 0) {
        environment.log.error(`Element not found: ${selector}`);
        return false;
      }
      buffer = await locator.screenshot({
        type,
        quality,
      });
    }

    if (buffer.byteLength > MAX_SCREENSHOT_BYTES) {
      environment.log.error('Screenshot exceeds the maximum persisted output size');
      return false;
    }

    environment.setOutput('Image (base64)', buffer.toString('base64'));
    return true;
  } catch (error: unknown) {
    return failExecutor(environment, error);
  }
}
