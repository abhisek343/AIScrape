jest.mock('@ai-sdk/google', () => ({
  createGoogleGenerativeAI: jest.fn((opts: Record<string, unknown>) =>
    jest.fn((modelId: string) => ({ provider: 'google', modelId, ...opts })),
  ),
}));

jest.mock('@ai-sdk/openai', () => ({
  createOpenAI: jest.fn((opts: Record<string, unknown>) =>
    jest.fn((modelId: string) => ({ provider: 'openai', modelId, ...opts })),
  ),
}));

jest.mock('@ai-sdk/anthropic', () => ({
  createAnthropic: jest.fn((opts: Record<string, unknown>) =>
    jest.fn((modelId: string) => ({ provider: 'anthropic', modelId, ...opts })),
  ),
}));

jest.mock('@ai-sdk/openai-compatible', () => ({
  createOpenAICompatible: jest.fn((opts: Record<string, unknown>) =>
    jest.fn((modelId: string) => ({ provider: 'openai-compatible', modelId, ...opts })),
  ),
}));

import {
  buildLanguageModel,
  inferProviderFromKey,
  parseAiCredentialSecret,
} from './provider-factory';

describe('AI provider factory', () => {
  it('infers providers from standard API key prefixes', () => {
    expect(inferProviderFromKey('AIzaSyExampleKey123456')).toBe('google');
    expect(inferProviderFromKey('sk-ant-api03-example')).toBe('anthropic');
    expect(inferProviderFromKey('sk-or-v1-example')).toBe('openrouter');
    expect(inferProviderFromKey('sk-proj-example')).toBe('openai');
  });

  it('parses structured JSON credentials with provider, model, and baseUrl', () => {
    const parsed = parseAiCredentialSecret(
      JSON.stringify({
        provider: 'openrouter',
        apiKey: 'sk-or-v1-secret',
        model: 'anthropic/claude-sonnet-4.5',
      }),
    );

    expect(parsed).toEqual({
      provider: 'openrouter',
      apiKey: 'sk-or-v1-secret',
      model: 'anthropic/claude-sonnet-4.5',
      baseUrl: undefined,
    });
  });

  it('rejects empty or malformed JSON credentials', () => {
    expect(() => parseAiCredentialSecret('   ')).toThrow('empty');
    expect(() => parseAiCredentialSecret('{bad json')).toThrow('could not be parsed');
    expect(() => parseAiCredentialSecret(JSON.stringify({ provider: 'openai' }))).toThrow('apiKey');
  });

  it('builds language models across supported providers and honors model overrides', () => {
    const gemini = buildLanguageModel({ provider: 'google', apiKey: 'AIzaSyTest' }, 'gemini-2.5-pro');
    expect(gemini.provider).toBe('google');
    expect(gemini.modelId).toBe('gemini-2.5-pro');
    expect(gemini.model).toBeDefined();

    const openai = buildLanguageModel({ provider: 'openai', apiKey: 'sk-test' });
    expect(openai.provider).toBe('openai');
    expect(openai.modelId).toBe('gpt-4.1-mini');

    const claude = buildLanguageModel({ provider: 'anthropic', apiKey: 'sk-ant-test' });
    expect(claude.provider).toBe('anthropic');
    expect(claude.modelId).toBe('claude-sonnet-4-5');

    const openrouter = buildLanguageModel({ provider: 'openrouter', apiKey: 'sk-or-test' });
    expect(openrouter.provider).toBe('openrouter');

    expect(() =>
      buildLanguageModel({ provider: 'openai-compatible', apiKey: 'local' }),
    ).toThrow('baseUrl');
  });
});
