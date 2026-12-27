import {
  BLOOD_GLUCOSE_MG_DL_PER_MMOL_L,
  instantToDay,
} from '@workspace/shared';
import { log } from '../../config/logging.js';
import {
  upsertSamplesByDay,
  type FlatHealthSample,
} from '../../services/healthMetricSampleWriter.js';
import type { DexcomEgvRecord } from './dexcomService.js';

/** Source and device name the Dexcom readings are stored under. */
export const DEXCOM_SAMPLE_SOURCE = 'Dexcom';
export const DEXCOM_DEVICE_NAME = 'Dexcom';

/** Same ceiling as the stored glucose sample schema. */
const MAX_MMOL_L = 100;

const ZONE_SUFFIX = /(?:[zZ]|[+-]\d{2}:?\d{2})$/;

/**
 * `systemTime` is UTC. Receiver records carry no zone suffix, which
 * `new Date()` would read as local time, so `Z` is added when none is present;
 * records from the phone apps already carry an offset and are read as given.
 */
export function parseSystemTime(value: unknown): number | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const text = value.trim();
  const ms = new Date(ZONE_SUFFIX.test(text) ? text : `${text}Z`).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/** A reading in mmol/L, or null when it is missing, unknown or implausible. */
export function toMmolL(value: unknown, unit: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  let mmol: number;
  if (unit === 'mg/dL') mmol = value / BLOOD_GLUCOSE_MG_DL_PER_MMOL_L;
  else if (unit === 'mmol/L') mmol = value;
  else return null;
  if (!Number.isFinite(mmol) || mmol <= 0 || mmol > MAX_MMOL_L) return null;
  // Four decimals, as the other glucose writers store it: at two, a reading
  // on a range boundary (70 or 180 mg/dL) could convert back to the wrong side.
  return Math.round(mmol * 10000) / 10000;
}

export interface DexcomGlucoseSample {
  t: string;
  mmol_l: number;
}

/**
 * Turns egvs records into glucose samples, one per instant (the later record
 * wins), oldest first. Records without a value (a low or high alert, sensor
 * warm-up), with an unknown unit or an unreadable time are skipped.
 */
export function egvsToSamples(
  records: readonly DexcomEgvRecord[]
): DexcomGlucoseSample[] {
  const byInstant = new Map<number, number>();
  for (const record of records) {
    if (!record || typeof record !== 'object') continue;
    const ms = parseSystemTime(record.systemTime);
    if (ms === null) continue;
    const mmol = toMmolL(record.value, record.unit);
    if (mmol === null) continue;
    byInstant.set(ms, mmol);
  }
  return [...byInstant.entries()]
    .sort(([a], [b]) => a - b)
    .map(([ms, mmol_l]) => ({ t: new Date(ms).toISOString(), mmol_l }));
}

export interface DexcomProcessResult {
  /** Readings stored. */
  samples: number;
  /** Records left out (no value, unknown unit, bad time, repeat). */
  skipped: number;
  /** Day rows written. */
  days: number;
}

/**
 * Stores one pull's readings as `blood_glucose` samples under `Dexcom`,
 * merged inside the pulled span: readings Dexcom returned replace the stored
 * ones of that span, and stored readings outside it stay. A pull with no
 * usable reading writes nothing, so an empty answer never clears stored data.
 *
 * `window` is the span that was asked for, inclusive at both ends.
 */
export async function processDexcomEgvs(
  userId: string,
  createdByUserId: string,
  records: readonly DexcomEgvRecord[],
  window: { startMs: number; endMs: number },
  timezone: string
): Promise<DexcomProcessResult> {
  const samples = egvsToSamples(records).filter((sample) => {
    const ms = Date.parse(sample.t);
    return ms >= window.startMs && ms <= window.endMs;
  });
  const skipped = records.length - samples.length;
  if (samples.length === 0) {
    log(
      'info',
      `[dexcomDataProcessor] No usable Dexcom readings to store for user ${userId}.`
    );
    return { samples: 0, skipped, days: 0 };
  }
  const flat: FlatHealthSample[] = samples.map((sample) => {
    const timestamp = new Date(sample.t);
    return {
      entry_date: instantToDay(timestamp, timezone),
      timestamp,
      device_name: DEXCOM_DEVICE_NAME,
      mmol_l: sample.mmol_l,
    };
  });
  const days = await upsertSamplesByDay(
    userId,
    createdByUserId,
    'blood_glucose',
    DEXCOM_SAMPLE_SOURCE,
    flat,
    { mode: 'merge', window }
  );
  log(
    'info',
    `[dexcomDataProcessor] Stored ${samples.length} Dexcom readings over ${days} day(s) for user ${userId}.`
  );
  return { samples: samples.length, skipped, days };
}

export default { processDexcomEgvs, egvsToSamples };
