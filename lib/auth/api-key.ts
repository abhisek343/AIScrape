import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import prisma from '@/lib/prisma';

export const API_KEY_PREFIX = 'ais_live_';

export type ApiKeyScope = 'workflows:run' | 'workflows:read' | 'mcp:use';

export type GeneratedApiKey = {
  rawKey: string;
  keyPrefix: string;
  keyHash: string;
};

export type AuthenticatedApiKey = {
  id: string;
  userId: string;
  name: string;
  scopes: string[];
};

export function hashApiKey(rawKey: string): string {
  return createHash('sha256').update(rawKey).digest('hex');
}

export function generateApiKey(): GeneratedApiKey {
  const secret = randomBytes(24).toString('hex');
  const rawKey = `${API_KEY_PREFIX}${secret}`;
  const keyPrefix = rawKey.slice(0, 14);
  const keyHash = hashApiKey(rawKey);
  return { rawKey, keyPrefix, keyHash };
}

export function parseScopes(scopesCsv: string): string[] {
  return scopesCsv
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function hasScope(grantedScopes: string[], requiredScope: ApiKeyScope): boolean {
  return grantedScopes.includes('*') || grantedScopes.includes(requiredScope);
}

export function extractBearerToken(authorizationHeader: string | null): string | null {
  if (!authorizationHeader) return null;
  const match = authorizationHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  return token.length >= 16 ? token : null;
}

export async function authenticateApiKey(
  request: Request,
  requiredScope?: ApiKeyScope,
): Promise<{ ok: true; key: AuthenticatedApiKey } | { ok: false; status: number; error: string }> {
  const rawKey =
    extractBearerToken(request.headers.get('authorization')) ||
    request.headers.get('x-api-key')?.trim() ||
    null;

  if (!rawKey || !rawKey.startsWith(API_KEY_PREFIX)) {
    return { ok: false, status: 401, error: 'Missing or invalid API key' };
  }

  const candidateHash = hashApiKey(rawKey);
  const record = await prisma.apiKey.findUnique({
    where: { keyHash: candidateHash },
  });

  if (!record || record.revokedAt) {
    return { ok: false, status: 401, error: 'API key is invalid or revoked' };
  }

  // Constant-time hash comparison defense-in-depth
  const a = Buffer.from(record.keyHash, 'hex');
  const b = Buffer.from(candidateHash, 'hex');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, status: 401, error: 'API key mismatch' };
  }

  const scopes = parseScopes(record.scopes);
  if (requiredScope && !hasScope(scopes, requiredScope)) {
    return { ok: false, status: 403, error: `API key missing required scope: ${requiredScope}` };
  }

  // Update lastUsedAt asynchronously without blocking request latency
  void prisma.apiKey
    .update({
      where: { id: record.id },
      data: { lastUsedAt: new Date() },
    })
    .catch(() => {});

  return {
    ok: true,
    key: {
      id: record.id,
      userId: record.userId,
      name: record.name,
      scopes,
    },
  };
}
