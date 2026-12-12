import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../src/lib/recursionTrace.ts", import.meta.url), "utf8");
const javascript = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const { buildFactorialRecursionTrace, reduceRecursionPlayback } = await import(
  `data:text/javascript;base64,${Buffer.from(javascript).toString("base64")}`
);

test("factorial trace shows calls, base case, and each return calculation", () => {
  const steps = buildFactorialRecursionTrace(4);

  assert.deepEqual(
    steps.map((step) => step.kind),
    ["call", "call", "call", "base", "return", "return", "return"],
  );
  assert.deepEqual(
    steps[0].frames.map((frame) => frame.input),
    [4],
  );
  assert.deepEqual(
    steps[2].frames.map((frame) => frame.status),
    ["waiting", "waiting", "active"],
  );
  assert.deepEqual(
    steps[3].frames.map((frame) => frame.input),
    [4, 3, 2, 1],
  );
  assert.equal(steps[3].frames.at(-1).status, "base");
  assert.equal(steps[3].returnValue, 1);
  assert.equal(steps[4].calculation, "2 × 1 = 2");
  assert.deepEqual(
    steps[4].frames.map((frame) => [frame.input, frame.status]),
    [
      [4, "waiting"],
      [3, "active"],
    ],
  );
  assert.equal(steps[5].calculation, "3 × 2 = 6");
  assert.equal(steps[6].calculation, "4 × 6 = 24");
  assert.deepEqual(steps[6].frames, []);
  assert.equal(steps[6].returnValue, 24);
  assert.match(steps[6].explanation, /returns 24 to its caller/);
});

test("trace is parameterized and handles the smallest and largest supported inputs", () => {
  const one = buildFactorialRecursionTrace(1);
  assert.equal(one.length, 2);
  assert.equal(one.at(-1).returnValue, 1);
  assert.deepEqual(one.at(-1).frames, []);

  const five = buildFactorialRecursionTrace(5);
  assert.equal(five.at(-1).returnValue, 120);
  assert.equal(buildFactorialRecursionTrace(8).at(-1).returnValue, 40320);

  for (const invalidInput of [0, 9, 2.5, Number.NaN]) {
    assert.throws(() => buildFactorialRecursionTrace(invalidInput), RangeError);
  }
});

test("playback actions support previous, next, play, pause, and reset", () => {
  const stepCount = 5;
  const reduce = (state, type) => reduceRecursionPlayback(state, { type }, stepCount);
  let state = { stepIndex: 0, isPlaying: false };

  state = reduce(state, "previous");
  assert.deepEqual(state, { stepIndex: 0, isPlaying: false });
  state = reduce(state, "next");
  assert.deepEqual(state, { stepIndex: 1, isPlaying: false });
  state = reduce(state, "play");
  assert.deepEqual(state, { stepIndex: 1, isPlaying: true });
  state = reduce(state, "tick");
  assert.deepEqual(state, { stepIndex: 2, isPlaying: true });
  state = reduce(state, "pause");
  assert.deepEqual(state, { stepIndex: 2, isPlaying: false });
  state = reduce(state, "tick");
  assert.deepEqual(state, { stepIndex: 2, isPlaying: false });
  state = reduce(state, "previous");
  assert.deepEqual(state, { stepIndex: 1, isPlaying: false });
  state = reduce(state, "reset");
  assert.deepEqual(state, { stepIndex: 0, isPlaying: false });

  state = { stepIndex: stepCount - 1, isPlaying: false };
  assert.deepEqual(reduce(state, "play"), { stepIndex: stepCount - 1, isPlaying: false });
  assert.deepEqual(reduce(state, "next"), { stepIndex: stepCount - 1, isPlaying: false });

  state = reduce({ stepIndex: 0, isPlaying: false }, "play");
  while (state.isPlaying) state = reduce(state, "tick");
  assert.deepEqual(state, { stepIndex: stepCount - 1, isPlaying: false });
});
