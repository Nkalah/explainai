import { GroqRateLimitError } from "./groqRateLimitError";

const GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions";
const MAX_RETRIES = 3;
const BASE_DELAY_MS = 1000;
const MAX_AUTOMATIC_RETRY_WAIT_MS = 30000;

export type GroqMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type GroqJsonResult = {
  data: Record<string, unknown> | null;
  raw?: string;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
};

export type GroqJsonRequestOptions = {
  temperature?: number;
  maxTokens?: number;
};

export class GroqConfigurationError extends Error {
  constructor() {
    super("GROQ_API_KEY is not configured. Set it in the server-side environment or .env file.");
    this.name = "GroqConfigurationError";
  }
}

export class GroqJsonValidationError extends Error {
  constructor(public readonly failedGeneration?: string) {
    super("Groq rejected the generated response as invalid JSON.");
    this.name = "GroqJsonValidationError";
  }
}

function parseRetryDurationSeconds(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 && Number.isSafeInteger(Math.ceil(value))
      ? value
      : undefined;
  }
  if (typeof value !== "string") return undefined;

  const text = value.trim();
  if (!text) return undefined;
  const numeric = Number(text);
  if (Number.isFinite(numeric) && numeric > 0 && Number.isSafeInteger(Math.ceil(numeric))) {
    return numeric;
  }

  const unitPattern =
    /(\d+(?:\.\d+)?)\s*(milliseconds?|ms|seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)/gi;
  const parts = [...text.matchAll(unitPattern)];
  if (parts.length === 0 || text.replace(unitPattern, "").replace(/[\s,]+/g, "")) {
    return undefined;
  }

  const unitSeconds = (unit: string) => {
    const normalized = unit.toLowerCase();
    if (normalized === "h" || normalized.startsWith("hour") || normalized.startsWith("hr")) {
      return 3600;
    }
    if (normalized === "m" || normalized.startsWith("minute") || normalized.startsWith("min")) {
      return 60;
    }
    if (normalized === "ms" || normalized.startsWith("millisecond")) return 0.001;
    return 1;
  };
  const seconds = parts.reduce((total, part) => total + Number(part[1]) * unitSeconds(part[2]), 0);
  return Number.isFinite(seconds) && seconds > 0 && Number.isSafeInteger(Math.ceil(seconds))
    ? seconds
    : undefined;
}

function retryAfterDateSeconds(value: string, now: number): number | undefined {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return undefined;
  const seconds = Math.ceil((timestamp - now) / 1000);
  return seconds > 0 ? seconds : undefined;
}

function bodyRetryAfterSeconds(errorBody: string): number | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(errorBody);
  } catch {
    parsed = null;
  }

  if (isRecord(parsed)) {
    const error = isRecord(parsed.error) ? parsed.error : null;
    const metadata = error && isRecord(error.metadata) ? error.metadata : null;
    const candidates = [
      parsed.retry_after,
      parsed.retryAfter,
      error?.retry_after,
      error?.retryAfter,
      metadata?.retry_after,
      metadata?.retry_after_seconds,
      metadata?.retryAfterSeconds,
    ];
    for (const candidate of candidates) {
      const duration = parseRetryDurationSeconds(candidate);
      if (duration !== undefined) return duration;
    }

    const message = error && typeof error.message === "string" ? error.message : "";
    const retryPhrase = message.match(
      /(?:try again|retry)[\s\S]{0,60}?\bin\s+((?:\d+(?:\.\d+)?\s*(?:milliseconds?|ms|seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)\s*)+)/i,
    );
    if (retryPhrase) return parseRetryDurationSeconds(retryPhrase[1]);
  }

  const retryPhrase = errorBody.match(
    /(?:try again|retry)[\s\S]{0,60}?\bin\s+((?:\d+(?:\.\d+)?\s*(?:milliseconds?|ms|seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)\s*)+)/i,
  );
  return retryPhrase ? parseRetryDurationSeconds(retryPhrase[1]) : undefined;
}

export function extractRetryAfterSeconds(
  headers: Headers,
  errorBody: string,
  now = Date.now(),
): number | undefined {
  const retryAfter = headers.get("retry-after");
  if (retryAfter) {
    const seconds = parseRetryDurationSeconds(retryAfter) ?? retryAfterDateSeconds(retryAfter, now);
    if (seconds !== undefined) return seconds;
  }

  const metadataDuration = bodyRetryAfterSeconds(errorBody);
  if (metadataDuration !== undefined) return metadataDuration;

  const resetDurations = [
    headers.get("x-ratelimit-reset-requests"),
    headers.get("x-ratelimit-reset-tokens"),
  ]
    .map((value) => parseRetryDurationSeconds(value))
    .filter((value): value is number => value !== undefined);
  if (resetDurations.length > 0) return Math.max(...resetDurations);

  return undefined;
}

function automaticRetryDelayMs(retryNumber: number): number {
  return Math.min(BASE_DELAY_MS * 2 ** Math.max(0, retryNumber - 1), MAX_AUTOMATIC_RETRY_WAIT_MS);
}

export async function callGroqJson(
  messages: GroqMessage[],
  requestOptions: GroqJsonRequestOptions = {},
): Promise<GroqJsonResult> {
  return callGroq(messages, { jsonMode: true, retryCount: 0, ...requestOptions });
}

export async function callGroqText(
  messages: GroqMessage[],
  retryCount = 0,
): Promise<{ text: string; usage?: GroqJsonResult["usage"] }> {
  const { data, usage } = await callGroq(messages, { jsonMode: false, retryCount });
  return { text: (data as { text?: string } | null)?.text ?? "", usage };
}

interface CallGroqOptions {
  jsonMode: boolean;
  retryCount: number;
  temperature?: number;
  maxTokens?: number;
}

async function callGroq(
  messages: GroqMessage[],
  options: CallGroqOptions,
): Promise<GroqJsonResult> {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    throw new GroqConfigurationError();
  }

  let response: Response;
  try {
    response = await fetch(GROQ_API_URL, {
      method: "POST",
      signal: AbortSignal.timeout(60000),
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "openai/gpt-oss-120b",
        ...(options.jsonMode ? { response_format: { type: "json_object" } } : {}),
        ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
        ...(options.maxTokens !== undefined ? { max_tokens: options.maxTokens } : {}),
        messages,
      }),
    });
  } catch (error) {
    if (
      error instanceof DOMException &&
      (error.name === "AbortError" || error.name === "TimeoutError")
    ) {
      throw new Error("Groq request timed out after 60 seconds.");
    }
    throw new Error("Groq request failed: unable to reach the AI service.");
  }

  if (response.status === 429) {
    const errorBody = await response.text();
    const retryAfterSeconds = extractRetryAfterSeconds(response.headers, errorBody);
    const retryAfterMs = retryAfterSeconds === undefined ? 0 : retryAfterSeconds * 1000;
    const nextRetry = options.retryCount + 1;

    if (
      retryAfterMs >= MAX_AUTOMATIC_RETRY_WAIT_MS ||
      retryAfterMs + 500 > MAX_AUTOMATIC_RETRY_WAIT_MS
    ) {
      throw new GroqRateLimitError({
        retryAfterSeconds,
        technicalCause: { status: response.status, body: errorBody },
      });
    }

    if (nextRetry <= MAX_RETRIES) {
      const delay = retryAfterMs > 0 ? retryAfterMs + 500 : automaticRetryDelayMs(nextRetry);

      console.error(
        `Groq rate limited (attempt ${nextRetry}/${MAX_RETRIES}). Retrying in ${delay}ms...`,
      );
      await new Promise((resolve) => setTimeout(resolve, delay));
      return callGroq(messages, { ...options, retryCount: nextRetry });
    }

    throw new GroqRateLimitError({
      retryAfterSeconds: retryAfterSeconds ?? Math.ceil(automaticRetryDelayMs(nextRetry) / 1000),
      technicalCause: { status: response.status, body: errorBody },
    });
  }

  if (!response.ok) {
    const errorBody = await response.text();

    if (response.status === 401 || response.status === 403) {
      console.error("Groq authentication failed:", response.status);
      throw new Error(
        "Groq authentication failed. Check the server-side GROQ_API_KEY configuration.",
      );
    }

    if (response.status === 400) {
      let errorJson: unknown;
      try {
        errorJson = JSON.parse(errorBody);
      } catch {
        errorJson = null;
      }

      if (
        options.jsonMode &&
        isRecord(errorJson) &&
        isRecord(errorJson.error) &&
        errorJson.error.code === "json_validate_failed"
      ) {
        throw new GroqJsonValidationError(
          typeof errorJson.error.failed_generation === "string"
            ? errorJson.error.failed_generation
            : undefined,
        );
      }
    }

    if (response.status >= 500) {
      console.error("Groq API server error:", response.status);
      throw new Error("Groq is temporarily unavailable. Please try again shortly.");
    }

    console.error("Groq API error:", response.status);
    throw new Error(`Groq API request failed (${response.status}).`);
  }

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw new Error("Groq returned malformed JSON instead of a valid API response.");
  }
  if (!isRecord(json)) {
    throw new Error("Groq returned an unexpected API response.");
  }
  const choice = Array.isArray(json.choices) ? json.choices[0] : null;
  const choiceMessage = isRecord(choice) && isRecord(choice.message) ? choice.message : null;
  const usage = isRecord(json.usage)
    ? {
        prompt_tokens: typeof json.usage.prompt_tokens === "number" ? json.usage.prompt_tokens : 0,
        completion_tokens:
          typeof json.usage.completion_tokens === "number" ? json.usage.completion_tokens : 0,
        total_tokens: typeof json.usage.total_tokens === "number" ? json.usage.total_tokens : 0,
      }
    : undefined;

  const raw = typeof choiceMessage?.content === "string" ? choiceMessage.content : undefined;

  if (!raw) {
    return { data: null, usage };
  }

  if (options.jsonMode) {
    const data = parseJsonResponse(raw);
    if (!data && process.env.NODE_ENV !== "production") {
      console.error("Failed to parse Groq JSON response:", raw);
    }
    return { data, raw, usage };
  }

  return { data: { text: raw } as Record<string, unknown>, usage };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJsonResponse(raw: string): Record<string, unknown> | null {
  let candidate = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace >= firstBrace) {
    candidate = candidate.slice(firstBrace, lastBrace + 1);
  }

  const repaired = repairUnescapedBackslashes(candidate);
  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    try {
      parsed = JSON.parse(repaired);
    } catch {
      return null;
    }
  }

  if (repaired !== candidate) {
    try {
      parsed = JSON.parse(repaired);
    } catch {
      // Keep the original parse when repairing would make an otherwise valid response invalid.
    }
  }

  return isRecord(parsed) ? parsed : null;
}

function repairUnescapedBackslashes(text: string): string {
  let repaired = "";
  for (let index = 0; index < text.length; index++) {
    if (text[index] !== "\\") {
      repaired += text[index];
      continue;
    }

    const next = text[index + 1];
    if (!next) {
      repaired += "\\\\";
      continue;
    }

    if (next === "u" && /^[\da-f]{4}$/i.test(text.slice(index + 2, index + 6))) {
      repaired += text.slice(index, index + 6);
      index += 5;
      continue;
    }

    if (
      next === '"' ||
      next === "\\" ||
      next === "/" ||
      (["b", "f", "n", "r", "t"].includes(next) && !/[a-z]/i.test(text[index + 2] ?? ""))
    ) {
      repaired += `\\${next}`;
      index++;
      continue;
    }

    repaired += "\\\\";
  }

  return repaired;
}
