import { type GenerateContentResponse, GoogleGenAI } from '@google/genai';

export const GEMINI_MODEL = 'gemini-4-hydrogen';
export const GEMINI_FALLBACK_MODEL = 'gemini-3.1-flash-lite';
export const GEMINI_TEXT_MODELS = [GEMINI_MODEL, GEMINI_FALLBACK_MODEL] as const;

export function getServerGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function getRawErrorText(err: unknown): string {
  if (!err) return '';
  if (err instanceof Error) return err.message || String(err);
  return String(err);
}

export function getErrorStatusCode(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const e = err as Record<string, unknown>;
  if (typeof e.status === 'number') return e.status;
  if (typeof e.code === 'number') return e.code;
  const msg = e.message ? String(e.message) : '';
  const match = msg.match(/"code"\s*:\s*(\d{3})|\b(400|401|403|404|429|500|502|503|504)\b/);
  if (match) {
    const num = Number(match[1] || match[2]);
    if (Number.isFinite(num)) return num;
  }
  return undefined;
}

export function extractRetryAfterSeconds(err: unknown): number | undefined {
  const raw = getRawErrorText(err);
  const secMatch =
    raw.match(/please\s+retry\s+in\s+([0-9]+(?:\.[0-9]+)?)s/i) ||
    raw.match(/"retryDelay"\s*:\s*"([0-9]+(?:\.[0-9]+)?)s"/i);
  if (secMatch) {
    const parsed = Number(secMatch[1]);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.min(120, Math.ceil(parsed));
    }
  }
  return undefined;
}

export function isRateLimitOrQuotaError(err: unknown): boolean {
  const status = getErrorStatusCode(err);
  if (status === 429) return true;
  const lower = getRawErrorText(err).toLowerCase();
  return (
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit') ||
    lower.includes('quota exceeded') ||
    lower.includes('too many requests')
  );
}

export function isDailyOrHardQuotaError(err: unknown): boolean {
  const lower = getRawErrorText(err).toLowerCase();
  return (
    lower.includes('limit: 0') ||
    lower.includes('perday') ||
    lower.includes('per_day') ||
    lower.includes('daily') ||
    lower.includes('requestsperday')
  );
}

function isModelUnavailableError(err: unknown): boolean {
  const status = getErrorStatusCode(err);
  if (status && [404, 500, 502, 503, 504].includes(status)) return true;
  const lower = getRawErrorText(err).toLowerCase();
  return (
    lower.includes('not_found') ||
    lower.includes('unavailable') ||
    lower.includes('overloaded') ||
    lower.includes('timeout') ||
    lower.includes('econnreset') ||
    lower.includes('fetch failed')
  );
}

/**
 * Invokes Gemini `generateContent` starting with primary model (`gemini-4-hydrogen`)
 * and falling back once to `gemini-3.1-flash-lite` on rate-limit/quota (429) or
 * temporary unavailability (404/503), without spamming repeated retries into a 429 limit.
 */
export async function generateContentWithFallback(
  ai: GoogleGenAI,
  buildRequest: (
    model: string
  ) => Parameters<GoogleGenAI['models']['generateContent']>[0]
): Promise<GenerateContentResponse> {
  let lastError: unknown;

  for (let idx = 0; idx < GEMINI_TEXT_MODELS.length; idx++) {
    const model = GEMINI_TEXT_MODELS[idx];
    const hasNextModel = idx < GEMINI_TEXT_MODELS.length - 1;

    try {
      return await ai.models.generateContent(buildRequest(model));
    } catch (err) {
      lastError = err;
      const is429 = isRateLimitOrQuotaError(err);
      const isTransientServer = isModelUnavailableError(err);

      // Do not retry non-transient auth/validation errors
      if (!is429 && !isTransientServer) {
        throw err;
      }

      // Immediately switch to the next free-tier model if available
      if (hasNextModel) {
        continue;
      }

      // Only perform a single short wait + retry on the final model when NOT a daily/zero quota exhaustion
      if (is429) {
        const retrySec = extractRetryAfterSeconds(err);
        if (!isDailyOrHardQuotaError(err) && retrySec && retrySec <= 3) {
          await new Promise((resolve) => setTimeout(resolve, retrySec * 1000 + 150));
          return await ai.models.generateContent(buildRequest(model));
        }
        throw err;
      }

      if (isTransientServer) {
        await new Promise((resolve) => setTimeout(resolve, 750));
        return await ai.models.generateContent(buildRequest(model));
      }
    }
  }

  throw lastError;
}

/**
 * Legacy helper for batch operations (e.g. PDF catalogue parsing).
 * Avoids retry storms on 429 while still retrying transient 5xx/network glitches.
 */
export async function callGeminiWithRetry<T>(
  operation: () => Promise<T>,
  maxAttempts = 2
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      if (isRateLimitOrQuotaError(err)) {
        const retrySec = extractRetryAfterSeconds(err);
        if (attempt < maxAttempts && !isDailyOrHardQuotaError(err) && retrySec && retrySec <= 4) {
          await new Promise((resolve) => setTimeout(resolve, retrySec * 1000 + 200));
          continue;
        }
        throw err;
      }
      if (!isModelUnavailableError(err) || attempt === maxAttempts) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, attempt === 1 ? 800 : 1800));
    }
  }
  throw lastError;
}

export function formatGeminiHttpError(err: unknown): {
  status: number;
  message: string;
  retryAfterSeconds?: number;
} {
  const code = getErrorStatusCode(err);
  const raw = getRawErrorText(err) || 'AI service error';
  const lower = raw.toLowerCase();

  let cleanMsg = raw;
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string } };
    if (parsed?.error?.message) cleanMsg = parsed.error.message;
  } catch {
    // keep raw string
  }

  // Safe server-side diagnostic log (never logs API keys)
  console.warn('[Gemini API diagnostic]', {
    code: code ?? 'unknown',
    summary: cleanMsg.replace(/\s+/g, ' ').slice(0, 260),
  });

  if (code === 429 || lower.includes('resource_exhausted') || lower.includes('quota')) {
    const retryAfterSeconds = extractRetryAfterSeconds(err);
    if (isDailyOrHardQuotaError(err)) {
      return {
        status: 429,
        message:
          'Gemini API daily or project quota has been reached for the configured API key. Try again after quota reset or update GEMINI_API_KEY in Settings > Secrets.',
      };
    }
    if (retryAfterSeconds) {
      return {
        status: 429,
        retryAfterSeconds,
        message: `AI rate limit reached temporarily. Please wait ~${retryAfterSeconds} second${retryAfterSeconds === 1 ? '' : 's'} and try again.`,
      };
    }
    return {
      status: 429,
      message: 'AI rate limit or quota reached temporarily. Please wait a moment and try again.',
    };
  }

  if (
    code === 401 ||
    code === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied') ||
    lower.includes('gemini_api_key is not configured')
  ) {
    return {
      status: 503,
      message: 'AI service API key is missing or unauthorized on the server. Verify GEMINI_API_KEY configuration.',
    };
  }
  if (code === 404 || lower.includes('not_found')) {
    return {
      status: 502,
      message: 'Configured AI model is currently unavailable. Please contact the store administrator.',
    };
  }
  if (code === 503 || lower.includes('unavailable') || lower.includes('overloaded')) {
    return {
      status: 503,
      message: 'AI service is temporarily busy. Please try again in a few seconds.',
    };
  }
  if (lower.includes('fetch failed') || lower.includes('econnreset') || lower.includes('timeout')) {
    return {
      status: 504,
      message: 'Network timeout while contacting the AI service. Please try again.',
    };
  }

  return {
    status: 500,
    message: cleanMsg.slice(0, 300) || 'Unable to process AI request right now.',
  };
}

export function normalizeChatHistory(
  history: unknown,
  currentMessage: string,
  maxItems = 8
): Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> {
  if (!Array.isArray(history)) return [];

  const normalized: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
  for (const item of history) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as { role?: string; text?: string; isError?: boolean };
    if (rec.isError) continue;
    const text = typeof rec.text === 'string' ? rec.text.trim() : '';
    if (!text) continue;
    const role: 'user' | 'model' = rec.role === 'assistant' || rec.role === 'model' ? 'model' : 'user';

    // Gemini requires multi-turn conversations to begin with a 'user' turn
    if (normalized.length === 0 && role === 'model') continue;

    // Merge consecutive turns from the same role so turns strictly alternate
    const prev = normalized[normalized.length - 1];
    if (prev && prev.role === role) {
      prev.parts[0].text = `${prev.parts[0].text}\n${text.slice(0, 1000)}`.slice(0, 1800);
    } else {
      normalized.push({ role, parts: [{ text: text.slice(0, 1000) }] });
    }
  }

  // Drop trailing user message if the client already appended the current message to history
  const trimmedCurrent = currentMessage.trim();
  const last = normalized[normalized.length - 1];
  if (last && last.role === 'user' && last.parts[0].text.trim() === trimmedCurrent) {
    normalized.pop();
  }

  const sliced = normalized.slice(-maxItems);
  while (sliced.length > 0 && sliced[0].role === 'model') {
    sliced.shift();
  }
  return sliced;
}
