export type RecursionFrame = {
  input: number;
  status: "active" | "waiting" | "base";
  waitingFor?: number;
};

export type CompletedRecursionFrame = {
  input: number;
  result: number;
  kind: "base" | "return";
};

export type RecursionStep = {
  kind: "call" | "base" | "return";
  title: string;
  explanation: string;
  frames: RecursionFrame[];
  completed: CompletedRecursionFrame[];
  calculation?: string;
  returnValue?: number;
  returnTo?: number;
};

export type RecursionPlaybackState = {
  stepIndex: number;
  isPlaying: boolean;
};

export type RecursionPlaybackAction =
  | { type: "previous" }
  | { type: "next" }
  | { type: "play" }
  | { type: "pause" }
  | { type: "reset" }
  | { type: "tick" };

export function buildFactorialRecursionTrace(input: number): RecursionStep[] {
  if (!Number.isInteger(input) || input < 1 || input > 8) {
    throw new RangeError("Factorial visualization input must be an integer from 1 to 8.");
  }

  const steps: RecursionStep[] = [];
  const frames: RecursionFrame[] = [];
  const completed: CompletedRecursionFrame[] = [];

  for (let current = input; current >= 1; current--) {
    if (frames.length > 0) {
      const parent = frames[frames.length - 1];
      frames[frames.length - 1] = {
        input: parent.input,
        status: "waiting",
        waitingFor: current,
      };
    }

    const isBaseCase = current === 1;
    frames.push({ input: current, status: isBaseCase ? "base" : "active" });
    steps.push({
      kind: isBaseCase ? "base" : "call",
      title: isBaseCase ? "Base case: factorial(1)" : `Call factorial(${current})`,
      explanation: isBaseCase
        ? "Since 1 <= 1, the base case returns 1 without making another recursive call."
        : `Since ${current} > 1, this call waits for factorial(${current - 1}) before multiplying by ${current}.`,
      frames: frames.map((frame) => ({ ...frame })),
      completed: completed.map((frame) => ({ ...frame })),
      ...(isBaseCase ? { returnValue: 1 } : {}),
    });

    if (isBaseCase) {
      frames.pop();
      completed.push({ input: 1, result: 1, kind: "base" });
    }
  }

  if (input === 1) {
    steps.push({
      kind: "return",
      title: "Return factorial(1)",
      explanation: "The base-case value 1 leaves the final frame and is returned to its caller.",
      frames: [],
      completed: completed.map((frame) => ({ ...frame })),
      calculation: "1",
      returnValue: 1,
    });
    return steps;
  }

  let childResult = 1;
  for (let current = 2; current <= input; current++) {
    const returningFrame = frames.pop();
    if (!returningFrame || returningFrame.input !== current) {
      throw new Error("Factorial trace stack became inconsistent.");
    }

    const result = current * childResult;
    completed.push({ input: current, result, kind: "return" });
    const parent = frames[frames.length - 1];
    if (parent) frames[frames.length - 1] = { input: parent.input, status: "active" };

    const returnTo = parent?.input;
    steps.push({
      kind: "return",
      title: `Return from factorial(${current})`,
      explanation:
        returnTo === undefined
          ? `factorial(${current}) resumes with ${childResult}: ${current} × ${childResult} = ${result}, then returns ${result} to its caller.`
          : `factorial(${current}) resumes with ${childResult}: ${current} × ${childResult} = ${result}, then returns ${result} to factorial(${returnTo}).`,
      frames: frames.map((frame) => ({ ...frame })),
      completed: completed.map((frame) => ({ ...frame })),
      calculation: `${current} × ${childResult} = ${result}`,
      returnValue: result,
      ...(returnTo !== undefined ? { returnTo } : {}),
    });
    childResult = result;
  }

  return steps;
}

export function reduceRecursionPlayback(
  state: RecursionPlaybackState,
  action: RecursionPlaybackAction,
  stepCount: number,
): RecursionPlaybackState {
  const lastStep = Math.max(0, stepCount - 1);

  switch (action.type) {
    case "previous":
      return { stepIndex: Math.max(0, state.stepIndex - 1), isPlaying: false };
    case "next":
      return { stepIndex: Math.min(lastStep, state.stepIndex + 1), isPlaying: false };
    case "play":
      return { ...state, isPlaying: state.stepIndex < lastStep };
    case "pause":
      return { ...state, isPlaying: false };
    case "reset":
      return { stepIndex: 0, isPlaying: false };
    case "tick": {
      if (!state.isPlaying || stepCount <= 0) return state;
      const stepIndex = Math.min(lastStep, state.stepIndex + 1);
      return { stepIndex, isPlaying: stepIndex < lastStep };
    }
  }
}
