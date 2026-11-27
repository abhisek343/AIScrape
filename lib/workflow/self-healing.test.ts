import { mutateSelectorForChaos, resolveResilientLocator } from './self-healing';

jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    workflowSelectorCache: {
      findUnique: jest.fn(),
      update: jest.fn(async () => ({})),
      upsert: jest.fn(async () => ({})),
    },
  },
}));

jest.mock('@/lib/queue/execution-events', () => ({
  publishExecutionEvent: jest.fn(async () => {}),
}));

jest.mock('ai', () => ({
  generateText: jest.fn(),
  Output: {
    object: jest.fn((arg: unknown) => arg),
  },
}));

jest.mock('@/lib/ai/provider-factory', () => ({
  getPlatformDefaultModel: jest.fn(() => ({
    provider: 'google',
    modelId: 'gemini-2.5-flash',
    model: { mocked: true },
  })),
}));

import prisma from '@/lib/prisma';
import { generateText } from 'ai';

function createMockPage(matchingSelectors: Set<string>) {
  return {
    url: () => 'https://example.com/pricing',
    locator: jest.fn((selector: string) => ({
      first: () => ({
        waitFor: jest.fn(async () => {
          if (!matchingSelectors.has(selector)) {
            throw new Error(`Selector not found: ${selector}`);
          }
        }),
      }),
      ariaSnapshot: jest.fn(async () => '- button "Start Free Trial"'),
    })),
    evaluate: jest.fn(async () => ['button[data-testid="cta-start"] :: "Start Free Trial"']),
  } as any;
}

function createMockEnv(overrides: Record<string, unknown> = {}) {
  return {
    getUserId: () => 'user-1',
    getWorkflowId: () => 'wf-1',
    getExecutionId: () => 'exec-1',
    getPhaseId: () => 'phase-1',
    getNodeId: () => 'node-1',
    getChaosConfig: () => undefined,
    recordHealEvent: jest.fn(),
    log: {
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    },
    ...overrides,
  } as any;
}

describe('resolveResilientLocator (Self-Healing Selectors)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('mutates selectors deterministically when Chaos selector drift is active', () => {
    expect(mutateSelectorForChaos('.btn-primary')).toBe('.btn-primary__chaos_drift_404');
  });

  it('uses cached healed selector with $0 AI cost when cache hits', async () => {
    (prisma.workflowSelectorCache.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'cache-1',
      healedSelector: '[data-testid="cta-start"]',
      confidence: 0.96,
      reasoning: 'Matched Start Free Trial button',
    });

    const page = createMockPage(new Set(['[data-testid="cta-start"]']));
    const env = createMockEnv();

    const result = await resolveResilientLocator(env, page, {
      selector: '.old-cta-btn',
      intent: 'Click start CTA',
    });

    expect(result.effectiveSelector).toBe('[data-testid="cta-start"]');
    expect(result.healed?.source).toBe('cache');
    expect(generateText).not.toHaveBeenCalled();
    expect(env.recordHealEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        originalSelector: '.old-cta-btn',
        healedSelector: '[data-testid="cta-start"]',
        source: 'cache',
      }),
    );
  });

  it('recovers via AI fallback when Chaos injects selector drift and persists to cache', async () => {
    (prisma.workflowSelectorCache.findUnique as jest.Mock).mockResolvedValueOnce(null);
    (generateText as jest.Mock).mockResolvedValueOnce({
      output: {
        selector: '[data-testid="cta-start"]',
        confidence: 0.94,
        reasoning: 'Located stable data-testid matching original CTA intent',
      },
    });

    const page = createMockPage(new Set(['.old-cta-btn', '[data-testid="cta-start"]']));
    const env = createMockEnv({
      getChaosConfig: () => ({ injectSelectorDrift: true }),
    });

    const result = await resolveResilientLocator(env, page, {
      selector: '.old-cta-btn',
      intent: 'Click start CTA',
    });

    expect(result.effectiveSelector).toBe('[data-testid="cta-start"]');
    expect(result.healed?.source).toBe('ai');
    expect(result.healed?.confidence).toBe(0.94);
    expect(prisma.workflowSelectorCache.upsert).toHaveBeenCalled();
    expect(env.recordHealEvent).toHaveBeenCalled();
  });
});
