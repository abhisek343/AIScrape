import { generateText, jsonSchema, Output } from 'ai';

import { resolveUserAiModel } from '@/lib/ai/provider-factory';
import { ExtractDataWithAiTask } from '@/lib/workflow/task/extract-data-with-ai';
import { ExecutionEnvironment } from '@/types/executor';

const API_TIMEOUT = 60_000;
const MAX_PROMPT_CHARS = 10_000;
const MAX_CONTENT_CHARS = 500_000;
const MAX_RESPONSE_CHARS = 100_000;

function extractJsonText(raw: string): string | null {
  const trimmed = raw.trim();
  try {
    JSON.parse(trimmed);
    return trimmed;
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      try {
        JSON.parse(fenced[1].trim());
        return fenced[1].trim();
      } catch {
        // continue
      }
    }
    const candidate = trimmed.match(/\[[\s\S]*\]|\{[\s\S]*\}/);
    if (candidate?.[0]) {
      try {
        JSON.parse(candidate[0]);
        return candidate[0];
      } catch {
        return null;
      }
    }
    return null;
  }
}

export async function ExtractDataWithAiExecutor(
  environment: ExecutionEnvironment<typeof ExtractDataWithAiTask>
): Promise<boolean> {
  try {
    const credentialsInput = environment.getInput('Credentials');
    const prompt = environment.getInput('Prompt');
    const content = environment.getInput('Content');
    const outputSchemaRaw = environment.getInput('Output Schema');
    const modelOverride = environment.getInput('Model Override');

    if (typeof prompt !== 'string' || !prompt.trim()) {
      environment.log.error('Prompt must be a non-empty string');
      return false;
    }
    if (prompt.length > MAX_PROMPT_CHARS) {
      environment.log.error(`Prompt exceeds maximum length of ${MAX_PROMPT_CHARS} characters`);
      return false;
    }
    if (typeof content !== 'string' || !content.trim()) {
      environment.log.error('Content must be a non-empty string');
      return false;
    }
    if (content.length > MAX_CONTENT_CHARS) {
      environment.log.error(`Content exceeds maximum length of ${MAX_CONTENT_CHARS} characters`);
      return false;
    }

    let parsedOutputSchema: Record<string, unknown> | null = null;
    if (outputSchemaRaw && outputSchemaRaw.trim()) {
      try {
        const parsed = JSON.parse(outputSchemaRaw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          environment.log.error('Output Schema must be a valid JSON Schema object');
          return false;
        }
        parsedOutputSchema = parsed as Record<string, unknown>;
      } catch {
        environment.log.error('Output Schema is not valid JSON');
        return false;
      }
    }

    const resolved = await resolveUserAiModel({
      userId: environment.getUserId(),
      credentialId: credentialsInput,
      modelOverride,
      allowPlatformFallback: true,
    });

    const userMessage = [
      'Extract data strictly from the supplied content according to the extraction request.',
      'Return valid JSON only. If nothing matches, return an empty JSON array or empty fields matching the schema.',
      '',
      'CONTENT:',
      content,
      '',
      'EXTRACTION REQUEST:',
      prompt,
    ].join('\n');

    environment.log.info(
      `Sending extraction request via ${resolved.provider}/${resolved.modelId}${parsedOutputSchema ? ' (structured schema)' : ''}`
    );

    const abortController = new AbortController();
    const timer = setTimeout(() => abortController.abort(), API_TIMEOUT);

    try {
      if (parsedOutputSchema) {
        const result = await generateText({
          model: resolved.model,
          prompt: userMessage,
          maxOutputTokens: 4096,
          abortSignal: abortController.signal,
          output: Output.object({
            schema: jsonSchema(parsedOutputSchema),
          }),
        });

        const serialized = JSON.stringify(result.output);
        if (!serialized || serialized.length > MAX_RESPONSE_CHARS) {
          environment.log.error('Structured AI response was empty or exceeded maximum length');
          return false;
        }

        if (result.usage) {
          environment.log.info(
            `Token usage: input=${result.usage.inputTokens ?? 0}, output=${result.usage.outputTokens ?? 0}`
          );
        }

        environment.setOutput('Extracted data', serialized);
        environment.log.info('Structured data extracted successfully');
        return true;
      }

      const result = await generateText({
        model: resolved.model,
        prompt: userMessage,
        maxOutputTokens: 4096,
        abortSignal: abortController.signal,
      });

      const validJson = extractJsonText(result.text || '');
      if (!validJson) {
        environment.log.error('AI response was not valid JSON');
        return false;
      }
      if (validJson.length > MAX_RESPONSE_CHARS) {
        environment.log.error('Response from AI exceeds maximum length');
        return false;
      }

      if (result.usage) {
        environment.log.info(
          `Token usage: input=${result.usage.inputTokens ?? 0}, output=${result.usage.outputTokens ?? 0}`
        );
      }

      environment.setOutput('Extracted data', validJson);
      environment.log.info(`Data extracted successfully via ${resolved.provider}/${resolved.modelId}`);
      return true;
    } finally {
      clearTimeout(timer);
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    environment.log.error(`AI extraction failed: ${message}`);
    return false;
  }
}
