import { generateText, stepCountIs, tool } from 'ai';
import { z } from 'zod';

import { resolveUserAiModel } from '@/lib/ai/provider-factory';
import { AiBrowserAgentTask } from '@/lib/workflow/task/ai-browser-agent';
import { ExecutionEnvironment } from '@/types/executor';
import { failExecutor, requirePage } from '@/lib/workflow/executor/executor-helpers';
import { validateScrapeTarget } from '@/lib/scraping/target-policy';
import { exceedsUtf8Limit } from '@/lib/workflow/output-limits';

const MAX_ALLOWED_STEPS = 8;
const AGENT_TIMEOUT_MS = 90_000;

export async function AiBrowserAgentExecutor(
  environment: ExecutionEnvironment<typeof AiBrowserAgentTask>
): Promise<boolean> {
  try {
    const page = requirePage(environment);
    if (!page) return false;

    const goal = environment.getInput('Goal')?.trim();
    if (!goal) {
      environment.log.error('Goal is required for AI Browser Agent');
      return false;
    }

    const maxStepsRaw = Number(environment.getInput('Max Steps') || '5');
    const maxSteps = Number.isFinite(maxStepsRaw)
      ? Math.max(1, Math.min(MAX_ALLOWED_STEPS, Math.floor(maxStepsRaw)))
      : 5;

    const credentialsInput = environment.getInput('Credentials');
    const outputSchemaRaw = environment.getInput('Output Schema')?.trim();

    const resolved = await resolveUserAiModel({
      userId: environment.getUserId(),
      credentialId: credentialsInput,
      allowPlatformFallback: true,
    });

    const initialHost = (() => {
      try {
        return new URL(page.url()).hostname.toLowerCase();
      } catch {
        return '';
      }
    })();

    const trace: Array<{ step: number; action: string; detail: string }> = [];
    let stepNum = 0;
    let finalAgentResult: string | null = null;

    const recordTrace = (action: string, detail: string) => {
      stepNum += 1;
      trace.push({ step: stepNum, action, detail });
      environment.log.info(`[Agent step ${stepNum}] ${action}: ${detail}`);
    };

    const abortController = new AbortController();
    const timer = setTimeout(() => abortController.abort(), AGENT_TIMEOUT_MS);

    try {
      environment.log.info(
        `Starting bounded AI Browser Agent (${resolved.provider}/${resolved.modelId}, maxSteps=${maxSteps})`
      );

      const response = await generateText({
        model: resolved.model,
        stopWhen: stepCountIs(maxSteps + 1),
        abortSignal: abortController.signal,
        system: [
          'You are a bounded Playwright browser agent operating inside an AIScrape workflow.',
          `Complete the user's goal in at most ${maxSteps} tool calls.`,
          'Start by inspecting the page with get_aria_snapshot if you need to see controls or content.',
          'Never navigate off the current hostname.',
          outputSchemaRaw
            ? `Format the final result strictly as JSON matching this JSON Schema:\n${outputSchemaRaw}`
            : 'Return the final extracted answer as clean JSON or concise text via finish_with_result.',
        ].join('\n'),
        prompt: `Current URL: ${page.url()}\nGoal: ${goal}`,
        tools: {
          get_aria_snapshot: tool({
            description: 'Read the current page URL, title, and compact ARIA accessibility snapshot.',
            inputSchema: z.object({
              selector: z.string().optional().describe('Optional CSS root selector, defaults to body'),
            }),
            execute: async ({ selector }) => {
              const target = selector?.trim() || 'body';
              const snapshot = await page.locator(target).first().ariaSnapshot();
              const title = await page.title();
              recordTrace('get_aria_snapshot', `${target} (${snapshot.length} chars)`);
              return {
                url: page.url(),
                title,
                snapshot: snapshot.slice(0, 14_000),
              };
            },
          }),
          click_selector: tool({
            description: 'Click an element using a CSS selector or Playwright locator.',
            inputSchema: z.object({
              selector: z.string().min(1),
            }),
            execute: async ({ selector }) => {
              await page.locator(selector).first().click({ timeout: 8_000 });
              recordTrace('click_selector', selector);
              return { ok: true, url: page.url() };
            },
          }),
          fill_selector: tool({
            description: 'Fill an input or textarea element with text.',
            inputSchema: z.object({
              selector: z.string().min(1),
              value: z.string(),
            }),
            execute: async ({ selector, value }) => {
              await page.locator(selector).first().fill(value, { timeout: 8_000 });
              recordTrace('fill_selector', `${selector} = (${value.length} chars)`);
              return { ok: true };
            },
          }),
          scroll_page: tool({
            description: 'Scroll the page down or up by a pixel delta.',
            inputSchema: z.object({
              deltaY: z.number().min(-4000).max(4000).default(800),
            }),
            execute: async ({ deltaY }) => {
              await page.evaluate((y) => window.scrollBy(0, y), deltaY);
              recordTrace('scroll_page', `deltaY=${deltaY}`);
              return { ok: true };
            },
          }),
          navigate_url: tool({
            description: 'Navigate to another URL on the same allowed hostname.',
            inputSchema: z.object({
              url: z.string().url(),
            }),
            execute: async ({ url }) => {
              const syntaxErr = validateScrapeTarget(url);
              if (syntaxErr) {
                return { ok: false, error: `Blocked target URL: ${syntaxErr}` };
              }
              const requestedHost = new URL(url).hostname.toLowerCase();
              if (initialHost && requestedHost !== initialHost) {
                return { ok: false, error: 'Cross-host navigation is disabled for security' };
              }
              await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20_000 });
              recordTrace('navigate_url', url);
              return { ok: true, url: page.url() };
            },
          }),
          finish_with_result: tool({
            description: 'Complete the agent task and return the final extracted result string/JSON.',
            inputSchema: z.object({
              result: z.string(),
            }),
            execute: async ({ result }) => {
              finalAgentResult = result;
              recordTrace('finish_with_result', `${result.length} chars`);
              return { done: true };
            },
          }),
        },
      });

      const output = (finalAgentResult ?? response.text ?? '').trim();
      if (!output) {
        environment.log.error('AI Browser Agent completed without producing a result');
        return false;
      }
      if (exceedsUtf8Limit(output)) {
        environment.log.error('AI Browser Agent output exceeds maximum persisted output size');
        return false;
      }

      environment.setOutput('Result', output);
      environment.setOutput('Trace', JSON.stringify(trace));
      environment.log.info(`AI Browser Agent succeeded in ${trace.length} action(s)`);
      return true;
    } finally {
      clearTimeout(timer);
    }
  } catch (error: unknown) {
    return failExecutor(environment, error);
  }
}
