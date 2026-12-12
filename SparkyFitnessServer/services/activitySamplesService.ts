// Read-only view of one activity's per-sample heart rate and speed, bucketed
// over elapsed time, for the chat and MCP tools.
//
// Sources, in the order the web workout charts use them: the stored
// trackpoints, then the synced activity file (Garmin, FIT import). Trackpoints
// without a GPS fix are not stored, so indoor activities rely on the second.
import type { GpsTrackPoint } from '@workspace/shared';
import { getActivityDetailsForOwnedEntry } from '../models/activityDetailsRepository.js';
import { getExerciseEntryById } from '../models/exerciseEntry.js';
import {
  getExerciseEntryHeadersByDate,
  getGpsPointsForExerciseEntry,
  type ExerciseEntryHeader,
} from '../models/workoutTelemetryRepository.js';
import {
  asRecord,
  extractGarminGpsPoints,
} from './garmin/garminTelemetryExtractors.js';

export interface ActivitySample {
  timestampMs: number;
  heartRate: number | null;
  speedMps: number | null;
}

export interface SampleBucket {
  /** Whole minutes from the first sample to the start of this bucket. */
  start_minute: number;
  sample_count: number;
  avg_hr: number | null;
  max_hr: number | null;
  avg_speed_mps: number | null;
}

export interface SampleStats {
  sample_count: number;
  avg_hr: number | null;
  max_hr: number | null;
  avg_speed_mps: number | null;
  max_speed_mps: number | null;
}

export type SampleSource = 'stored_trackpoints' | 'activity_file';

export interface ActivitySamples {
  entry: ExerciseEntryHeader;
  sample_source: SampleSource | null;
  /** Sorted by time; empty when the entry has no heart rate or speed samples. */
  samples: ActivitySample[];
}

export type ActivitySamplesLookup =
  | { kind: 'found'; activity: ActivitySamples }
  | { kind: 'not_found' }
  | { kind: 'ambiguous'; candidates: ExerciseEntryHeader[] };

export interface ActivitySamplesQuery {
  exercise_entry_id?: string;
  date?: string;
  exercise_name?: string;
}

// A heart rate of 0 means no reading; a speed of 0 means standing still.
function toHeartRate(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : null;
}

function toSpeed(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

// Keeps the samples that carry a time and at least one of the two readings.
function usable(samples: ActivitySample[]): ActivitySample[] {
  return samples
    .filter(
      (s) =>
        Number.isFinite(s.timestampMs) &&
        (s.heartRate !== null || s.speedMps !== null)
    )
    .sort((a, b) => a.timestampMs - b.timestampMs);
}

export function samplesFromTrackPoints(
  points: readonly GpsTrackPoint[]
): ActivitySample[] {
  return usable(
    points.map((p) => ({
      timestampMs: Date.parse(p.t),
      heartRate: toHeartRate(p.hr),
      speedMps: toSpeed(p.speed),
    }))
  );
}

const average = (values: number[]): number | null =>
  values.length > 0
    ? values.reduce((sum, v) => sum + v, 0) / values.length
    : null;

// A loop rather than Math.max(...values): an activity can have more samples
// than a call can take arguments.
const maximum = (values: number[]): number | null =>
  values.reduce<number | null>(
    (max, v) => (max === null || v > max ? v : max),
    null
  );

const present = (values: (number | null)[]): number[] =>
  values.filter((v): v is number => v !== null);

export function summarizeSamples(
  samples: readonly ActivitySample[]
): SampleStats {
  const heartRates = present(samples.map((s) => s.heartRate));
  const speeds = present(samples.map((s) => s.speedMps));
  return {
    sample_count: samples.length,
    avg_hr: average(heartRates),
    max_hr: maximum(heartRates),
    avg_speed_mps: average(speeds),
    max_speed_mps: maximum(speeds),
  };
}

/**
 * Groups time-sorted samples into rows of `intervalMinutes`, counted from the
 * first sample. A missing reading is left out of that row's average rather than
 * counted as 0, and a row with no samples (a pause) is left out.
 */
export function bucketSamples(
  samples: readonly ActivitySample[],
  intervalMinutes: number
): SampleBucket[] {
  const startMs = samples[0]?.timestampMs ?? 0;
  const widthMs = intervalMinutes * 60_000;
  const groups = new Map<number, ActivitySample[]>();
  for (const sample of samples) {
    const index = Math.floor((sample.timestampMs - startMs) / widthMs);
    const group = groups.get(index);
    if (group) group.push(sample);
    else groups.set(index, [sample]);
  }
  return [...groups.entries()].map(([index, group]) => {
    const stats = summarizeSamples(group);
    return {
      start_minute: index * intervalMinutes,
      sample_count: stats.sample_count,
      avg_hr: stats.avg_hr,
      max_hr: stats.max_hr,
      avg_speed_mps: stats.avg_speed_mps,
    };
  });
}

async function loadSamples(
  userId: string,
  entryId: string
): Promise<Pick<ActivitySamples, 'sample_source' | 'samples'>> {
  const track = await getGpsPointsForExerciseEntry(entryId, userId);
  const stored = samplesFromTrackPoints(track?.points ?? []);
  if (stored.length > 0) {
    return { sample_source: 'stored_trackpoints', samples: stored };
  }
  // By entry owner, not by who wrote the file: a diary delegate may have
  // imported it.
  const details = await getActivityDetailsForOwnedEntry(userId, entryId);
  for (const detail of details) {
    if (detail.detail_type !== 'full_activity_data') continue;
    const payload = asRecord(detail.detail_data);
    if (!payload) continue;
    // Other providers' payloads have neither field the extractor reads, so
    // they yield nothing.
    const fromFile = usable(
      extractGarminGpsPoints(payload).map((p) => ({
        timestampMs: p.timestampMs,
        heartRate: toHeartRate(p.heart_rate_bpm),
        speedMps: toSpeed(p.speed_mps),
      }))
    );
    if (fromFile.length > 0) {
      return { sample_source: 'activity_file', samples: fromFile };
    }
  }
  return { sample_source: null, samples: [] };
}

async function getSamplesByEntryId(
  userId: string,
  entryId: string
): Promise<ActivitySamplesLookup> {
  const entry = (await getExerciseEntryById(entryId, userId)) as
    (ExerciseEntryHeader & { user_id: string }) | undefined;
  if (!entry || entry.user_id !== userId) return { kind: 'not_found' };
  return {
    kind: 'found',
    activity: { entry, ...(await loadSamples(userId, entryId)) },
  };
}

/**
 * Looks an activity up by entry id, or by date plus an optional exercise name.
 * When several activities that day have samples they are returned for the
 * caller to choose from rather than guessed between.
 */
async function getActivitySamples(
  userId: string,
  query: ActivitySamplesQuery
): Promise<ActivitySamplesLookup> {
  if (query.exercise_entry_id) {
    return getSamplesByEntryId(userId, query.exercise_entry_id);
  }
  if (!query.date) return { kind: 'not_found' };

  const nameFilter = query.exercise_name?.trim().toLowerCase() ?? '';
  const entries = (
    await getExerciseEntryHeadersByDate(userId, query.date)
  ).filter((e) => (e.exercise_name ?? '').toLowerCase().includes(nameFilter));

  // One at a time: a day holds few entries, and each load takes a connection.
  const sampled: ActivitySamples[] = [];
  for (const entry of entries) {
    const loaded = await loadSamples(userId, entry.id);
    if (loaded.samples.length > 0) sampled.push({ entry, ...loaded });
  }

  const [first, ...others] = sampled;
  if (!first) return { kind: 'not_found' };
  if (others.length > 0) {
    return { kind: 'ambiguous', candidates: sampled.map((a) => a.entry) };
  }
  return { kind: 'found', activity: first };
}

export default { getActivitySamples };
