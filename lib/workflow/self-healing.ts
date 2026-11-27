import { generateText, Output } from 'ai';
import type { Locator, Page } from 'playwright';
import { z } from 'zod';

import prisma from '@/lib/prisma';
import { getPlatformDefaultModel } from '@/lib/ai/provider-factory';
import type { ExecutionEnvironment, HealEventMetadata } from '@/types/executor';
import { publishExecutionEvent } from '@/lib/queue/execution-events';

const MAX_ARIA_SNAPSHOT_CHARS = 16_000;
const DEFAULT_DIRECT_TIMEOUT_MS = 5_000;
const HEAL_AI_TIMEOUT_MS = 25_000;

const HealProposalSchema = z.object({
  selector: z.string().min(1).max(400),
  confidence: z.number().min(0).max(1),
  reasoning: z.string().min(1).max(300),
});

export type ResilientLocatorOptions = {
  selector: string;
  intent: string;
  timeoutMs?: number;
  allowSelfHeal?: boolean;
  waitForState?: 'attached' | 'visible' | 'hidden';
};

export type ResilientLocatorResult = {
  locator: Locator;
  effectiveSelector: string;
  healed: HealEventMetadata | null;
};

/**
 * Deterministic Chaos Lab selector mutation used to simulate real-world DOM
 * class/id drift during active chaos testing so self-healing can be proven live.
 */
export function mutateSelectorForChaos(selector: string): string {
  const trimmed = selector.trim();
  if (!trimmed) return '[data-chaos-drift="missing"]';
  return `${trimmed}__chaos_drift_404`;
}

async function isLocatorPresent(page: Page, selector: string, timeoutMs: number, state: 'attached' | 'visible' | 'hidden'): Promise<boolean> {
  try {
    const loc = page.locator(selector).first();
    await loc.waitFor({ state, timeout: timeoutMs });
    return true;
  } catch {
    return false;
  }
}

async function capturePageContextForHealing(page: Page): Promise<{ aria: string; candidates: string }> {
  let aria = '';
  try {
    aria = await page.locator('body').ariaSnapshot();
    if (aria.length > MAX_ARIA_SNAPSHOT_CHARS) {
      aria = aria.slice(0, MAX_ARIA_SNAPSHOT_CHARS) + '\n...[truncated]';
    }
  } catch {
    aria = '(aria snapshot unavailable)';
  }

  let candidates = '';
  try {
    const items = await page.evaluate(() => {
      const els = Array.from(
        document.querySelectorAll('a, button, input, textarea, select, [role], [data-testid], h1, h2, h3, label')
      ).slice(0, 80);
      return els.map((el) => {
        const tag = el.tagName.toLowerCase();
        const id = el.id ? `#${el.id}` : '';
        const testId = el.getAttribute('data-testid') ? `[data-testid="${el.getAttribute('data-testid')}"]` : '';
        const role = el.getAttribute('role') ? `[role="${el.getAttribute('role')}"]` : '';
        const ariaLabel = el.getAttribute('aria-label') ? `[aria-label="${el.getAttribute('aria-label')}"]` : '';
        const name = el.getAttribute('name') ? `[name="${el.getAttribute('name')}"]` : '';
        const classes = typeof el.className === 'string' && el.className.trim()
          ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.')
          : '';
        const text = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60);
        return `${tag}${id}${testId}${role}${ariaLabel}${name}${classes} :: "${text}"`;
      });
    });
    candidates = items.join('\n');
  } catch {
    candidates = '(DOM candidates unavailable)';
  }

  return { aria, candidates };
}

/**
 * Resolves a Playwright Locator with automatic cache lookup and AI-powered
 * self-healing fallback when a CSS selector breaks on a changed page.
 */
export async function resolveResilientLocator(
  environment: ExecutionEnvironment<any>,
  page: Page,
  options: ResilientLocatorOptions,
): Promise<ResilientLocatorResult> {
  const {
    selector: originalSelector,
    intent,
    timeoutMs = DEFAULT_DIRECT_TIMEOUT_MS,
    allowSelfHeal = true,
    waitForState = 'attached',
  } = options;

  const workflowId = environment.getWorkflowId?.();
  const userId = environment.getUserId();
  const nodeId = environment.getNodeId?.() || 'unknown-node';
  const executionId = environment.getExecutionId();
  const phaseId = environment.getPhaseId();
  const chaosConfig = environment.getChaosConfig?.();

  // Optional Chaos Lab v2 fault injection: simulate selector drift
  const candidateInitialSelector = chaosConfig?.injectSelectorDrift
    ? mutateSelectorForChaos(originalSelector)
    : originalSelector;

  if (chaosConfig?.injectSelectorDrift) {
    environment.log.warn(
      `Chaos Lab fault active: simulating selector drift ('${originalSelector}' -> '${candidateInitialSelector}')`
    );
  }

  // 1. Fast path: try cached healed selector (if workflow/user context exists and not simulating fresh drift)
  if (allowSelfHeal && workflowId && userId && !chaosConfig?.injectSelectorDrift) {
    try {
      const cached = await prisma.workflowSelectorCache.findUnique({
        where: {
          workflowId_nodeId_originalSelector: {
            workflowId,
            nodeId,
            originalSelector,
          },
        },
      });

      if (cached && (await isLocatorPresent(page, cached.healedSelector, Math.min(timeoutMs, 3_000), waitForState))) {
        const healEvent: HealEventMetadata = {
          originalSelector,
          healedSelector: cached.healedSelector,
          confidence: cached.confidence,
          reasoning: cached.reasoning || 'Loaded from verified AI selector cache',
          source: 'cache',
          nodeId,
        };
        environment.recordHealEvent?.(healEvent);
        environment.log.info(
          `Self-heal cache hit ($0 AI cost): '${originalSelector}' -> '${cached.healedSelector}'`
        );

        void prisma.workflowSelectorCache
          .update({
            where: { id: cached.id },
            data: { hitCount: { increment: 1 } },
          })
          .catch(() => {});

        void publishExecutionEvent(executionId, {
          type: 'phase:healed',
          executionId: executionId || '',
          phaseId,
          heal: healEvent,
        });

        return {
          locator: page.locator(cached.healedSelector).first(),
          effectiveSelector: cached.healedSelector,
          healed: healEvent,
        };
      }
    } catch {
      // Cache lookup is best-effort; continue to direct attempt
    }
  }

  // 2. Direct attempt on initial selector
  if (await isLocatorPresent(page, candidateInitialSelector, timeoutMs, waitForState)) {
    return {
      locator: page.locator(candidateInitialSelector).first(),
      effectiveSelector: candidateInitialSelector,
      healed: null,
    };
  }

  // 3. AI Self-Healing Fallback
  if (!allowSelfHeal || waitForState === 'hidden') {
    throw new Error(`Element with selector '${candidateInitialSelector}' not found`);
  }

  // If chaos injected drift, also check whether originalSelector itself works as ground truth
  // only after AI healing is attempted (or let AI find it from the live DOM/ARIA tree).
  const resolvedModel = getPlatformDefaultModel();
  if (!resolvedModel) {
    throw new Error(
      `Element '${candidateInitialSelector}' not found and AI self-healing is unavailable (GOOGLE_API_KEY not configured)`
    );
  }

  environment.log.warn(
    `Selector '${candidateInitialSelector}' not found. Invoking AI self-healing (${resolvedModel.provider}/${resolvedModel.modelId})...`
  );

  const { aria, candidates } = await capturePageContextForHealing(page);
  const abortController = new AbortController();
  const timer = setTimeout(() => abortController.abort(), HEAL_AI_TIMEOUT_MS);

  let proposal: z.infer<typeof HealProposalSchema>;
  try {
    const aiResult = await generateText({
      model: resolvedModel.model,
      abortSignal: abortController.signal,
      output: Output.object({ schema: HealProposalSchema }),
      prompt: [
        'A browser automation CSS selector broke because the webpage DOM changed.',
        'Find the best replacement CSS selector (or Playwright locator) for the intended element.',
        'Prefer stable attributes like #id, [data-testid=...], [aria-label=...], [name=...], or semantic tag+text.',
        '',
        `BROKEN SELECTOR: ${candidateInitialSelector}`,
        `ORIGINAL SELECTOR HINT: ${originalSelector}`,
        `ACTION INTENT: ${intent}`,
        `PAGE URL: ${page.url()}`,
        '',
        'CANDIDATE ELEMENTS ON PAGE:',
        candidates,
        '',
        'ACCESSIBILITY SNAPSHOT:',
        aria,
      ].join('\n'),
    });
    proposal = aiResult.output;
  } finally {
    clearTimeout(timer);
  }

  const healedSelector = proposal.selector.trim();
  const verified = await isLocatorPresent(page, healedSelector, 4_000, waitForState);
  if (!verified) {
    throw new Error(
      `AI self-healing proposed '${healedSelector}' (confidence ${Math.round(proposal.confidence * 100)}%) but it did not match on the page`
    );
  }

  const healEvent: HealEventMetadata = {
    originalSelector,
    healedSelector,
    confidence: proposal.confidence,
    reasoning: proposal.reasoning,
    source: 'ai',
    nodeId,
  };

  environment.recordHealEvent?.(healEvent);
  environment.log.info(
    `Self-healed selector via AI (${Math.round(proposal.confidence * 100)}% confidence): '${originalSelector}' -> '${healedSelector}' (${proposal.reasoning})`
  );

  if (workflowId && userId) {
    void prisma.workflowSelectorCache
      .upsert({
        where: {
          workflowId_nodeId_originalSelector: {
            workflowId,
            nodeId,
            originalSelector,
          },
        },
        update: {
          healedSelector,
          confidence: proposal.confidence,
          reasoning: proposal.reasoning,
          lastHealedAt: new Date(),
        },
        create: {
          workflowId,
          userId,
          nodeId,
          originalSelector,
          healedSelector,
          confidence: proposal.confidence,
          reasoning: proposal.reasoning,
        },
      })
      .catch(() => {});
  }

  void publishExecutionEvent(executionId, {
    type: 'phase:healed',
    executionId: executionId || '',
    phaseId,
    heal: healEvent,
  });

  return {
    locator: page.locator(healedSelector).first(),
    effectiveSelector: healedSelector,
    healed: healEvent,
  };
}
