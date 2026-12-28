import { z } from 'zod';

/**
 * One part of a device's sleep score: Garmin's `sleepScores` entries. A part
 * carries a number (the overall score, stage percentages), a rating
 * (`EXCELLENT`, `GOOD`, `FAIR`, `POOR`), its optimal range, or some of them.
 */
export const deviceSleepScorePartSchema = z.object({
  value: z.number().optional(),
  qualifier: z.string().max(80).optional(),
  optimal_start: z.number().optional(),
  optimal_end: z.number().optional(),
});
export type DeviceSleepScorePart = z.infer<typeof deviceSleepScorePartSchema>;

/** The parts of a sleep score, in the order they are shown. */
export const DEVICE_SLEEP_SCORE_PARTS = [
  'overall',
  'totalDuration',
  'stress',
  'awakeCount',
  'restlessness',
  'deepPercentage',
  'lightPercentage',
  'remPercentage',
] as const;
export type DeviceSleepScorePartKey = (typeof DEVICE_SLEEP_SCORE_PARTS)[number];

/**
 * A device's own sleep details (`sleep_entries.device_details`). Garmin's
 * codes are stored as sent (`POSITIVE_LONG_AND_DEEP`, `INCREASED`); the apps
 * word them. Every field is optional: a device sends what it has.
 */
export const sleepDeviceDetailsSchema = z.object({
  score_breakdown: z
    .partialRecord(z.enum(DEVICE_SLEEP_SCORE_PARTS), deviceSleepScorePartSchema)
    .optional(),
  score_feedback: z.string().max(80).optional(),
  score_insight: z.string().max(80).optional(),
  score_personalized_insight: z.string().max(80).optional(),
  /**
   * Garmin's sleep need, in minutes (`baseline`, `actual`), with what moved it
   * (`feedback`, `trainingFeedback`, `sleepHistoryAdjustment`,
   * `hrvAdjustment`, `napAdjustment`).
   */
  sleep_need: z
    .record(z.string(), z.union([z.number(), z.string()]))
    .optional(),
  nap_seconds: z.number().nonnegative().optional(),
  breathing_disruption_severity: z.string().max(80).optional(),
  /** Degrees Celsius from the person's own baseline. */
  skin_temp_deviation_c: z.number().optional(),
});
export type SleepDeviceDetails = z.infer<typeof sleepDeviceDetailsSchema>;

/** One overnight reading: an ISO instant, its value, and an end for a span. */
export const sleepSeriesPointSchema = z.object({
  t: z.iso.datetime({ offset: true }),
  v: z.number().optional(),
  end: z.iso.datetime({ offset: true }).optional(),
});
export type SleepSeriesPoint = z.infer<typeof sleepSeriesPointSchema>;

const seriesList = z.array(sleepSeriesPointSchema).max(5000);

/**
 * Overnight series a device reported that no health metric sample carries
 * (`sleep_entries.overnight_series`).
 */
export const sleepOvernightSeriesSchema = z.object({
  /** Garmin's movement level per minute (0 still, higher more movement). */
  movement: seriesList.optional(),
  /** Moments the device counted as restless. */
  restless: seriesList.optional(),
  /** Breaths a minute. */
  respiration: seriesList.optional(),
  /** Blood oxygen, percent. */
  spo2: seriesList.optional(),
  /** Spans with disrupted breathing, with the device's value for each. */
  breathing_disruption: seriesList.optional(),
});
export type SleepOvernightSeries = z.infer<typeof sleepOvernightSeriesSchema>;

/** Every overnight series the night screen draws. */
export const SLEEP_NIGHT_SERIES = [
  'heart_rate',
  'hrv',
  'stress',
  'body_battery',
  'respiration',
  'spo2',
  'movement',
] as const;
export type SleepNightSeriesKey = (typeof SLEEP_NIGHT_SERIES)[number];

/**
 * `GET /api/sleep/:id/night`: one night's device details and every overnight
 * series between bedtime and wake time. Heart rate, HRV, stress and Body
 * Battery come from health metric samples in that window (the night's own
 * source first, any other source when it has none); the rest from the night.
 */
export const sleepNightResponseSchema = z.object({
  entry_id: z.string(),
  source: z.string(),
  bedtime: z.string(),
  wake_time: z.string(),
  details: sleepDeviceDetailsSchema.nullable(),
  series: z.object({
    heart_rate: seriesList,
    hrv: seriesList,
    stress: seriesList,
    body_battery: seriesList,
    respiration: seriesList,
    spo2: seriesList,
    movement: seriesList,
    restless: seriesList,
    breathing_disruption: seriesList,
  }),
});
export type SleepNightResponse = z.infer<typeof sleepNightResponseSchema>;
