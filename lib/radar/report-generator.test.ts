import {
  buildCsvExport,
  buildMarkdownBrief,
  escapeHtml,
  renderChangeDossierHtml,
  renderExecutiveDigestHtml,
} from './report-generator';

describe('Vendor Change Radar — report generator', () => {
  const sampleChange = {
    id: 'chg_1',
    vendor: 'Stripe',
    monitorName: 'Stripe — Pricing',
    monitorUrl: 'https://stripe.com/pricing',
    severity: 'HIGH',
    category: 'PRICING',
    headline: 'Stripe raised Enterprise billing fee <script>alert(1)</script>',
    summaryBullets: ['Pro fee moved from $29 to $49/mo', 'Added 0.5% usage overage'],
    recommendedAction: 'Audit monthly billing forecast before Q2 renewal.',
    diffExcerpt: '- Pro: $29/mo\n+ Pro: $49/mo',
    beforeQuote: 'Pro: $29/mo',
    afterQuote: 'Pro: $49/mo',
    detectedAt: new Date('2026-11-27T12:00:00Z'),
    reviewedAt: null,
    reviewedBy: null,
    beforeHash: 'aaaa1111bbbb2222',
    afterHash: 'cccc3333dddd4444',
  };

  it('escapes HTML entities to prevent XSS inside rendered PDFs', () => {
    expect(escapeHtml('<script>alert("x")</script>')).toBe('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  });

  it('renders boardroom Executive Digest HTML with KPI cards, escaped diffs, and compliance table', () => {
    const html = renderExecutiveDigestHtml({
      generatedAt: new Date('2026-11-27T14:00:00Z'),
      monitors: [
        {
          id: 'mon_1',
          vendor: 'Stripe',
          name: 'Stripe — Pricing',
          url: 'https://stripe.com/pricing',
          category: 'PRICING',
          status: 'ACTIVE',
          lastStatus: 'CHANGED',
          lastCheckedAt: new Date('2026-11-27T12:00:00Z'),
          lastHash: 'cccc3333dddd4444',
        },
      ],
      changes: [sampleChange],
      noiseSuppressedCount: 14,
    });

    expect(html).toContain('Vendor Risk, Pricing &amp; API Change Digest');
    expect(html).toContain('Noise Suppressed');
    expect(html).toContain('14');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('Compliance Appendix');
  });

  it('renders Single-Change Audit Dossier HTML with SHA-256 hashes and before/after quotes', () => {
    const html = renderChangeDossierHtml(sampleChange, new Date('2026-11-27T14:00:00Z'));
    expect(html).toContain('Single-Change Audit Dossier');
    expect(html).toContain('aaaa1111bbbb2222');
    expect(html).toContain('cccc3333dddd4444');
    expect(html).toContain('Pro: $29/mo');
    expect(html).toContain('Pro: $49/mo');
  });

  it('produces valid Markdown brief and RFC-4180 escaped CSV export', () => {
    const md = buildMarkdownBrief({
      generatedAt: new Date('2026-11-27T14:00:00Z'),
      changes: [sampleChange],
      monitorsCount: 4,
    });
    expect(md).toContain('# AIScrape Vendor Change Radar — Executive Brief');
    expect(md).toContain('## [HIGH] Stripe raised Enterprise billing fee');

    const csv = buildCsvExport([sampleChange]);
    expect(csv.split('\n')[0]).toContain('DetectedAt,Vendor,Monitor,URL,Severity');
    expect(csv).toContain('Stripe');
    expect(csv).toContain('PRICING');
  });
});
