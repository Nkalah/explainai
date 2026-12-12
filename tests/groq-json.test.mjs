import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const clientSource = await readFile(new URL("../src/lib/groqClient.ts", import.meta.url), "utf8");
const rateLimitSource = await readFile(
  new URL("../src/lib/groqRateLimitError.ts", import.meta.url),
  "utf8",
);
const rateLimitJavascript = ts.transpileModule(rateLimitSource, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const rateLimitModuleUrl = `data:text/javascript;base64,${Buffer.from(rateLimitJavascript).toString("base64")}`;
const { GroqRateLimitError } = await import(rateLimitModuleUrl);
const isolatedSource = clientSource.replace(
  'import { GroqRateLimitError } from "./groqRateLimitError";',
  `import { GroqRateLimitError } from "${rateLimitModuleUrl}";`,
);
assert.notEqual(isolatedSource, clientSource);

const clientJavascript = ts.transpileModule(isolatedSource, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const groqClient = await import(
  `data:text/javascript;base64,${Buffer.from(clientJavascript).toString("base64")}`
);
const { callGroqJson, GroqConfigurationError, extractRetryAfterSeconds } = groqClient;

test("Groq calls require a server-side API key", async () => {
  const originalKey = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  try {
    await assert.rejects(
      callGroqJson([{ role: "user", content: "Return JSON." }]),
      (error) => error instanceof GroqConfigurationError && /GROQ_API_KEY/.test(error.message),
    );
  } finally {
    if (originalKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = originalKey;
  }
});

test("JSON-mode Groq responses sanitize fences and preserve unescaped LaTeX commands", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "test-key";
  const requests = [];
  const responses = [
    `\`\`\`json\nModel response: ${String.raw`{"formula":"\frac{x}{y} \times 2 \geq 1"}`}\n\`\`\``,
    JSON.stringify({ formula: String.raw`\frac{x}{y}` }),
  ];

  globalThis.fetch = async (_url, init) => {
    requests.push(JSON.parse(init.body));
    return new Response(
      JSON.stringify({ choices: [{ message: { content: responses.shift() } }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  try {
    const messages = [{ role: "user", content: "Return JSON." }];
    const repaired = await callGroqJson(messages, { temperature: 0.2, maxTokens: 16384 });
    const escaped = await callGroqJson(messages);

    assert.deepEqual(repaired.data, { formula: String.raw`\frac{x}{y} \times 2 \geq 1` });
    assert.deepEqual(escaped.data, { formula: String.raw`\frac{x}{y}` });
    assert.equal(requests[0].response_format.type, "json_object");
    assert.equal(requests[0].temperature, 0.2);
    assert.equal(requests[0].max_tokens, 16384);
    assert.equal(requests[1].response_format.type, "json_object");
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = originalKey;
  }
});

test("HTTP 429 preserves provider retry timing and does not retry inside a long cooldown", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "test-key";
  let requestCount = 0;
  globalThis.fetch = async () => {
    requestCount++;
    return new Response(
      JSON.stringify({ error: { message: "Rate limit reached. Try again in 469 seconds." } }),
      { status: 429, headers: { "Retry-After": "469" } },
    );
  };

  try {
    await assert.rejects(
      callGroqJson([{ role: "user", content: "Return JSON." }]),
      (error) =>
        error instanceof GroqRateLimitError &&
        error.retryAfterSeconds === 469 &&
        /HTTP 429/.test(error.message) &&
        typeof error.technicalCause === "object",
    );
    assert.equal(requestCount, 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = originalKey;
  }
});

test("HTTP 429 without retry metadata uses the bounded exponential retry policy", async () => {
  const originalFetch = globalThis.fetch;
  const originalSetTimeout = globalThis.setTimeout;
  const originalKey = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "test-key";
  let requestCount = 0;
  globalThis.fetch = async () => {
    requestCount++;
    return new Response(JSON.stringify({ error: { message: "Rate limit reached." } }), {
      status: 429,
    });
  };
  globalThis.setTimeout = (callback, _delay, ...args) => originalSetTimeout(callback, 0, ...args);

  try {
    await assert.rejects(
      callGroqJson([{ role: "user", content: "Return JSON." }]),
      (error) =>
        error instanceof GroqRateLimitError &&
        error.retryAfterSeconds === 8 &&
        /HTTP 429/.test(error.message),
    );
    assert.equal(requestCount, 4);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.setTimeout = originalSetTimeout;
    if (originalKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = originalKey;
  }
});

test("retry timing is extracted from provider metadata and reset headers in seconds", () => {
  assert.equal(
    extractRetryAfterSeconds(
      new Headers(),
      JSON.stringify({ error: { metadata: { retry_after: 469 } } }),
    ),
    469,
  );
  assert.equal(
    extractRetryAfterSeconds(
      new Headers(),
      JSON.stringify({ error: { message: "Please try again in 469 seconds." } }),
    ),
    469,
  );
  assert.equal(
    extractRetryAfterSeconds(new Headers({ "x-ratelimit-reset-requests": "7m49s" }), "not JSON"),
    469,
  );
  assert.equal(
    extractRetryAfterSeconds(new Headers({ "retry-after": "not-a-duration" }), "no timing"),
    undefined,
  );
});

test("normal provider errors and successful JSON responses keep their own outcomes", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "test-key";

  try {
    globalThis.fetch = async () => new Response("provider unavailable", { status: 503 });
    await assert.rejects(
      callGroqJson([{ role: "user", content: "Return JSON." }]),
      (error) =>
        error instanceof Error &&
        !(error instanceof GroqRateLimitError) &&
        /temporarily unavailable/.test(error.message),
    );

    globalThis.fetch = async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: '{"lesson":"ready"}' } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    const result = await callGroqJson([{ role: "user", content: "Return JSON." }]);
    assert.deepEqual(result.data, { lesson: "ready" });
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = originalKey;
  }
});
