import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const clientSource = await readFile(new URL("../src/lib/groqClient.ts", import.meta.url), "utf8");
const isolatedSource = clientSource.replace(
  'import { GroqRateLimitError } from "./groqRateLimitError";',
  "class GroqRateLimitError extends Error {}",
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
const { callGroqJson, GroqConfigurationError } = groqClient;

test("Groq calls require a server-side API key", async () => {
  const originalKey = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  try {
    await assert.rejects(
      callGroqJson([{ role: "user", content: "Return JSON." }]),
      (error) =>
        error instanceof GroqConfigurationError &&
        /GROQ_API_KEY/.test(error.message),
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
