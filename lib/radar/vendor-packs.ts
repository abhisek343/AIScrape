export type MonitorCategory = 'PRICING' | 'CHANGELOG' | 'LEGAL_TOS' | 'SUBPROCESSOR' | 'DOCS';
export type MonitorCadence = 'HOURLY' | 'DAILY' | 'WEEKLY';
export type RadarSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'NOISE';
export type RadarChangeCategory =
  | 'BREAKING_API'
  | 'PRICING'
  | 'LEGAL_TOS'
  | 'SUBPROCESSOR'
  | 'FEATURE'
  | 'OTHER';

export type VendorPresetItem = {
  vendor: string;
  name: string;
  url: string;
  category: MonitorCategory;
  cadence: MonitorCadence;
  minSeverity: Exclude<RadarSeverity, 'NOISE'>;
};

export type VendorPack = {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  items: VendorPresetItem[];
};

export const VENDOR_PACKS: VendorPack[] = [
  {
    id: 'ai-stack',
    title: 'AI & LLM Stack Pack',
    subtitle: 'Track model pricing shifts, rate limits, and API deprecations across top AI providers.',
    badge: 'Engineering & FinOps',
    items: [
      {
        vendor: 'OpenAI',
        name: 'OpenAI — API Pricing',
        url: 'https://openai.com/api/pricing/',
        category: 'PRICING',
        cadence: 'DAILY',
        minSeverity: 'MEDIUM',
      },
      {
        vendor: 'Anthropic',
        name: 'Anthropic — Claude Pricing',
        url: 'https://www.anthropic.com/pricing',
        category: 'PRICING',
        cadence: 'DAILY',
        minSeverity: 'MEDIUM',
      },
      {
        vendor: 'Google AI',
        name: 'Gemini API — Pricing',
        url: 'https://ai.google.dev/gemini-api/docs/pricing',
        category: 'PRICING',
        cadence: 'DAILY',
        minSeverity: 'MEDIUM',
      },
      {
        vendor: 'Google AI',
        name: 'Gemini API — Changelog',
        url: 'https://ai.google.dev/gemini-api/docs/changelog',
        category: 'CHANGELOG',
        cadence: 'DAILY',
        minSeverity: 'HIGH',
      },
    ],
  },
  {
    id: 'payments-infra',
    title: 'Payments, Auth & Cloud Pack',
    subtitle: 'Catch pricing-tier restructuring and billing surprises before renewal.',
    badge: 'SaaS & RevOps',
    items: [
      {
        vendor: 'Stripe',
        name: 'Stripe — Pricing',
        url: 'https://stripe.com/pricing',
        category: 'PRICING',
        cadence: 'DAILY',
        minSeverity: 'MEDIUM',
      },
      {
        vendor: 'Clerk',
        name: 'Clerk — Pricing',
        url: 'https://clerk.com/pricing',
        category: 'PRICING',
        cadence: 'DAILY',
        minSeverity: 'MEDIUM',
      },
      {
        vendor: 'Vercel',
        name: 'Vercel — Pricing',
        url: 'https://vercel.com/pricing',
        category: 'PRICING',
        cadence: 'DAILY',
        minSeverity: 'MEDIUM',
      },
      {
        vendor: 'Supabase',
        name: 'Supabase — Pricing',
        url: 'https://supabase.com/pricing',
        category: 'PRICING',
        cadence: 'DAILY',
        minSeverity: 'MEDIUM',
      },
    ],
  },
  {
    id: 'soc2-compliance',
    title: 'SOC2 Legal & Subprocessors Pack',
    subtitle: 'Audit-ready tracking of DPA subprocessors and Terms of Service updates.',
    badge: 'Security & SOC2',
    items: [
      {
        vendor: 'Stripe',
        name: 'Stripe — Subprocessors',
        url: 'https://stripe.com/legal/service-providers',
        category: 'SUBPROCESSOR',
        cadence: 'WEEKLY',
        minSeverity: 'MEDIUM',
      },
      {
        vendor: 'Vercel',
        name: 'Vercel — Subprocessors',
        url: 'https://vercel.com/legal/subprocessors',
        category: 'SUBPROCESSOR',
        cadence: 'WEEKLY',
        minSeverity: 'MEDIUM',
      },
      {
        vendor: 'Clerk',
        name: 'Clerk — Subprocessors',
        url: 'https://clerk.com/legal/subprocessors',
        category: 'SUBPROCESSOR',
        cadence: 'WEEKLY',
        minSeverity: 'MEDIUM',
      },
      {
        vendor: 'GitHub',
        name: 'GitHub — Terms of Service',
        url: 'https://docs.github.com/en/site-policy/github-terms/github-terms-of-service',
        category: 'LEGAL_TOS',
        cadence: 'WEEKLY',
        minSeverity: 'HIGH',
      },
    ],
  },
  {
    id: 'devtools-changelogs',
    title: 'API & Platform Changelogs Pack',
    subtitle: 'Spot breaking API changes, deprecations, and SDK migrations early.',
    badge: 'Platform Eng',
    items: [
      {
        vendor: 'Stripe',
        name: 'Stripe — API Changelog',
        url: 'https://docs.stripe.com/changelog',
        category: 'CHANGELOG',
        cadence: 'DAILY',
        minSeverity: 'HIGH',
      },
      {
        vendor: 'Supabase',
        name: 'Supabase — Changelog',
        url: 'https://supabase.com/changelog',
        category: 'CHANGELOG',
        cadence: 'DAILY',
        minSeverity: 'MEDIUM',
      },
      {
        vendor: 'Linear',
        name: 'Linear — Changelog',
        url: 'https://linear.app/changelog',
        category: 'CHANGELOG',
        cadence: 'WEEKLY',
        minSeverity: 'LOW',
      },
      {
        vendor: 'Cloudflare',
        name: 'Cloudflare — Changelog',
        url: 'https://developers.cloudflare.com/changelog/',
        category: 'CHANGELOG',
        cadence: 'DAILY',
        minSeverity: 'HIGH',
      },
    ],
  },
];

export const SEVERITY_RANK: Record<RadarSeverity, number> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
  NOISE: 0,
};

export function meetsSeverityThreshold(actual: RadarSeverity, minThreshold: string): boolean {
  const actualRank = SEVERITY_RANK[actual] ?? 0;
  const minRank = SEVERITY_RANK[(minThreshold as RadarSeverity) || 'MEDIUM'] ?? 2;
  return actualRank > 0 && actualRank >= minRank;
}
