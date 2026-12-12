import {
  formatRateLimitMessage,
  getCooldownRemainingSeconds,
  GroqRateLimitError,
} from "./groqRateLimitError";

export type LessonErrorKind = "invalid" | "rate-limit" | "offline" | "timeout" | "server" | null;

export type LessonGenerationFields<TLesson> = {
  lesson: TLesson | null;
  loadingLesson: boolean;
  lessonError: string | null;
  lessonErrorKind: LessonErrorKind;
  lessonRetryAt: number | null;
};

export function getLessonFailureKind(error: unknown, isOnline = true): LessonErrorKind {
  if (error instanceof GroqRateLimitError) return "rate-limit";
  if (error instanceof Error && /rate.?limit|429|too many requests|busy/i.test(error.message))
    return "rate-limit";
  if (!isOnline) return "offline";
  if (error instanceof DOMException && error.name === "AbortError") return "timeout";
  if (error instanceof Error && /timed?\s*out|timeout/i.test(error.message)) return "timeout";
  if (error instanceof Error && /GROQ_API_KEY|authentication failed/i.test(error.message))
    return "server";
  if (error instanceof Error && /network|fetch failed|connection/i.test(error.message))
    return "offline";
  if (
    error instanceof Error &&
    /invalid|JSON|format|analysis|verified answer|exact question/i.test(error.message)
  )
    return "invalid";
  if (error instanceof TypeError) return "offline";
  return "server";
}

export function createLessonFailureFields<TLesson = unknown>(
  error: unknown,
  currentCooldownUntil: number | null,
  now = Date.now(),
  isOnline = true,
): LessonGenerationFields<TLesson> {
  const lessonErrorKind = getLessonFailureKind(error, isOnline);
  let lessonRetryAt: number | null = null;
  let lessonError: string;

  if (lessonErrorKind === "rate-limit") {
    const retrySeconds = error instanceof GroqRateLimitError ? error.retryAfterSeconds : undefined;
    const proposedRetryAt = retrySeconds === undefined ? null : now + retrySeconds * 1000;
    const activeCooldown =
      currentCooldownUntil !== null && currentCooldownUntil > now ? currentCooldownUntil : null;
    const retryAt = Math.max(proposedRetryAt ?? 0, activeCooldown ?? 0);
    lessonRetryAt = retryAt > 0 ? retryAt : null;
    const remaining = getCooldownRemainingSeconds(lessonRetryAt, now);
    lessonError = formatRateLimitMessage(
      remaining > 0 ? remaining : undefined,
      "Lesson generation",
    );
  } else {
    lessonError =
      lessonErrorKind === "offline"
        ? "Your connection dropped before the lesson finished."
        : lessonErrorKind === "timeout"
          ? "The lesson took too long to prepare."
          : lessonErrorKind === "invalid"
            ? "Couldn't generate this lesson, please try again."
            : "Couldn't generate this lesson, please try again.";
  }

  return {
    lesson: null,
    loadingLesson: false,
    lessonError,
    lessonErrorKind,
    lessonRetryAt,
  };
}

export function applyLessonFailureToTurn<TTurn extends { answer: unknown }, TLesson>(
  turn: TTurn,
  fields: LessonGenerationFields<TLesson>,
): TTurn & LessonGenerationFields<TLesson> {
  return { ...turn, ...fields };
}

export function applyLessonSuccessToTurn<TTurn extends { answer: unknown }, TLesson>(
  turn: TTurn,
  lesson: TLesson,
): TTurn & LessonGenerationFields<TLesson> {
  return {
    ...turn,
    lesson,
    loadingLesson: false,
    lessonError: null,
    lessonErrorKind: null,
    lessonRetryAt: null,
  };
}
