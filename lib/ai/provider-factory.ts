import type { LanguageModel } from 'ai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';

import prisma from '@/lib/prisma';
import { symmetricDecrypt } from '@/lib/encryption';

export type AiProviderId = 'google' | 'openai' | 'anthropic' | 'openrouter' | 'openai-compatible';

export type ParsedAiCredential = {
  provider: AiProviderId;
  apiKey: string;
  model?: string;
  baseUrl?: string;
};

export type ResolvedAiModel = {
  provider: AiProviderId;
  modelId: string;
  model: LanguageModel;
};

export const DEFAULT_MODELS: Record<AiProviderId, string> = {
  google: process.env.AI_DEFAULT_MODEL || process.env.GEMINI_EXTRACTION_MODEL || 'gemini-2.5-flash',
  openai: 'gpt-4.1-mini',
  anthropic: 'claude-sonnet-4-5',
  openrouter: 'google/gemini-2.5-flash',
  'openai-compatible': 'llama3.2',
};

const VALID_PROVIDERS = new Set<AiProviderId>([
  'google',
  'openai',
  'anthropic',
  'openrouter',
  'openai-compatible',
]);

/**
 * Infers the provider from a raw API key prefix when the stored credential is
 * a plain string rather than a structured provider JSON object.
 */
export function inferProviderFromKey(rawKey: string): AiProviderId {
  const trimmed = rawKey.trim();
  if (trimmed.startsWith('sk-ant-')) return 'anthropic';
  if (trimmed.startsWith('sk-or-')) return 'openrouter';
  if (trimmed.startsWith('sk-')) return 'openai';
  return 'google';
}

/**
 * Parses either a structured JSON credential (`{ provider, apiKey, model?, baseUrl? }`)
 * or a plain API key string into a normalized `ParsedAiCredential`.
 */
export function parseAiCredentialSecret(secret: string): ParsedAiCredential {
  const trimmed = secret.trim();
  if (!trimmed) {
    throw new Error('AI credential value is empty');
  }

  if (trimmed.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('AI credential looks like JSON but could not be parsed');
    }

    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Structured AI credential must be a JSON object');
    }

    const obj = parsed as Record<string, unknown>;
    const apiKey = typeof obj.apiKey === 'string' ? obj.apiKey.trim() : '';
    if (!apiKey) {
      throw new Error('Structured AI credential requires a non-empty "apiKey" field');
    }

    const rawProvider = typeof obj.provider === 'string' ? obj.provider.trim().toLowerCase() : '';
    const provider: AiProviderId = VALID_PROVIDERS.has(rawProvider as AiProviderId)
      ? (rawProvider as AiProviderId)
      : inferProviderFromKey(apiKey);

    return {
      provider,
      apiKey,
      model: typeof obj.model === 'string' && obj.model.trim() ? obj.model.trim() : undefined,
      baseUrl: typeof obj.baseUrl === 'string' && obj.baseUrl.trim() ? obj.baseUrl.trim() : undefined,
    };
  }

  return {
    provider: inferProviderFromKey(trimmed),
    apiKey: trimmed,
  };
}

export function buildLanguageModel(
  config: ParsedAiCredential,
  modelOverride?: string,
): ResolvedAiModel {
  const modelId = modelOverride?.trim() || config.model || DEFAULT_MODELS[config.provider];

  switch (config.provider) {
    case 'google': {
      const google = createGoogleGenerativeAI({
        apiKey: config.apiKey,
        ...(config.baseUrl ? { baseURL: config.baseUrl } : {}),
      });
      return { provider: 'google', modelId, model: google(modelId) };
    }
    case 'openai': {
      const openai = createOpenAI({
        apiKey: config.apiKey,
        ...(config.baseUrl ? { baseURL: config.baseUrl } : {}),
      });
      return { provider: 'openai', modelId, model: openai(modelId) };
    }
    case 'anthropic': {
      const anthropic = createAnthropic({
        apiKey: config.apiKey,
        ...(config.baseUrl ? { baseURL: config.baseUrl } : {}),
      });
      return { provider: 'anthropic', modelId, model: anthropic(modelId) };
    }
    case 'openrouter': {
      const openrouter = createOpenAICompatible({
        name: 'openrouter',
        apiKey: config.apiKey,
        baseURL: config.baseUrl || 'https://openrouter.ai/api/v1',
      });
      return { provider: 'openrouter', modelId, model: openrouter(modelId) };
    }
    case 'openai-compatible': {
      if (!config.baseUrl) {
        throw new Error('OpenAI-compatible provider requires a "baseUrl"');
      }
      const compat = createOpenAICompatible({
        name: 'custom-openai-compatible',
        apiKey: config.apiKey,
        baseURL: config.baseUrl,
      });
      return { provider: 'openai-compatible', modelId, model: compat(modelId) };
    }
  }
}

export function getPlatformDefaultModel(modelOverride?: string): ResolvedAiModel | null {
  const apiKey = process.env.GOOGLE_API_KEY?.trim();
  if (!apiKey) return null;
  return buildLanguageModel(
    {
      provider: 'google',
      apiKey,
    },
    modelOverride || process.env.AI_DEFAULT_MODEL || process.env.GEMINI_CHAT_MODEL || DEFAULT_MODELS.google,
  );
}

/**
 * Resolves a Vercel AI SDK model from a user-owned encrypted Credential ID,
 * falling back to the platform Gemini key when `credentialId` is omitted.
 */
export async function resolveUserAiModel(options: {
  userId?: string;
  credentialId?: string;
  modelOverride?: string;
  allowPlatformFallback?: boolean;
}): Promise<ResolvedAiModel> {
  const { userId, credentialId, modelOverride, allowPlatformFallback = true } = options;

  if (credentialId && credentialId.trim()) {
    if (!userId) {
      throw new Error('Missing user context for credential lookup');
    }

    const credential = await prisma.credential.findFirst({
      where: { id: credentialId.trim(), userId },
    });
    if (!credential) {
      throw new Error('AI API key credential not found');
    }

    let decrypted: string;
    try {
      decrypted = symmetricDecrypt(credential.value);
    } catch {
      throw new Error('Failed to decrypt AI API key credential');
    }

    const parsed = parseAiCredentialSecret(decrypted);
    return buildLanguageModel(parsed, modelOverride);
  }

  if (allowPlatformFallback) {
    const fallback = getPlatformDefaultModel(modelOverride);
    if (fallback) return fallback;
  }

  throw new Error('No AI credential provided and GOOGLE_API_KEY is not configured');
}
