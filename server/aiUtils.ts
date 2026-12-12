import { type GenerateContentResponse, GoogleGenAI, ThinkingLevel } from '@google/genai';

export const GEMINI_MODEL = 'gemini-4-hydrogen';
export const GEMINI_FALLBACK_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_TEXT_MODELS = [GEMINI_MODEL, GEMINI_FALLBACK_MODEL] as const;

const MODEL_COOLDOWN_MS = 45_000;
const DEFAULT_CALL_TIMEOUT_MS = 22_000;
const modelDegradedUntil = new Map<string, number>();

export function markModelDegraded(model: string, durationMs = MODEL_COOLDOWN_MS): void {
  modelDegradedUntil.set(model, Date.now() + durationMs);
}

export function clearModelCooldown(model?: string): void {
  if (model) {
    modelDegradedUntil.delete(model);
  } else {
    modelDegradedUntil.clear();
  }
}

export function getOrderedGeminiModels(now = Date.now()): string[] {
  const healthy: string[] = [];
  const degraded: string[] = [];
  for (const model of GEMINI_TEXT_MODELS) {
    const until = modelDegradedUntil.get(model) || 0;
    if (until > now) {
      degraded.push(model);
    } else {
      if (until > 0) modelDegradedUntil.delete(model);
      healthy.push(model);
    }
  }
  return [...healthy, ...degraded];
}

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
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('timeout') ||
    lower.includes('aborted') ||
    lower.includes('econnreset') ||
    lower.includes('fetch failed')
  );
}

function isAuthOrConfigError(err: unknown): boolean {
  const status = getErrorStatusCode(err);
  if (status === 401 || status === 403) return true;
  const lower = getRawErrorText(err).toLowerCase();
  return (
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied') ||
    lower.includes('gemini_api_key is not configured')
  );
}

async function runWithTimeout<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs = DEFAULT_CALL_TIMEOUT_MS
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`AI request timed out after ${Math.round(timeoutMs / 1000)}s`));
  }, timeoutMs);
  try {
    return await operation(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

function prepareModelRequest(
  rawReq: Parameters<GoogleGenAI['models']['generateContent']>[0],
  model: string,
  abortSignal: AbortSignal
): Parameters<GoogleGenAI['models']['generateContent']>[0] {
  const existingConfig = (rawReq.config || {}) as Record<string, unknown>;
  const hasThinking = 'thinkingConfig' in existingConfig;
  const nextConfig: Record<string, unknown> = {
    ...existingConfig,
    abortSignal: existingConfig.abortSignal || abortSignal,
  };
  if (model === GEMINI_MODEL && !hasThinking) {
    nextConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
  }
  return {
    ...rawReq,
    model,
    config: nextConfig as Parameters<GoogleGenAI['models']['generateContent']>[0]['config'],
  };
}

/**
 * Invokes Gemini `generateContent` using healthy model ordering (`gemini-4-hydrogen`
 * with low thinking latency, promoting `gemini-3.1-flash-lite` to first-choice during
 * transient 503/429 high-demand windows) and retries transient failures with short jittered backoff.
 */
export async function generateContentWithFallback(
  ai: GoogleGenAI,
  buildRequest: (
    model: string
  ) => Parameters<GoogleGenAI['models']['generateContent']>[0],
  options?: { timeoutMs?: number }
): Promise<GenerateContentResponse> {
  const orderedModels = getOrderedGeminiModels();
  const timeoutMs = Math.max(5_000, Math.min(45_000, options?.timeoutMs ?? DEFAULT_CALL_TIMEOUT_MS));
  let lastError: unknown;

  for (let idx = 0; idx < orderedModels.length; idx++) {
    const model = orderedModels[idx];
    const hasNextModel = idx < orderedModels.length - 1;
    const attemptsForModel = hasNextModel ? 1 : 2;

    for (let attempt = 1; attempt <= attemptsForModel; attempt++) {
      try {
        const res = await runWithTimeout(
          (signal) => ai.models.generateContent(prepareModelRequest(buildRequest(model), model, signal)),
          timeoutMs
        );
        modelDegradedUntil.delete(model);
        return res;
      } catch (err) {
        lastError = err;
        if (isAuthOrConfigError(err)) {
          throw err;
        }
        const is429 = isRateLimitOrQuotaError(err);
        const isTransient = isModelUnavailableError(err);

        if (!is429 && !isTransient) {
          throw err;
        }

        const isHardDaily = is429 && isDailyOrHardQuotaError(err);
        markModelDegraded(model, isHardDaily ? 120_000 : MODEL_COOLDOWN_MS);

        if (attempt < attemptsForModel) {
          if (is429) {
            const retrySec = extractRetryAfterSeconds(err);
            if (!isHardDaily && retrySec && retrySec <= 4) {
              await new Promise((resolve) => setTimeout(resolve, retrySec * 1000 + 150));
              continue;
            }
            break;
          }
          const jitter = Math.floor(Math.random() * 250);
          await new Promise((resolve) => setTimeout(resolve, 600 + jitter));
          continue;
        }
      }
    }
  }

  throw lastError;
}

/**
 * Helper for batch operations (e.g. PDF catalogue parsing).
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
      retryAfterSeconds: 5,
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
  if (
    code === 503 ||
    lower.includes('unavailable') ||
    lower.includes('overloaded') ||
    lower.includes('high demand')
  ) {
    return {
      status: 503,
      retryAfterSeconds: 4,
      message: 'AI service is temporarily busy. Please try again in a few seconds.',
    };
  }
  if (
    code === 504 ||
    lower.includes('fetch failed') ||
    lower.includes('econnreset') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('aborted')
  ) {
    return {
      status: 504,
      retryAfterSeconds: 3,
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
