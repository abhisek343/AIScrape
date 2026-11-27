jest.mock('ai', () => ({
  generateText: jest.fn(),
  Output: { object: jest.fn((x: unknown) => x) },
}));

jest.mock('@/lib/ai/provider-factory', () => ({
  getPlatformDefaultModel: jest.fn(() => null),
}));

import {
  computeLineDiff,
  hashNormalizedMarkdown,
  heuristicTriageDiff,
  normalizeMarkdownForHash,
} from './semantic-diff';
import { meetsSeverityThreshold } from './vendor-packs';

describe('Vendor Change Radar — semantic diff & triage', () => {
  it('normalizes volatile whitespace and ISO timestamps before hashing', () => {
    const a = '# Pricing\n\nUpdated 2026-11-26T10:00:00Z\nPro Plan: $29/mo';
    const b = '# Pricing\n\n\nUpdated 2026-11-27T18:30:00.123Z\nPro   Plan: $29/mo';

    expect(normalizeMarkdownForHash(a)).toBe(normalizeMarkdownForHash(b));
    expect(hashNormalizedMarkdown(a)).toBe(hashNormalizedMarkdown(b));
  });

  it('computes accurate added/removed lines and unified diff', () => {
    const before = '# Plans\n- Starter: $0/mo\n- Pro: $29/mo\n- SSO included';
    const after = '# Plans\n- Starter: $0/mo\n- Pro: $49/mo\n- SSO requires Enterprise';

    const diff = computeLineDiff(before, after);
    expect(diff.changed).toBe(true);
    expect(diff.removedLines).toEqual(['- Pro: $29/mo', '- SSO included']);
    expect(diff.addedLines).toEqual(['- Pro: $49/mo', '- SSO requires Enterprise']);
    expect(diff.unifiedDiff).toContain('- - Pro: $29/mo');
    expect(diff.unifiedDiff).toContain('+ - Pro: $49/mo');
  });

  it('classifies breaking API deprecations as CRITICAL and pricing jumps as HIGH', () => {
    const breakingDiff = computeLineDiff(
      'API v2 webhooks supported',
      'API v2 webhooks deprecated and will be removed on Jan 1',
    );
    const breaking = heuristicTriageDiff({
      vendor: 'Stripe',
      monitorName: 'Stripe Changelog',
      monitorCategory: 'CHANGELOG',
      diff: breakingDiff,
    });
    expect(breaking.isNoise).toBe(false);
    expect(breaking.severity).toBe('CRITICAL');
    expect(breaking.category).toBe('BREAKING_API');

    const pricingDiff = computeLineDiff('Pro Tier: $29/mo', 'Pro Tier: $49/mo per seat');
    const pricing = heuristicTriageDiff({
      vendor: 'Vercel',
      monitorName: 'Vercel Pricing',
      monitorCategory: 'PRICING',
      diff: pricingDiff,
    });
    expect(pricing.isNoise).toBe(false);
    expect(pricing.severity).toBe('HIGH');
    expect(pricing.category).toBe('PRICING');
  });

  it('suppresses trivial copyright/cookie footer churn as NOISE', () => {
    const noiseDiff = computeLineDiff('Copyright 2025 Acme Inc.', 'Copyright 2026 Acme Inc.');
    const triaged = heuristicTriageDiff({
      vendor: 'Acme',
      monitorName: 'Acme Pricing',
      monitorCategory: 'PRICING',
      diff: noiseDiff,
    });
    expect(triaged.isNoise).toBe(true);
    expect(triaged.severity).toBe('NOISE');
    expect(meetsSeverityThreshold(triaged.severity, 'LOW')).toBe(false);
  });

  it('enforces severity thresholds accurately', () => {
    expect(meetsSeverityThreshold('CRITICAL', 'HIGH')).toBe(true);
    expect(meetsSeverityThreshold('HIGH', 'HIGH')).toBe(true);
    expect(meetsSeverityThreshold('MEDIUM', 'HIGH')).toBe(false);
    expect(meetsSeverityThreshold('NOISE', 'LOW')).toBe(false);
  });
});
