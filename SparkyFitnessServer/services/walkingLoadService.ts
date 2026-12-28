import {
  addDays,
  dayWalkingLoad,
  instantToDay,
  LIGHT_WALK_STEPS_PER_MINUTE,
  workoutClockWindow,
  type DayLoad,
  type TimeWindow,
} from '@workspace/shared';
import { log } from '../config/logging.js';
import { getWalkingStepsByDay } from '../models/genericHealthRepository.js';
import { cachedWalkingLoads } from './walkingLoadCache.js';
import reportRepository, {
  type WorkoutClockRow,
} from '../models/reportRepository.js';

/**
 * Walking outside workouts as training load: the same per-day walking load
 * Strain credits (`dayWalkingLoad`, brisk and light walking from the `steps`
 * samples), for the training load and the fitness / fatigue curve.
 *
 * Never counted twice with a workout: the minutes of each interval inside a
 * logged workout's clock window are dropped by `dayWalkingLoad`, as for Strain.
 * Samples a device tagged to a workout (`ex`) are also left out by the SQL
 * reader (`getWalkingStepsByDay`), so a workout logged without a clock time is
 * not counted as walking either; Strain does not read that tag.
 */

/** Each local day's workout windows: those logged that day and the day before (a workout that crosses midnight). */
function windowsByDay(
  clocks: readonly WorkoutClockRow[],
  timezone: string
): Map<string, TimeWindow[]> {
  const byDay = new Map<string, TimeWindow[]>();
  for (const clock of clocks) {
    const window = workoutClockWindow(clock, timezone);
    if (!window) continue;
    // Every profile-local day the window touches, plus the recorded day and
    // the next (the recording zone can differ from the profile zone).
    const days = new Set<string>([
      clock.entry_date,
      addDays(clock.entry_date, 1),
    ]);
    let cursor = instantToDay(window.startMs, timezone);
    const lastDay = instantToDay(
      Math.max(window.startMs, window.endMs - 1),
      timezone
    );
    for (let i = 0; i < 4 && cursor <= lastDay; i++) {
      days.add(cursor);
      cursor = addDays(cursor, 1);
    }
    for (const day of days) {
      const list = byDay.get(day);
      if (list) list.push(window);
      else byDay.set(day, [window]);
    }
  }
  return byDay;
}

/**
 * The walking load of each day from `startDate` to `endDate` (local days),
 * only days with some. Days whose steps and workouts have not changed come from
 * `walkingLoadCache`; the rest are one SQL read of the steps, reduced to the
 * walking intervals of each day's main provider. A failure is logged and reads
 * as no walking, so the reports still show the workouts.
 */
async function getDailyWalkingLoads(
  userId: string,
  startDate: string,
  endDate: string,
  timezone: string
): Promise<DayLoad[]> {
  try {
    const clocks = await reportRepository.getWorkoutClocks(
      userId,
      addDays(startDate, -1),
      addDays(endDate, 1)
    );
    const windows = windowsByDay(clocks, timezone);
    const loads = await cachedWalkingLoads({
      userId,
      kind: 'training',
      start: startDate,
      end: endDate,
      reachDays: 0,
      windowsByDay: windows,
      compute: async (start, end) => {
        const days = await getWalkingStepsByDay(
          userId,
          start,
          end,
          LIGHT_WALK_STEPS_PER_MINUTE
        );
        return new Map(
          days.map((day) => [
            day.day,
            day.samples.length > 0
              ? dayWalkingLoad(day.samples, windows.get(day.day) ?? [])
              : 0,
          ])
        );
      },
    });
    return [...loads].map(([day, load]) => ({ day, load }));
  } catch (error) {
    log('warn', `Could not read walking load for ${userId}:`, error);
    return [];
  }
}

export { getDailyWalkingLoads };
export default { getDailyWalkingLoads };
