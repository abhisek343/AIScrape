jest.mock('@/lib/queue/workflow.queue', () => ({
  submitWorkflowToQueue: jest.fn(async () => {}),
}));

import { buildWorkflowMcpToolSpec, toMcpToolName } from './workflow-tools';
import { TaskType } from '@/types/task';

describe('MCP workflow tool mapping', () => {
  it('generates clean deterministic MCP tool names', () => {
    expect(toMcpToolName('Competitor Pricing Scraper!', 'cm12345abcdef')).toBe(
      'aiscrape_competitor_pricing_scraper_abcdef'
    );
  });

  it('extracts entry-point input schema from published workflow definitions', () => {
    const spec = buildWorkflowMcpToolSpec({
      id: 'wf_998877',
      name: 'Docs Scraper',
      description: 'Scrapes docs into Markdown',
      definition: JSON.stringify({
        nodes: [
          {
            id: 'node-1',
            type: 'FlowScrapeNode',
            position: { x: 0, y: 0 },
            data: {
              type: TaskType.LAUNCH_BROWSER,
              inputs: {
                'Website Url': 'https://example.com',
              },
            },
          },
        ],
        edges: [],
      }),
    });

    expect(spec.toolName).toBe('aiscrape_docs_scraper_998877');
    expect(spec.description).toBe('Scrapes docs into Markdown');
    expect(spec.inputSchema.properties['Website Url']).toEqual(
      expect.objectContaining({
        type: 'string',
        default: 'https://example.com',
      }),
    );
  });
});
