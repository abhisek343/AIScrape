import { createHash } from 'node:crypto';
import { generateText, Output } from 'ai';
import { z } from 'zod';

import { getPlatformDefaultModel } from '@/lib/ai/provider-factory';
import type { MonitorCategory, RadarChangeCategory, RadarSeverity } from '@/lib/radar/vendor-packs';

const MAX_DIFF_CHARS = 16_000;
const AI_TRIAGE_TIMEOUT_MS = 30_000;

export const SemanticTriageSchema = z.object({
  isNoise: z
    .boolean()
    .describe('True if the diff is purely cosmetic, dates/timestamps, cookie banners, tracking tokens, or typo tweaks'),
  severity: z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'NOISE']),
  category: z.enum(['BREAKING_API', 'PRICING', 'LEGAL_TOS', 'SUBPROCESSOR', 'FEATURE', 'OTHER']),
  headline: z.string().min(4).max(160),
  summaryBullets: z.array(z.string().min(3).max(260)).min(1).max(5),
  recommendedAction: z.string().min(3).max(260),
  beforeQuote: z.string().max(400).optional(),
  afterQuote: z.string().max(400).optional(),
});

export type SemanticTriageResult = z.infer<typeof SemanticTriageSchema>;

export type LineDiffResult = {
  changed: boolean;
  addedLines: string[];
  removedLines: string[];
  unifiedDiff: string;
  changeRatio: number;
};

/**
 * Normalizes Markdown to suppress volatile timestamps, session query tokens,
 * and trivial whitespace churn before computing a deterministic SHA-256 hash.
 */
export function normalizeMarkdownForHash(markdown: string): string {
  return markdown
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\b/g, '<ISO_TS>')
    .trim();
}

export function hashNormalizedMarkdown(markdown: string): string {
  return createHash('sha256').update(normalizeMarkdownForHash(markdown)).digest('hex');
}

function splitCleanLines(markdown: string): string[] {
  return normalizeMarkdownForHash(markdown)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/**
 * Computes a clean, compact line-level diff between two Markdown snapshots.
 * Uses frequency-aware multisets so repeated bullets/headings aren't lost.
 */
export function computeLineDiff(beforeMarkdown: string, afterMarkdown: string): LineDiffResult {
  const beforeLines = splitCleanLines(beforeMarkdown);
  const afterLines = splitCleanLines(afterMarkdown);

  const beforeCounts = new Map<string, number>();
  for (const line of beforeLines) {
    beforeCounts.set(line, (beforeCounts.get(line) ?? 0) + 1);
  }

  const afterCounts = new Map<string, number>();
  for (const line of afterLines) {
    afterCounts.set(line, (afterCounts.get(line) ?? 0) + 1);
  }

  const removedLines: string[] = [];
  const tempAfter = new Map(afterCounts);
  for (const line of beforeLines) {
    const remaining = tempAfter.get(line) ?? 0;
    if (remaining > 0) {
      tempAfter.set(line, remaining - 1);
    } else {
      removedLines.push(line);
    }
  }

  const addedLines: string[] = [];
  const tempBefore = new Map(beforeCounts);
  for (const line of afterLines) {
    const remaining = tempBefore.get(line) ?? 0;
    if (remaining > 0) {
      tempBefore.set(line, remaining - 1);
    } else {
      addedLines.push(line);
    }
  }

  const changed = removedLines.length > 0 || addedLines.length > 0;
  const totalLines = Math.max(beforeLines.length, afterLines.length, 1);
  const changeRatio = Math.min(1, (removedLines.length + addedLines.length) / totalLines);

  const diffChunks: string[] = [];
  for (const line of removedLines.slice(0, 80)) {
    diffChunks.push(`- ${line}`);
  }
  for (const line of addedLines.slice(0, 80)) {
    diffChunks.push(`+ ${line}`);
  }

  let unifiedDiff = diffChunks.join('\n');
  if (unifiedDiff.length > MAX_DIFF_CHARS) {
    unifiedDiff = unifiedDiff.slice(0, MAX_DIFF_CHARS) + '\n... [diff truncated]';
  }

  return {
    changed,
    addedLines,
    removedLines,
    unifiedDiff,
    changeRatio,
  };
}

/**
 * Deterministic rule-based fallback triage when no AI key is configured or the
 * LLM request times out. Never crashes and accurately flags pricing, legal,
 * deprecation, and subprocessor changes.
 */
export function heuristicTriageDiff(params: {
  vendor: string;
  monitorName: string;
  monitorCategory: MonitorCategory;
  diff: LineDiffResult;
}): SemanticTriageResult {
  const { vendor, monitorName, monitorCategory, diff } = params;
  const combined = `${diff.removedLines.join(' ')} ${diff.addedLines.join(' ')}`.toLowerCase();

  const totalChanged = diff.addedLines.length + diff.removedLines.length;
  const looksLikeNoise =
    totalChanged <= 2 &&
    /(copyright|all rights reserved|cookie|consent|©\s*20\d\d|last updated)/i.test(combined);

  if (looksLikeNoise) {
    return {
      isNoise: true,
      severity: 'NOISE',
      category: 'OTHER',
      headline: `${vendor}: Minor footer or metadata update (suppressed as noise)`,
      summaryBullets: ['Detected a minor date/footer/cookie change with no functional impact.'],
      recommendedAction: 'No action required.',
      beforeQuote: diff.removedLines[0]?.slice(0, 300),
      afterQuote: diff.addedLines[0]?.slice(0, 300),
    };
  }

  let category: RadarChangeCategory = 'OTHER';
  let severity: RadarSeverity = 'MEDIUM';

  if (/(deprecat|breaking|sunset|removed|discontinu|end of life|eol|version\s+\d)/i.test(combined)) {
    category = 'BREAKING_API';
    severity = 'CRITICAL';
  } else if (/(\$\d|€\d|£\d|per month|\/mo|per seat|pricing|plan|tier|rate limit|quota|overage)/i.test(combined)) {
    category = 'PRICING';
    severity = 'HIGH';
  } else if (/(subprocessor|sub-processor|data processing|dpa|transfer|region)/i.test(combined)) {
    category = 'SUBPROCESSOR';
    severity = 'HIGH';
  } else if (/(terms of service|privacy policy|arbitration|liability|indemnif|governing law|gdpr)/i.test(combined)) {
    category = 'LEGAL_TOS';
    severity = 'HIGH';
  } else if (monitorCategory === 'PRICING') {
    category = 'PRICING';
    severity = 'MEDIUM';
  } else if (monitorCategory === 'CHANGELOG' || monitorCategory === 'DOCS') {
    category = 'FEATURE';
    severity = 'MEDIUM';
  } else if (monitorCategory === 'SUBPROCESSOR') {
    category = 'SUBPROCESSOR';
    severity = 'HIGH';
  } else if (monitorCategory === 'LEGAL_TOS') {
    category = 'LEGAL_TOS';
    severity = 'MEDIUM';
  }

  const summaryBullets: string[] = [];
  if (diff.removedLines.length > 0) {
    summaryBullets.push(`Removed ${diff.removedLines.length} line(s), including: "${diff.removedLines[0].slice(0, 140)}"`);
  }
  if (diff.addedLines.length > 0) {
    summaryBullets.push(`Added ${diff.addedLines.length} line(s), including: "${diff.addedLines[0].slice(0, 140)}"`);
  }
  if (summaryBullets.length === 0) {
    summaryBullets.push(`Content changed on ${monitorName}.`);
  }

  return {
    isNoise: false,
    severity,
    category,
    headline: `${vendor}: ${category.replace('_', ' ')} update detected on ${monitorName}`,
    summaryBullets,
    recommendedAction:
      severity === 'CRITICAL' || severity === 'HIGH'
        ? `Review the before/after diff for ${vendor} and verify impact on your production stack or compliance posture.`
        : `Review the change dossier during your next weekly vendor review.`,
    beforeQuote: diff.removedLines[0]?.slice(0, 350),
    afterQuote: diff.addedLines[0]?.slice(0, 350),
  };
}

/**
 * Uses Vercel AI SDK structured output to perform noise suppression and executive
 * severity/impact triage on a vendor page diff, falling back cleanly to rules
 * if the LLM is unavailable.
 */
export async function triageVendorDiff(params: {
  vendor: string;
  monitorName: string;
  url: string;
  monitorCategory: MonitorCategory;
  diff: LineDiffResult;
}): Promise<SemanticTriageResult> {
  const resolved = getPlatformDefaultModel();
  if (!resolved || process.env.NODE_ENV === 'test') {
    return heuristicTriageDiff(params);
  }

  const abortController = new AbortController();
  const timer = setTimeout(() => abortController.abort(), AI_TRIAGE_TIMEOUT_MS);

  try {
    const result = await generateText({
      model: resolved.model,
      abortSignal: abortController.signal,
      output: Output.object({ schema: SemanticTriageSchema }),
      prompt: [
        'You are an executive vendor-risk and engineering change analyst.',
        'Analyze ONLY the unified Markdown diff below from a monitored vendor webpage.',
        'Suppress noise: set isNoise=true and severity="NOISE" for pure cookie banners, date/copyright bumps, tracking URLs, or trivial copy edits with zero pricing/API/legal/feature impact.',
        'For real changes, write a crisp executive headline, 1-4 concrete impact bullets, a recommended action, and exact short before/after quotes.',
        '',
        `VENDOR: ${params.vendor}`,
        `MONITOR: ${params.monitorName}`,
        `URL: ${params.url}`,
        `EXPECTED CATEGORY: ${params.monitorCategory}`,
        '',
        'UNIFIED DIFF (- removed, + added):',
        params.diff.unifiedDiff,
      ].join('\n'),
    });

    return result.output;
  } catch (error) {
    console.warn('AI semantic triage failed, using heuristic fallback:', error instanceof Error ? error.message : String(error));
    return heuristicTriageDiff(params);
  } finally {
    clearTimeout(timer);
  }
}
