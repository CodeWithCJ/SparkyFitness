import sleepRepository from '../models/sleepRepository.js';
import { log } from '../config/logging.js';
import {
  keepMostDetailedSleepEntries,
  sleepScoreOf,
  type SameNightSleepEntry,
} from '@workspace/shared';

/** The fields of a stored sleep record this report reads. */
type SleepAnalyticsRow = SameNightSleepEntry & {
  time_asleep_in_seconds: number | null;
  sleep_score?: number | string | null;
  sparky_sleep_score?: number | string | null;
  stage_events: { stage_type: string; duration_in_seconds: number }[] | null;
};

async function getSleepAnalytics(
  userId: string,
  startDate: string,
  endDate: string
) {
  log(
    'info',
    `Fetching sleep analytics for user ${userId} from ${startDate} to ${endDate}`
  );
  try {
    const rows: SleepAnalyticsRow[] =
      await sleepRepository.getSleepEntriesWithAllDetailsByUserIdAndDateRange(
        userId,
        startDate,
        endDate
      );
    // A night two sources recorded counts once, from the more detailed record.
    const sleepEntries = keepMostDetailedSleepEntries(rows);
    const dailyAnalytics = {};
    const scoreDuration = new Map<string, number>();
    for (const entry of sleepEntries) {
      const entryDate = entry.entry_date;
      // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
      if (!dailyAnalytics[entryDate]) {
        // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
        dailyAnalytics[entryDate] = {
          date: entryDate,
          totalSleepDuration: 0,
          timeAsleep: 0,
          sleepScore: 0,
          bedtimes: [],
          wakeTimes: [],
          stageDurations: {
            deep: 0,
            rem: 0,
            light: 0,
            awake: 0,
            // Asleep without a stage (#4126) and any stage this report does
            // not name.
            unspecified: 0,
          },
          awakePeriods: 0,
          totalAwakeDuration: 0,
          sleepEfficiency: 0,
        };
      }
      // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
      dailyAnalytics[entryDate].totalSleepDuration +=
        entry.duration_in_seconds || 0;
      // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
      dailyAnalytics[entryDate].timeAsleep += entry.time_asleep_in_seconds || 0;
      // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
      dailyAnalytics[entryDate].bedtimes.push(new Date(entry.bedtime));
      // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
      dailyAnalytics[entryDate].wakeTimes.push(new Date(entry.wake_time));
      if (entry.stage_events && entry.stage_events.length > 0) {
        let inAwakePeriod = false;
        for (const stage of entry.stage_events) {
          const duration = stage.duration_in_seconds || 0;
          // A stage this report names, even one whose total is still 0.
          if (['deep', 'rem', 'light', 'awake'].includes(stage.stage_type)) {
            // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
            dailyAnalytics[entryDate].stageDurations[stage.stage_type] +=
              duration;
          } else {
            // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
            dailyAnalytics[entryDate].stageDurations.unspecified += duration;
          }
          if (stage.stage_type === 'awake') {
            // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
            dailyAnalytics[entryDate].totalAwakeDuration += duration;
            if (!inAwakePeriod) {
              // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
              dailyAnalytics[entryDate].awakePeriods++;
              inAwakePeriod = true;
            }
          } else {
            inAwakePeriod = false;
          }
        }
      }
      // The day's score is its main sleep's (the longest record), so a nap
      // never replaces the night's: the device's own score when the source
      // reported one, else Sparky's (same rule as every other screen), with
      // Sparky's own beside it.
      const entryDuration = Number(entry.duration_in_seconds) || 0;
      if (entryDuration >= (scoreDuration.get(entryDate) ?? -1)) {
        scoreDuration.set(entryDate, entryDuration);
        // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
        dailyAnalytics[entryDate].sleepScore = sleepScoreOf(entry);
        // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
        dailyAnalytics[entryDate].sparkySleepScore =
          entry.sparky_sleep_score === null ||
          entry.sparky_sleep_score === undefined
            ? null
            : Number(entry.sparky_sleep_score);
      }
    }
    const analyticsResult = Object.values(dailyAnalytics).map((day) => {
      // Calculate sleep consistency (bedtime/wake time variability)
      // This is a simplified approach; more advanced methods might use standard deviation
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      const earliestBedtime = day.bedtimes.reduce(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (min: any, current: any) => (current < min ? current : min),
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        day.bedtimes[0]
      );
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      const latestWakeTime = day.wakeTimes.reduce(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (max: any, current: any) => (current > max ? current : max),
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        day.wakeTimes[0]
      );
      // Sleep efficiency
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      day.sleepEfficiency =
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        day.totalSleepDuration > 0
          ? // @ts-expect-error TS(2571): Object is of type 'unknown'.
            (day.timeAsleep / day.totalSleepDuration) * 100
          : 0;
      // Sleep stage percentages
      const totalStagesDuration =
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        day.stageDurations.deep +
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        day.stageDurations.rem +
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        day.stageDurations.light +
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        day.stageDurations.awake +
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        day.stageDurations.unspecified;
      const stagePercentages = {};
      if (totalStagesDuration > 0) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        for (const stageType in day.stageDurations) {
          // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
          stagePercentages[stageType] =
            // @ts-expect-error TS(2571): Object is of type 'unknown'.
            (day.stageDurations[stageType] / totalStagesDuration) * 100;
        }
      }
      // Sleep debt (example: assuming 8 hours optimal)
      const optimalSleepSeconds = 8 * 3600;
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      const sleepDebt = (optimalSleepSeconds - day.totalSleepDuration) / 3600; // in hours
      return {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        date: day.date,
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        totalSleepDuration: day.totalSleepDuration,
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        timeAsleep: day.timeAsleep,
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        sleepScore: day.sleepScore,
        // Sparky's own score for the night, beside the headline `sleepScore`.
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        sparkySleepScore: day.sparkySleepScore,
        earliestBedtime: earliestBedtime ? earliestBedtime.toISOString() : null,
        latestWakeTime: latestWakeTime ? latestWakeTime.toISOString() : null,
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        sleepEfficiency: day.sleepEfficiency,
        sleepDebt: sleepDebt,
        stagePercentages: stagePercentages,
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        awakePeriods: day.awakePeriods,
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        totalAwakeDuration: day.totalAwakeDuration,
      };
    });
    return analyticsResult;
  } catch (error) {
    log('error', `Error in getSleepAnalytics for user ${userId}:`, error);
    throw error;
  }
}
export { getSleepAnalytics };
export default {
  getSleepAnalytics,
};
