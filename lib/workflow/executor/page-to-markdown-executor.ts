import * as cheerio from 'cheerio';
import TurndownService from 'turndown';

import { PageToMarkdownTask } from '@/lib/workflow/task/page-to-markdown';
import { ExecutionEnvironment } from '@/types/executor';
import { failExecutor, requirePage } from '@/lib/workflow/executor/executor-helpers';
import { exceedsUtf8Limit } from '@/lib/workflow/output-limits';

const STRIP_SELECTORS = [
  'script',
  'style',
  'noscript',
  'svg',
  'iframe',
  'canvas',
  'template',
  '[aria-hidden="true"]',
];

export function htmlToCleanMarkdown(rawHtml: string, scopeSelector?: string): {
  markdown: string;
  rawBytes: number;
  markdownBytes: number;
} {
  const rawBytes = Buffer.byteLength(rawHtml, 'utf8');
  const $ = cheerio.load(rawHtml);

  for (const selector of STRIP_SELECTORS) {
    $(selector).remove();
  }

  let targetHtml = '';
  if (scopeSelector && scopeSelector.trim()) {
    const scoped = $(scopeSelector.trim()).first();
    targetHtml = scoped.length > 0 ? scoped.html() || '' : '';
  } else {
    targetHtml = $('main').first().html() || $('body').html() || $.root().html() || '';
  }

  const turndown = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
  });
  turndown.remove(['script', 'style', 'noscript']);

  const markdown = turndown
    .turndown(targetHtml)
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const markdownBytes = Buffer.byteLength(markdown, 'utf8');
  return { markdown, rawBytes, markdownBytes };
}

export async function PageToMarkdownExecutor(
  environment: ExecutionEnvironment<typeof PageToMarkdownTask>
): Promise<boolean> {
  try {
    const page = requirePage(environment);
    if (!page) return false;

    const scopeSelector = environment.getInput('Selector');
    const html = await page.content();

    const { markdown, rawBytes, markdownBytes } = htmlToCleanMarkdown(html, scopeSelector);
    if (!markdown) {
      environment.log.error('No content found to convert to Markdown');
      return false;
    }

    if (exceedsUtf8Limit(markdown)) {
      environment.log.error('Generated Markdown exceeds the maximum persisted output size');
      return false;
    }

    const savingsPct = rawBytes > 0 ? Math.max(0, Math.round((1 - markdownBytes / rawBytes) * 100)) : 0;
    environment.log.info(
      `Converted HTML (${rawBytes} bytes) to Markdown (${markdownBytes} bytes, ~${savingsPct}% smaller)`
    );
    environment.setOutput('Markdown', markdown);
    return true;
  } catch (error: unknown) {
    return failExecutor(environment, error);
  }
}
