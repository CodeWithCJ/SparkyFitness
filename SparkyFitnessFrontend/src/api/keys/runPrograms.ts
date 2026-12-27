export const runProgramKeys = {
  all: ['runProgram'] as const,
  /** The person's active (or paused) program and their place in it. */
  current: () => [...runProgramKeys.all, 'current'] as const,
  /** Time off from training, which holds the program. */
  timeOff: () => [...runProgramKeys.all, 'timeOff'] as const,
  /** The person's own saved programs. */
  custom: () => [...runProgramKeys.all, 'custom'] as const,
};
