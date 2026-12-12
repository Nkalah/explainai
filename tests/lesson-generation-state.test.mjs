import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

async function loadTypeScriptModule(path, replacements = []) {
  let source = await readFile(new URL(path, import.meta.url), "utf8");
  for (const [from, to] of replacements) source = source.replace(from, to);
  const javascript = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(javascript).toString("base64")}`);
}

const rateLimitModule = await loadTypeScriptModule("../src/lib/groqRateLimitError.ts");
const {
  formatRateLimitMessage,
  getCooldownRemainingSeconds,
  isCooldownActive,
  GroqRateLimitError,
} = rateLimitModule;
const rateLimitModuleUrl = `data:text/javascript;base64,${Buffer.from(
  ts.transpileModule(
    await readFile(new URL("../src/lib/groqRateLimitError.ts", import.meta.url), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText,
).toString("base64")}`;
const { applyLessonFailureToTurn, applyLessonSuccessToTurn, createLessonFailureFields } =
  await loadTypeScriptModule("../src/lib/lessonGenerationState.ts", [
    ['from "./groqRateLimitError";', `from "${rateLimitModuleUrl}";`],
  ]);

test("formatted rate-limit messages are preserved instead of nested", () => {
  const message = formatRateLimitMessage(469, "Lesson generation");
  const error = new GroqRateLimitError(message);
  const legacyMessage =
    "I'm getting a lot of questions right now — please try again in about 469 seconds.";
  const legacyError = new GroqRateLimitError(legacyMessage);

  assert.equal(
    message,
    "Lesson generation is temporarily busy. Please try again in about 8 minutes.",
  );
  assert.equal(error.message, message);
  assert.doesNotMatch(error.message, /temporarily busy.*temporarily busy/i);
  assert.equal(legacyError.message, legacyMessage);
});

test("cooldown disables retry until its expiry and then makes it available", () => {
  const retryAt = 20_000;

  assert.equal(getCooldownRemainingSeconds(retryAt, 10_000), 10);
  assert.equal(getCooldownRemainingSeconds(retryAt, 19_999), 1);
  assert.equal(getCooldownRemainingSeconds(retryAt, 20_000), 0);
  assert.equal(isCooldownActive(retryAt, 10_000), true);
  assert.equal(isCooldownActive(retryAt, 20_000), false);
});

test("failed lesson generation preserves the successful text explanation", () => {
  const now = 1_000_000;
  const answer = { reply: "Recursion solves a problem by reducing it to a smaller one." };
  const originalTurn = {
    answer,
    lesson: null,
    loadingLesson: true,
    lessonError: null,
    lessonErrorKind: null,
    lessonRetryAt: null,
  };
  const error = new GroqRateLimitError({
    retryAfterSeconds: 469,
    technicalCause: { provider: "private diagnostic" },
  });
  const fields = createLessonFailureFields(error, null, now);
  const failedTurn = applyLessonFailureToTurn(originalTurn, fields);

  assert.equal(failedTurn.answer, answer);
  assert.equal(failedTurn.loadingLesson, false);
  assert.equal(failedTurn.lessonErrorKind, "rate-limit");
  assert.equal(failedTurn.lessonRetryAt, now + 469_000);
  assert.equal(
    failedTurn.lessonError,
    "Lesson generation is temporarily busy. Please try again in about 8 minutes.",
  );
  assert.equal(JSON.stringify(failedTurn).includes("private diagnostic"), false);
  assert.equal(error.technicalCause.provider, "private diagnostic");
  assert.equal(Object.keys(error).includes("technicalCause"), false);
});

test("missing retry timing gets safe copy without inventing a cooldown", () => {
  const error = new GroqRateLimitError({ technicalCause: "provider omitted retry timing" });
  const fields = createLessonFailureFields(error, null, 1000);

  assert.equal(fields.lessonRetryAt, null);
  assert.equal(fields.lessonErrorKind, "rate-limit");
  assert.equal(
    fields.lessonError,
    "Lesson generation is temporarily busy. Please try again shortly.",
  );
});

test("normal errors stay non-rate-limit failures", () => {
  const fields = createLessonFailureFields(new Error("lesson validation failed"), null, 1000);

  assert.equal(fields.lessonErrorKind, "server");
  assert.equal(fields.lessonRetryAt, null);
  assert.match(fields.lessonError, /Couldn't generate this lesson/);
});

test("successful lesson generation preserves the answer and clears the failure state", () => {
  const answer = { reply: "The text explanation succeeded." };
  const failedTurn = {
    answer,
    lesson: null,
    loadingLesson: false,
    lessonError: "rate limited",
    lessonErrorKind: "rate-limit",
    lessonRetryAt: 5000,
  };
  const lesson = { title: "Recursion", scenes: [] };
  const recoveredTurn = applyLessonSuccessToTurn(failedTurn, lesson);

  assert.equal(recoveredTurn.answer, answer);
  assert.equal(recoveredTurn.lesson, lesson);
  assert.equal(recoveredTurn.lessonError, null);
  assert.equal(recoveredTurn.lessonErrorKind, null);
  assert.equal(recoveredTurn.lessonRetryAt, null);
});
