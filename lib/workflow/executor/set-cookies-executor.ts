import { ExecutionEnvironment } from '@/types/executor';
import { SetCookiesTask } from '@/lib/workflow/task/set-cookies';
import { safeJsonParse } from '@/lib/safe-json';
import { failExecutor, requirePage } from '@/lib/workflow/executor/executor-helpers';

const MAX_COOKIES = 50;
const MAX_COOKIE_NAME_LENGTH = 256;
const MAX_COOKIE_VALUE_LENGTH = 4096;
const FORBIDDEN_COOKIE_NAMES = ['__Secure-', '__Host-', 'HttpOnly', 'Secure', 'SameSite'];

type RawCookie = {
  name: string;
  value: string;
  url?: string;
  domain?: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
};

function validateCookie(cookie: unknown): { valid: boolean; error?: string } {
  if (!cookie || typeof cookie !== 'object') {
    return { valid: false, error: 'Cookie must be an object' };
  }
  const c = cookie as Record<string, unknown>;

  if (!c.name || typeof c.name !== 'string') {
    return { valid: false, error: 'Cookie name is required and must be a string' };
  }
  if (!c.value || typeof c.value !== 'string') {
    return { valid: false, error: 'Cookie value is required and must be a string' };
  }
  if (c.name.length > MAX_COOKIE_NAME_LENGTH) {
    return { valid: false, error: `Cookie name exceeds maximum length of ${MAX_COOKIE_NAME_LENGTH}` };
  }
  if (c.value.length > MAX_COOKIE_VALUE_LENGTH) {
    return { valid: false, error: `Cookie value exceeds maximum length of ${MAX_COOKIE_VALUE_LENGTH}` };
  }
  for (const forbiddenName of FORBIDDEN_COOKIE_NAMES) {
    if (c.name.startsWith(forbiddenName)) {
      return { valid: false, error: `Cookie name cannot start with '${forbiddenName}'` };
    }
  }
  if (c.domain && typeof c.domain === 'string') {
    try {
      new URL(`http://${c.domain}`);
    } catch {
      return { valid: false, error: 'Invalid cookie domain format' };
    }
  }
  if (c.path && typeof c.path === 'string' && !c.path.startsWith('/')) {
    return { valid: false, error: 'Cookie path must start with /' };
  }

  return { valid: true };
}

export async function SetCookiesExecutor(
  environment: ExecutionEnvironment<typeof SetCookiesTask>
): Promise<boolean> {
  try {
    const cookiesJson = environment.getInput('Cookies (JSON)');
    const page = requirePage(environment);
    if (!page) return false;

    if (!cookiesJson) {
      environment.log.error('Cookies JSON not provided');
      return false;
    }

    const parseResult = safeJsonParse(cookiesJson, {
      maxSize: 10240,
      maxDepth: 5,
    });
    if (!parseResult.success) {
      environment.log.error(`Invalid cookies JSON: ${parseResult.error}`);
      return false;
    }

    const cookies = parseResult.data;
    if (!Array.isArray(cookies)) {
      environment.log.error('Cookies must be an array');
      return false;
    }
    if (cookies.length > MAX_COOKIES) {
      environment.log.error(`Too many cookies. Maximum allowed: ${MAX_COOKIES}`);
      return false;
    }

    for (let i = 0; i < cookies.length; i++) {
      const validation = validateCookie(cookies[i]);
      if (!validation.valid) {
        environment.log.error(`Cookie ${i + 1} validation failed: ${validation.error}`);
        return false;
      }
    }

    const currentUrl = page.url();
    const normalized = (cookies as RawCookie[]).map((cookie) => {
      if (!cookie.url && !cookie.domain && currentUrl && currentUrl !== 'about:blank') {
        return { ...cookie, url: currentUrl };
      }
      if (cookie.domain && !cookie.path) {
        return { ...cookie, path: '/' };
      }
      return cookie;
    });

    environment.log.info(`Setting ${normalized.length} cookies`);
    await page.context().addCookies(normalized);
    environment.log.info('Cookies set successfully');
    return true;
  } catch (error: unknown) {
    return failExecutor(environment, error);
  }
}
