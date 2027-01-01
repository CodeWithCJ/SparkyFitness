export const runProgramKeys = {
  all: ['runProgram'] as const,
  /** The person's active (or paused) program and their place in it. */
  current: () => [...runProgramKeys.all, 'current'] as const,
  /** Where a runner's strength program added today would go. */
  strengthSchedule: () => [...runProgramKeys.all, 'strengthSchedule'] as const,
  /** Time off from training, which holds the program. */
  timeOff: () => [...runProgramKeys.all, 'timeOff'] as const,
  /** The person's own saved programs. */
  custom: () => [...runProgramKeys.all, 'custom'] as const,
  /** The blocks that lead up to their race. */
  season: () => [...runProgramKeys.all, 'season'] as const,
};
