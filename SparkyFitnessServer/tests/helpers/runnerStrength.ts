import type { IntervalPlan, RunProgramResponse } from '@workspace/shared';

/** A continuous run of `minutes`, hard when it has a tempo effort. */
export const runPlan = (minutes: number, effort?: 'tempo'): IntervalPlan => ({
  style: 'fastEasy',
  steps: [
    {
      kind: 'work',
      seconds: minutes * 60,
      effort: effort ?? 'easy',
    },
  ],
});

/** A stored run program that repeats `plans` every week. */
export function getRunProgramFixture({
  plans,
  weeks,
  ...rest
}: Partial<RunProgramResponse> & {
  plans: IntervalPlan[];
  weeks: number;
}): RunProgramResponse {
  return {
    id: 'program',
    program_id: 'beginner5k',
    name: null,
    activity: null,
    enabled: true,
    next_index: 0,
    workouts: Array.from({ length: weeks }, (_, week) =>
      plans.map((plan, day) => ({ week, day, plan }))
    ).flat(),
    adjustment_log: [],
    effort_log: [],
    completion_log: [],
    run_days: [],
    start_date: null,
    end_date: null,
    last_done_date: null,
    updated_at: '2027-01-01T00:00:00Z',
    ...rest,
  };
}
