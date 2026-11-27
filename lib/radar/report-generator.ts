import { chromium } from 'playwright';

export type ReportMonitorSummary = {
  id: string;
  vendor: string;
  name: string;
  url: string;
  category: string;
  status: string;
  lastStatus: string | null;
  lastCheckedAt: Date | null;
  lastHash: string | null;
};

export type ReportChangeItem = {
  id: string;
  vendor: string;
  monitorName: string;
  monitorUrl: string;
  severity: string;
  category: string;
  headline: string;
  summaryBullets: string[];
  recommendedAction: string | null;
  diffExcerpt: string;
  beforeQuote: string | null;
  afterQuote: string | null;
  detectedAt: Date;
  reviewedAt: Date | null;
  reviewedBy: string | null;
  beforeHash?: string | null;
  afterHash?: string | null;
  beforeScreenshot?: string | null;
  afterScreenshot?: string | null;
};

export function escapeHtml(input: string | null | undefined): string {
  if (!input) return '';
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function parseSummaryBullets(rawSummary: string): string[] {
  try {
    const parsed = JSON.parse(rawSummary);
    if (Array.isArray(parsed)) {
      return parsed.map((item) => String(item));
    }
  } catch {
    // fallback
  }
  return rawSummary ? [rawSummary] : [];
}

function severityStyles(severity: string): { bg: string; fg: string; border: string } {
  switch (severity) {
    case 'CRITICAL':
      return { bg: '#FEF2F2', fg: '#B91C1C', border: '#FCA5A5' };
    case 'HIGH':
      return { bg: '#FFF7ED', fg: '#C2410C', border: '#FDBA74' };
    case 'MEDIUM':
      return { bg: '#EFF6FF', fg: '#1D4ED8', border: '#93C5FD' };
    case 'LOW':
      return { bg: '#F0FDF4', fg: '#15803D', border: '#86EFAC' };
    default:
      return { bg: '#F4F4F5', fg: '#52525B', border: '#D4D4D8' };
  }
}

function renderDiffHtml(diffExcerpt: string): string {
  const lines = diffExcerpt.split('\n').slice(0, 45);
  return lines
    .map((line) => {
      if (line.startsWith('+')) {
        return `<div class="diff-line diff-add">${escapeHtml(line)}</div>`;
      }
      if (line.startsWith('-')) {
        return `<div class="diff-line diff-rem">${escapeHtml(line)}</div>`;
      }
      return `<div class="diff-line">${escapeHtml(line)}</div>`;
    })
    .join('');
}

const BASE_PDF_CSS = `
  @page { size: A4; margin: 16mm 14mm 18mm 14mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, Helvetica, Arial, sans-serif;
    color: #0F172A;
    background: #FFFFFF;
    font-size: 11px;
    line-height: 1.5;
  }
  .masthead {
    background: linear-gradient(135deg, #0F172A 0%, #1E293B 65%, #064E3B 100%);
    color: #F8FAFC;
    padding: 22px 24px;
    border-radius: 10px;
    margin-bottom: 18px;
  }
  .masthead-kicker {
    font-size: 9px;
    text-transform: uppercase;
    letter-spacing: 0.14em;
    color: #34D399;
    font-weight: 700;
    margin-bottom: 6px;
  }
  .masthead h1 {
    margin: 0 0 6px 0;
    font-size: 21px;
    font-weight: 800;
    letter-spacing: -0.02em;
  }
  .masthead-meta {
    font-size: 10px;
    color: #CBD5E1;
    display: flex;
    gap: 16px;
    flex-wrap: wrap;
  }
  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 10px;
    margin-bottom: 18px;
  }
  .kpi-card {
    border: 1px solid #E2E8F0;
    border-radius: 8px;
    padding: 12px 14px;
    background: #F8FAFC;
  }
  .kpi-label {
    font-size: 9px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: #64748B;
    font-weight: 700;
  }
  .kpi-val {
    font-size: 22px;
    font-weight: 800;
    margin-top: 4px;
    color: #0F172A;
  }
  .kpi-val.danger { color: #B91C1C; }
  .kpi-val.emerald { color: #047857; }
  h2.section-title {
    font-size: 13px;
    font-weight: 800;
    letter-spacing: -0.01em;
    color: #0F172A;
    border-bottom: 2px solid #0F172A;
    padding-bottom: 5px;
    margin: 18px 0 12px 0;
  }
  .change-card {
    border: 1px solid #E2E8F0;
    border-radius: 8px;
    padding: 14px 16px;
    margin-bottom: 12px;
    page-break-inside: avoid;
    background: #FFFFFF;
  }
  .change-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 10px;
    margin-bottom: 8px;
  }
  .badges { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
  .pill {
    display: inline-block;
    font-size: 9px;
    font-weight: 700;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .pill-cat {
    background: #F1F5F9;
    color: #334155;
    border-color: #CBD5E1;
  }
  .pill-signed {
    background: #ECFDF5;
    color: #047857;
    border-color: #6EE7B7;
  }
  .change-title {
    font-size: 13px;
    font-weight: 700;
    margin: 4px 0 2px 0;
    color: #0F172A;
  }
  .change-sub {
    font-size: 10px;
    color: #64748B;
    margin-bottom: 8px;
  }
  .bullets { margin: 6px 0 10px 16px; padding: 0; }
  .bullets li { margin-bottom: 3px; color: #1E293B; }
  .action-box {
    background: #F0FDF4;
    border-left: 3px solid #10B981;
    padding: 7px 10px;
    border-radius: 4px;
    font-size: 10.5px;
    color: #065F46;
    margin-bottom: 10px;
  }
  .diff-box {
    background: #0F172A;
    color: #E2E8F0;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 9px;
    padding: 10px;
    border-radius: 6px;
    overflow: hidden;
  }
  .diff-line { white-space: pre-wrap; word-break: break-word; padding: 1px 4px; }
  .diff-add { background: rgba(16, 185, 129, 0.22); color: #A7F3D0; }
  .diff-rem { background: rgba(239, 68, 68, 0.22); color: #FECACA; }
  .quote-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
    margin: 10px 0;
  }
  .quote-card {
    border: 1px solid #E2E8F0;
    border-radius: 6px;
    padding: 10px;
    font-size: 10px;
    background: #F8FAFC;
  }
  .quote-card.before { border-top: 3px solid #EF4444; }
  .quote-card.after { border-top: 3px solid #10B981; }
  .shot-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
    margin: 12px 0;
  }
  .shot-box {
    border: 1px solid #CBD5E1;
    border-radius: 6px;
    overflow: hidden;
    background: #0F172A;
  }
  .shot-box img { width: 100%; height: auto; display: block; }
  .shot-caption {
    background: #F8FAFC;
    color: #334155;
    font-size: 9px;
    font-weight: 600;
    padding: 4px 8px;
    border-top: 1px solid #E2E8F0;
  }
  table.audit-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 10px;
  }
  table.audit-table th {
    text-align: left;
    background: #F1F5F9;
    padding: 6px 8px;
    border-bottom: 1px solid #CBD5E1;
    font-size: 9px;
    text-transform: uppercase;
    color: #475569;
  }
  table.audit-table td {
    padding: 6px 8px;
    border-bottom: 1px solid #E2E8F0;
    vertical-align: top;
  }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 9px; color: #475569; }
`;

export function renderExecutiveDigestHtml(params: {
  generatedAt: Date;
  monitors: ReportMonitorSummary[];
  changes: ReportChangeItem[];
  noiseSuppressedCount: number;
}): string {
  const { generatedAt, monitors, changes, noiseSuppressedCount } = params;
  const criticalOrHigh = changes.filter((c) => c.severity === 'CRITICAL' || c.severity === 'HIGH').length;
  const dateLabel = generatedAt.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';

  const changesHtml =
    changes.length === 0
      ? `<div class="change-card"><p style="margin:0;color:#475569;">No actionable vendor changes were recorded in this reporting window. All active monitors are verified below.</p></div>`
      : changes
          .map((c) => {
            const st = severityStyles(c.severity);
            const bullets = c.summaryBullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('');
            return `
              <div class="change-card">
                <div class="change-header">
                  <div>
                    <div class="badges">
                      <span class="pill" style="background:${st.bg};color:${st.fg};border-color:${st.border};">${escapeHtml(c.severity)}</span>
                      <span class="pill pill-cat">${escapeHtml(c.category.replace('_', ' '))}</span>
                      ${c.reviewedAt ? `<span class="pill pill-signed">Signed Off</span>` : ''}
                    </div>
                    <div class="change-title">${escapeHtml(c.headline)}</div>
                    <div class="change-sub">${escapeHtml(c.vendor)} · ${escapeHtml(c.monitorName)} · ${escapeHtml(c.monitorUrl)} · Detected ${escapeHtml(c.detectedAt.toISOString().slice(0, 16).replace('T', ' '))} UTC</div>
                  </div>
                </div>
                <ul class="bullets">${bullets}</ul>
                ${c.recommendedAction ? `<div class="action-box"><strong>Recommended Action:</strong> ${escapeHtml(c.recommendedAction)}</div>` : ''}
                <div class="diff-box">${renderDiffHtml(c.diffExcerpt)}</div>
              </div>
            `;
          })
          .join('');

  const monitorRows = monitors
    .map(
      (m) => `
      <tr>
        <td><strong>${escapeHtml(m.vendor)}</strong><br/><span style="color:#64748B;">${escapeHtml(m.name)}</span></td>
        <td>${escapeHtml(m.category)}</td>
        <td>${escapeHtml(m.lastStatus || 'PENDING')}</td>
        <td>${m.lastCheckedAt ? escapeHtml(m.lastCheckedAt.toISOString().slice(0, 16).replace('T', ' ') + ' UTC') : '—'}</td>
        <td class="mono">${m.lastHash ? escapeHtml(m.lastHash.slice(0, 16)) : '—'}</td>
      </tr>
    `
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>AIScrape Vendor Change Intelligence — Executive Brief</title>
  <style>${BASE_PDF_CSS}</style>
</head>
<body>
  <div class="masthead">
    <div class="masthead-kicker">AIScrape Vendor Change Radar · Executive &amp; Compliance Brief</div>
    <h1>Vendor Risk, Pricing &amp; API Change Digest</h1>
    <div class="masthead-meta">
      <span>Generated: ${escapeHtml(dateLabel)}</span>
      <span>Scope: ${monitors.length} Monitored Vendor Endpoints</span>
      <span>Classification: Internal Leadership &amp; Audit Evidence</span>
    </div>
  </div>

  <div class="kpi-grid">
    <div class="kpi-card">
      <div class="kpi-label">Active Monitors</div>
      <div class="kpi-val">${monitors.filter((m) => m.status === 'ACTIVE').length}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Actionable Changes</div>
      <div class="kpi-val">${changes.length}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Critical / High Risk</div>
      <div class="kpi-val ${criticalOrHigh > 0 ? 'danger' : 'emerald'}">${criticalOrHigh}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Noise Suppressed</div>
      <div class="kpi-val emerald">${noiseSuppressedCount}</div>
    </div>
  </div>

  <h2 class="section-title">1. Actionable Change Ledger</h2>
  ${changesHtml}

  <h2 class="section-title">2. Compliance Appendix — Verified Monitor Coverage</h2>
  <table class="audit-table">
    <thead>
      <tr>
        <th>Vendor / Monitor</th>
        <th>Category</th>
        <th>Last State</th>
        <th>Last Verified</th>
        <th>SHA-256 Digest</th>
      </tr>
    </thead>
    <tbody>
      ${monitorRows || '<tr><td colspan="5">No monitors configured.</td></tr>'}
    </tbody>
  </table>
</body>
</html>`;
}

export function renderChangeDossierHtml(change: ReportChangeItem, generatedAt: Date): string {
  const st = severityStyles(change.severity);
  const bullets = change.summaryBullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('');
  const hasShots = Boolean(change.beforeScreenshot || change.afterScreenshot);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Change Audit Dossier — ${escapeHtml(change.vendor)}</title>
  <style>${BASE_PDF_CSS}</style>
</head>
<body>
  <div class="masthead">
    <div class="masthead-kicker">AIScrape Vendor Change Radar · Single-Change Audit Dossier</div>
    <h1>${escapeHtml(change.headline)}</h1>
    <div class="masthead-meta">
      <span>Vendor: ${escapeHtml(change.vendor)}</span>
      <span>Monitor: ${escapeHtml(change.monitorName)}</span>
      <span>Detected: ${escapeHtml(change.detectedAt.toISOString().replace('T', ' ').slice(0, 19))} UTC</span>
      <span>Report Generated: ${escapeHtml(generatedAt.toISOString().slice(0, 16).replace('T', ' '))} UTC</span>
    </div>
  </div>

  <div class="change-card">
    <div class="badges" style="margin-bottom:10px;">
      <span class="pill" style="background:${st.bg};color:${st.fg};border-color:${st.border};">${escapeHtml(change.severity)}</span>
      <span class="pill pill-cat">${escapeHtml(change.category.replace('_', ' '))}</span>
      <span class="pill ${change.reviewedAt ? 'pill-signed' : 'pill-cat'}">
        ${change.reviewedAt ? `Signed Off ${escapeHtml(change.reviewedAt.toISOString().slice(0, 10))}` : 'Pending Review'}
      </span>
    </div>
    <div class="change-sub">Source URL: ${escapeHtml(change.monitorUrl)}</div>
    <div class="change-sub mono">
      Before SHA-256: ${escapeHtml(change.beforeHash || 'N/A')} &nbsp;|&nbsp; After SHA-256: ${escapeHtml(change.afterHash || 'N/A')}
    </div>
    <h2 class="section-title" style="margin-top:12px;">Executive Impact Assessment</h2>
    <ul class="bullets">${bullets}</ul>
    ${change.recommendedAction ? `<div class="action-box"><strong>Recommended Action:</strong> ${escapeHtml(change.recommendedAction)}</div>` : ''}
  </div>

  ${
    change.beforeQuote || change.afterQuote
      ? `
    <h2 class="section-title">Exact Text Evidence (Before vs. After)</h2>
    <div class="quote-grid">
      <div class="quote-card before">
        <div class="kpi-label" style="color:#B91C1C;margin-bottom:4px;">Before Change</div>
        <div>${escapeHtml(change.beforeQuote || '(Newly added content)')}</div>
      </div>
      <div class="quote-card after">
        <div class="kpi-label" style="color:#047857;margin-bottom:4px;">After Change</div>
        <div>${escapeHtml(change.afterQuote || '(Removed content)')}</div>
      </div>
    </div>
  `
      : ''
  }

  ${
    hasShots
      ? `
    <h2 class="section-title">Visual Proof Captures</h2>
    <div class="shot-grid">
      ${
        change.beforeScreenshot
          ? `<div class="shot-box"><img src="${escapeHtml(change.beforeScreenshot)}" alt="Before snapshot" /><div class="shot-caption">Previous Baseline Snapshot</div></div>`
          : ''
      }
      ${
        change.afterScreenshot
          ? `<div class="shot-box"><img src="${escapeHtml(change.afterScreenshot)}" alt="After snapshot" /><div class="shot-caption">Detected Change Snapshot</div></div>`
          : ''
      }
    </div>
  `
      : ''
  }

  <h2 class="section-title">Unified Diff Ledger</h2>
  <div class="diff-box">${renderDiffHtml(change.diffExcerpt)}</div>
</body>
</html>`;
}

export async function renderHtmlToPdfBuffer(html: string): Promise<Buffer> {
  const disableSandbox = process.env.CHROMIUM_DISABLE_SANDBOX === 'true';
  const browser = await chromium.launch({
    headless: true,
    args: [
      ...(disableSandbox ? ['--no-sandbox', '--disable-setuid-sandbox'] : []),
      '--disable-dev-shm-usage',
      '--disable-gpu',
    ],
    timeout: 30_000,
  });

  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    const pdf = await page.pdf({
      format: 'A4',
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate:
        '<div style="width:100%;font-size:8px;color:#64748B;padding:0 14mm;display:flex;justify-content:space-between;font-family:sans-serif;"><span>AIScrape Vendor Change Radar · Confidential Audit Brief</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>',
      margin: { top: '14mm', right: '12mm', bottom: '18mm', left: '12mm' },
    });
    return Buffer.from(pdf);
  } finally {
    await browser.close().catch(() => {});
  }
}

export function buildMarkdownBrief(params: {
  generatedAt: Date;
  changes: ReportChangeItem[];
  monitorsCount: number;
}): string {
  const lines: string[] = [
    '# AIScrape Vendor Change Radar — Executive Brief',
    '',
    `- **Generated:** ${params.generatedAt.toISOString()}`,
    `- **Monitored Vendors:** ${params.monitorsCount}`,
    `- **Actionable Changes:** ${params.changes.length}`,
    '',
  ];

  if (params.changes.length === 0) {
    lines.push('_No actionable vendor changes detected._');
    return lines.join('\n');
  }

  for (const c of params.changes) {
    lines.push(`## [${c.severity}] ${c.headline}`);
    lines.push(`- **Vendor:** ${c.vendor} (${c.monitorName})`);
    lines.push(`- **Category:** ${c.category}`);
    lines.push(`- **Source:** ${c.monitorUrl}`);
    lines.push(`- **Detected:** ${c.detectedAt.toISOString()}`);
    lines.push(`- **Review Status:** ${c.reviewedAt ? `Signed off (${c.reviewedAt.toISOString()})` : 'Pending'}`);
    lines.push('');
    for (const b of c.summaryBullets) {
      lines.push(`- ${b}`);
    }
    if (c.recommendedAction) {
      lines.push('');
      lines.push(`> **Recommended Action:** ${c.recommendedAction}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

function escapeCsvCell(value: string | null | undefined): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvExport(changes: ReportChangeItem[]): string {
  const headers = [
    'DetectedAt',
    'Vendor',
    'Monitor',
    'URL',
    'Severity',
    'Category',
    'Headline',
    'Summary',
    'RecommendedAction',
    'ReviewedAt',
  ];

  const rows = changes.map((c) =>
    [
      c.detectedAt.toISOString(),
      c.vendor,
      c.monitorName,
      c.monitorUrl,
      c.severity,
      c.category,
      c.headline,
      c.summaryBullets.join(' | '),
      c.recommendedAction || '',
      c.reviewedAt ? c.reviewedAt.toISOString() : '',
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return [headers.join(','), ...rows].join('\n');
}
