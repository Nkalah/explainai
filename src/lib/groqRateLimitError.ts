export type GroqRateLimitErrorOptions = {
  retryAfterSeconds?: number;
  technicalCause?: unknown;
};

const FRIENDLY_RATE_LIMIT_MESSAGE =
  /^(?:(?:The AI service|Lesson generation) is temporarily busy\.|I'm getting a lot of questions right now\s+[—-])/i;

export function normalizeRetryAfterSeconds(value: unknown): number | undefined {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value <= 0 ||
    !Number.isSafeInteger(Math.ceil(value))
  ) {
    return undefined;
  }
  return Math.ceil(value);
}

export function formatRetryDuration(seconds: number): string {
  const duration = Math.max(1, Math.ceil(seconds));
  if (duration < 60) return `${duration} second${duration === 1 ? "" : "s"}`;
  if (duration < 3600) {
    const minutes = Math.ceil(duration / 60);
    return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  }
  const hours = Math.ceil(duration / 3600);
  return `${hours} hour${hours === 1 ? "" : "s"}`;
}

export function formatRateLimitMessage(
  retryAfterSeconds?: number,
  subject = "The AI service",
): string {
  const duration = normalizeRetryAfterSeconds(retryAfterSeconds);
  return duration === undefined
    ? `${subject} is temporarily busy. Please try again shortly.`
    : `${subject} is temporarily busy. Please try again in about ${formatRetryDuration(duration)}.`;
}

export function getCooldownRemainingSeconds(
  retryAt: number | null | undefined,
  now = Date.now(),
): number {
  if (retryAt === null || retryAt === undefined || !Number.isFinite(retryAt)) return 0;
  return Math.max(0, Math.ceil((retryAt - now) / 1000));
}

export function isCooldownActive(retryAt: number | null | undefined, now = Date.now()): boolean {
  return getCooldownRemainingSeconds(retryAt, now) > 0;
}

export class GroqRateLimitError extends Error {
  readonly retryAfterSeconds?: number;
  declare readonly technicalCause?: unknown;

  constructor(options: GroqRateLimitErrorOptions | string = {}) {
    const legacyMessage = typeof options === "string" ? options : undefined;
    const isAlreadyFormatted =
      legacyMessage !== undefined && FRIENDLY_RATE_LIMIT_MESSAGE.test(legacyMessage);
    const retryAfterSeconds =
      typeof options === "string"
        ? undefined
        : normalizeRetryAfterSeconds(options.retryAfterSeconds);

    super(isAlreadyFormatted ? legacyMessage : "Groq request was rate limited (HTTP 429).");
    this.name = "GroqRateLimitError";
    this.retryAfterSeconds = retryAfterSeconds;
    const technicalCause =
      typeof options === "string"
        ? isAlreadyFormatted
          ? undefined
          : options
        : options.technicalCause;
    if (technicalCause !== undefined) {
      Object.defineProperty(this, "technicalCause", {
        configurable: false,
        enumerable: false,
        value: technicalCause,
        writable: false,
      });
    }
  }
}
