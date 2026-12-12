import { useEffect, useMemo, useReducer, useState } from "react";
import { buildFactorialRecursionTrace, reduceRecursionPlayback } from "@/lib/recursionTrace";

type RecursionVisualizerProps = {
  initialInput: number;
};

const initialPlayback = { stepIndex: 0, isPlaying: false };

export function RecursionVisualizer({ initialInput }: RecursionVisualizerProps) {
  const [input, setInput] = useState(initialInput);
  const steps = useMemo(() => buildFactorialRecursionTrace(input), [input]);
  const [playback, dispatch] = useReducer(
    (state: typeof initialPlayback, action: Parameters<typeof reduceRecursionPlayback>[1]) =>
      reduceRecursionPlayback(state, action, steps.length),
    initialPlayback,
  );
  const step = steps[Math.min(playback.stepIndex, steps.length - 1)];

  useEffect(() => {
    setInput(initialInput);
    dispatch({ type: "reset" });
  }, [initialInput]);

  useEffect(() => {
    if (!playback.isPlaying) return;
    const timer = window.setInterval(() => dispatch({ type: "tick" }), 1100);
    return () => window.clearInterval(timer);
  }, [playback.isPlaying]);

  const setFactorialInput = (value: string) => {
    setInput(Number(value));
    dispatch({ type: "reset" });
  };

  return (
    <section
      data-recursion-visualizer
      aria-label="Interactive factorial recursion visualization"
      className="flex h-full w-full flex-col gap-4 overflow-auto rounded-2xl border border-border bg-card p-4 text-card-foreground"
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">How factorial recursion runs</h2>
          <p className="text-sm text-muted-foreground">
            Follow each call down the stack, then watch the results return.
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm font-medium">
          Start with n
          <select
            aria-label="Factorial input"
            className="rounded-md border border-input bg-background px-2 py-1"
            value={input}
            onChange={(event) => setFactorialInput(event.target.value)}
          >
            {Array.from({ length: 8 }, (_, index) => index + 1).map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted px-3 py-2">
        <p className="font-medium" aria-live="polite">
          Step {playback.stepIndex + 1} of {steps.length}: {step.title}
        </p>
        {step.calculation && (
          <p className="font-mono text-sm" aria-label="Current calculation">
            {step.calculation}
          </p>
        )}
      </div>

      <div className="grid min-h-0 flex-1 gap-4 md:grid-cols-2">
        <section aria-label="Call stack" className="min-w-0">
          <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            Call stack{" "}
            <span className="normal-case tracking-normal">(top is the next call to run)</span>
          </h3>
          <ol className="flex min-h-24 flex-col gap-2">
            {step.frames.length === 0 ? (
              <li className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
                The call stack is empty; the result has returned to the caller.
              </li>
            ) : (
              [...step.frames].reverse().map((frame, index) => {
                const isTop = index === 0;
                const styles =
                  frame.status === "base"
                    ? "border-amber-500/60 bg-amber-500/10"
                    : frame.status === "active"
                      ? "border-primary/60 bg-primary/10"
                      : "border-border bg-muted/50";
                const status =
                  frame.status === "base"
                    ? "Base case"
                    : frame.status === "active"
                      ? "Active"
                      : "Waiting";

                return (
                  <li
                    key={frame.input}
                    className={`rounded-lg border p-3 ${styles}`}
                    aria-label={`factorial(${frame.input}), ${status.toLowerCase()}${isTop ? ", top of stack" : ""}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold">factorial({frame.input})</span>
                      <span className="rounded-full bg-background/80 px-2 py-0.5 text-xs font-medium">
                        {isTop ? `Top · ${status}` : status}
                      </span>
                    </div>
                    {frame.status === "waiting" && frame.waitingFor !== undefined && (
                      <p className="mt-1 text-sm text-muted-foreground">
                        Waiting for factorial({frame.waitingFor})
                      </p>
                    )}
                    {frame.status === "base" && (
                      <p className="mt-1 text-sm">n ≤ 1, so this call returns 1.</p>
                    )}
                  </li>
                );
              })
            )}
          </ol>
        </section>

        <section aria-label="Returned calls" className="min-w-0">
          <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            Returned calls
          </h3>
          <ol className="flex min-h-24 flex-col gap-2">
            {step.completed.length === 0 ? (
              <li className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
                No calls have returned yet.
              </li>
            ) : (
              step.completed.map((frame) => (
                <li
                  key={frame.input}
                  className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/50 bg-emerald-500/10 p-3"
                >
                  <span className="font-mono">factorial({frame.input})</span>
                  <span className="text-sm">
                    {frame.kind === "base" ? "Base case" : "Returned"}:{" "}
                    <strong className="font-mono">{frame.result}</strong>
                  </span>
                </li>
              ))
            )}
          </ol>
        </section>
      </div>

      <div
        role="status"
        aria-live="polite"
        className="rounded-lg border border-border bg-background p-3 text-sm leading-relaxed"
      >
        {step.explanation}
        {step.returnTo !== undefined && step.returnValue !== undefined && (
          <span className="ml-1 font-medium">
            The value {step.returnValue} is now available to factorial({step.returnTo}).
          </span>
        )}
        {step.kind === "return" &&
          step.returnTo === undefined &&
          step.returnValue !== undefined && (
            <span className="ml-1 font-medium">Final result: {step.returnValue}.</span>
          )}
      </div>

      <nav aria-label="Recursion playback controls" className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="rounded-md border border-input px-3 py-1.5 text-sm disabled:cursor-not-allowed disabled:opacity-50"
          onClick={() => dispatch({ type: "previous" })}
          disabled={playback.stepIndex === 0}
          aria-label="Previous recursion step"
        >
          Previous
        </button>
        <button
          type="button"
          className="rounded-md border border-input px-3 py-1.5 text-sm disabled:cursor-not-allowed disabled:opacity-50"
          onClick={() => dispatch({ type: "next" })}
          disabled={playback.stepIndex >= steps.length - 1}
          aria-label="Next recursion step"
        >
          Next
        </button>
        <button
          type="button"
          className="rounded-md border border-input px-3 py-1.5 text-sm"
          onClick={() => dispatch({ type: playback.isPlaying ? "pause" : "play" })}
          aria-label={playback.isPlaying ? "Pause recursion" : "Play recursion"}
        >
          {playback.isPlaying ? "Pause" : "Play"}
        </button>
        <button
          type="button"
          className="rounded-md border border-input px-3 py-1.5 text-sm"
          onClick={() => dispatch({ type: "reset" })}
          aria-label="Reset recursion"
        >
          Reset
        </button>
        {step.returnValue !== undefined && (
          <p className="ml-auto font-medium">
            {step.kind === "base" ? "Base-case result" : "Returned result"}:{" "}
            <span className="font-mono">{step.returnValue}</span>
          </p>
        )}
      </nav>
    </section>
  );
}
