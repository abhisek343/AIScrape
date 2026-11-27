import {
  API_KEY_PREFIX,
  extractBearerToken,
  generateApiKey,
  hashApiKey,
  hasScope,
  parseScopes,
} from './api-key';

describe('API key utilities', () => {
  it('generates prefixed keys with deterministic SHA-256 hashes', () => {
    const first = generateApiKey();
    const second = generateApiKey();

    expect(first.rawKey.startsWith(API_KEY_PREFIX)).toBe(true);
    expect(first.keyPrefix).toBe(first.rawKey.slice(0, 14));
    expect(first.keyHash).toBe(hashApiKey(first.rawKey));
    expect(first.rawKey).not.toBe(second.rawKey);
    expect(first.keyHash).toHaveLength(64);
  });

  it('extracts Bearer tokens and rejects malformed headers', () => {
    const key = generateApiKey().rawKey;
    expect(extractBearerToken(`Bearer ${key}`)).toBe(key);
    expect(extractBearerToken(`bearer   ${key}`)).toBe(key);
    expect(extractBearerToken('Basic abc123')).toBeNull();
    expect(extractBearerToken('Bearer short')).toBeNull();
    expect(extractBearerToken(null)).toBeNull();
  });

  it('parses and enforces scopes accurately', () => {
    const scopes = parseScopes('workflows:run, mcp:use , ');
    expect(scopes).toEqual(['workflows:run', 'mcp:use']);
    expect(hasScope(scopes, 'mcp:use')).toBe(true);
    expect(hasScope(scopes, 'workflows:read')).toBe(false);
    expect(hasScope(['*'], 'workflows:read')).toBe(true);
  });
});
