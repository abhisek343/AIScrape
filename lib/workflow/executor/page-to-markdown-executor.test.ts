import { htmlToCleanMarkdown, PageToMarkdownExecutor } from './page-to-markdown-executor';

describe('PageToMarkdownExecutor', () => {
  it('strips scripts/styles and converts clean HTML to compact Markdown', () => {
    const rawHtml = `
      <html>
        <head><style>body { color: red; }</style><script>alert(1)</script></head>
        <body>
          <main>
            <h1>Pricing Plans</h1>
            <p>Start building with <strong>AIScrape</strong>.</p>
            <ul><li>Starter: $0</li><li>Pro: $29</li></ul>
          </main>
          <script>console.log('tracking')</script>
        </body>
      </html>
    `;

    const { markdown, rawBytes, markdownBytes } = htmlToCleanMarkdown(rawHtml);

    expect(markdown).toContain('# Pricing Plans');
    expect(markdown).toContain('**AIScrape**');
    expect(markdown).toContain('Starter: $0');
    expect(markdown).not.toContain('alert(1)');
    expect(markdown).not.toContain('color: red');
    expect(markdownBytes).toBeLessThan(rawBytes);
  });

  it('supports scoped CSS selector extraction', () => {
    const rawHtml = `<html><body><nav>Menu</nav><section id="target"><h2>Scoped</h2></section></body></html>`;
    const { markdown } = htmlToCleanMarkdown(rawHtml, '#target');
    expect(markdown).toBe('## Scoped');
  });

  it('writes Markdown output via executor environment', async () => {
    const setOutput = jest.fn();
    const env = {
      getInput: jest.fn(() => ''),
      setOutput,
      getPage: jest.fn(() => ({
        content: jest.fn(async () => '<html><body><main><h1>Hello</h1></main></body></html>'),
      })),
      log: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
    } as any;

    await expect(PageToMarkdownExecutor(env)).resolves.toBe(true);
    expect(setOutput).toHaveBeenCalledWith('Markdown', '# Hello');
  });
});
