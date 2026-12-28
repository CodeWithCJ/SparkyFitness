import {
  SLEEP_NIGHT_SAMPLE_METRICS,
  downsampleSeries,
  nightSeriesFromSamples,
  nightSeriesFromStored,
  sleepDeviceDetailsSchema,
  sleepOvernightSeriesSchema,
  type SleepNightResponse,
  type SleepNightSampleMetric,
} from '@workspace/shared';
import {
  getMetricSamplesAroundNight,
  getSleepNightRow,
  saveSleepDeviceDetails,
} from '../models/sleepNightRepository.js';
import { log } from '../config/logging.js';

const SAMPLE_METRICS = Object.keys(
  SLEEP_NIGHT_SAMPLE_METRICS
) as SleepNightSampleMetric[];

const toMs = (value: Date | string): number =>
  value instanceof Date ? value.getTime() : Date.parse(value);

/**
 * Keeps a night's device details and overnight series, as a sync sent them.
 * Anything that does not match the contract is left out rather than stored,
 * and a night with neither clears both.
 */
export async function storeSleepDeviceDetails(
  userId: string,
  actingUserId: string,
  entryId: string,
  details: unknown,
  series: unknown
): Promise<void> {
  const parsedDetails = sleepDeviceDetailsSchema.safeParse(details ?? {});
  const parsedSeries = sleepOvernightSeriesSchema.safeParse(series ?? {});
  if (details !== null && details !== undefined && !parsedDetails.success) {
    log('warn', `Sleep ${entryId}: device details did not match; not stored.`);
  }
  if (series !== null && series !== undefined && !parsedSeries.success) {
    log(
      'warn',
      `Sleep ${entryId}: overnight series did not match; not stored.`
    );
  }
  const keptDetails =
    parsedDetails.success && Object.keys(parsedDetails.data).length > 0
      ? parsedDetails.data
      : null;
  const keptSeries =
    parsedSeries.success && Object.keys(parsedSeries.data).length > 0
      ? parsedSeries.data
      : null;
  await saveSleepDeviceDetails(
    userId,
    actingUserId,
    entryId,
    keptDetails,
    keptSeries
  );
}

/**
 * One night's device details and every overnight series between bedtime and
 * wake time, or null when the night is not this person's.
 */
export async function getSleepNight(
  userId: string,
  actingUserId: string,
  entryId: string
): Promise<SleepNightResponse | null> {
  const row = await getSleepNightRow(userId, actingUserId, entryId);
  if (!row) return null;
  const bedtimeMs = toMs(row.bedtime);
  const wakeMs = toMs(row.wake_time);

  const samples =
    Number.isFinite(bedtimeMs) && Number.isFinite(wakeMs) && wakeMs > bedtimeMs
      ? await getMetricSamplesAroundNight(
          userId,
          actingUserId,
          SAMPLE_METRICS,
          new Date(bedtimeMs),
          new Date(wakeMs)
        )
      : [];
  const fromSamples = (metric: SleepNightSampleMetric) =>
    downsampleSeries(
      nightSeriesFromSamples(samples, metric, row.source, bedtimeMs, wakeMs)
    );

  const details = sleepDeviceDetailsSchema.safeParse(row.device_details);
  const stored = sleepOvernightSeriesSchema.safeParse(
    row.overnight_series ?? {}
  );
  const series = stored.success ? stored.data : {};
  const fromNight = (key: keyof typeof series) =>
    downsampleSeries(nightSeriesFromStored(series[key], bedtimeMs, wakeMs));

  return {
    entry_id: row.id,
    source: row.source,
    bedtime: new Date(bedtimeMs).toISOString(),
    wake_time: new Date(wakeMs).toISOString(),
    details:
      row.device_details !== null &&
      row.device_details !== undefined &&
      details.success
        ? details.data
        : null,
    series: {
      heart_rate: fromSamples('heart_rate'),
      hrv: fromSamples('hrv'),
      stress: fromSamples('stress'),
      body_battery: fromSamples('body_battery'),
      respiration: fromNight('respiration'),
      spo2: fromNight('spo2'),
      movement: fromNight('movement'),
      restless: fromNight('restless'),
      breathing_disruption: fromNight('breathing_disruption'),
    },
  };
}

export default { storeSleepDeviceDetails, getSleepNight };
