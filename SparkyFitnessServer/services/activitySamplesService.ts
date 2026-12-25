// Read-only view of one activity's per-sample heart rate and speed, bucketed
// over elapsed time, for the chat and MCP tools.
//
// Sources, in the order the web workout heart rate chart uses them
// (extractWorkoutHeartRateSeries): the stored trackpoints, then the synced
// activity file (Garmin, FIT import), then the day's background heart rate
// samples (health_metric_samples) tagged with the workout or inside its
// logged start time and duration. Trackpoints without a GPS fix are not
// stored, so indoor activities rely on the file. Background samples carry
// heart rate only. Heart rate comes from the first source that has it, and
// speed from that source too when it has speed, else from the first source
// that does.
import {
  addDays,
  buildWorkoutHeartRateSeries,
  instantToDay,
  isCalorieAggregateEntry,
  workoutClockWindow,
  type GpsTrackPoint,
  type HealthMetricSamples,
} from '@workspace/shared';
import { getActivityDetailsForOwnedEntry } from '../models/activityDetailsRepository.js';
import { getExerciseEntryById } from '../models/exerciseEntry.js';
import { getHealthMetricSamples } from '../models/genericHealthRepository.js';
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

export type SampleSource =
  | 'stored_trackpoints'
  | 'activity_file'
  /** Background heart rate samples of the day, not the activity's own recording. */
  | 'health_samples';

export interface ActivitySamples {
  entry: ExerciseEntryHeader;
  /** Where the heart rate readings came from; null when there are none. */
  heart_rate_source: SampleSource | null;
  /** Where the speed readings came from; null when there are none. */
  speed_source: SampleSource | null;
  /**
   * True when the recording has no heart rate and the logged duration was over
   * the 24 h cap on the background read, so later readings may be missing. It
   * can be true with no heart rate at all.
   */
  heart_rate_capped: boolean;
  /** Sorted by time; empty when the entry has no heart rate or speed samples. */
  samples: ActivitySample[];
}

export type ActivitySamplesLookup =
  | { kind: 'found'; activity: ActivitySamples }
  | {
      kind: 'not_found';
      /** True when a workout's background read was cut at the 24 h cap. */
      heart_rate_capped?: boolean;
    }
  | {
      kind: 'ambiguous';
      candidates: ExerciseEntryHeader[];
      /** True when none of them has its own recording, only background samples. */
      background_only: boolean;
    };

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

interface SourceSamples {
  source: SampleSource;
  samples: ActivitySample[];
}

const hasHeartRate = (samples: readonly ActivitySample[]): boolean =>
  samples.some((s) => s.heartRate !== null);

const hasSpeed = (samples: readonly ActivitySample[]): boolean =>
  samples.some((s) => s.speedMps !== null);

/**
 * The activity's own recording: the stored trackpoints, then the activity
 * file when the trackpoints lack heart rate or speed. Each source with any
 * usable sample is returned, in that order.
 */
async function loadRecording(
  userId: string,
  entryId: string
): Promise<SourceSamples[]> {
  const sources: SourceSamples[] = [];
  const track = await getGpsPointsForExerciseEntry(entryId, userId);
  const stored = samplesFromTrackPoints(track?.points ?? []);
  if (stored.length > 0) {
    sources.push({ source: 'stored_trackpoints', samples: stored });
  }
  if (hasHeartRate(stored) && hasSpeed(stored)) return sources;
  // By entry owner, not by who wrote the file: a diary delegate may have
  // imported it.
  const details = await getActivityDetailsForOwnedEntry(
    userId,
    entryId,
    'full_activity_data'
  );
  for (const detail of details) {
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
      sources.push({ source: 'activity_file', samples: fromFile });
      break;
    }
  }
  return sources;
}

// The diary stores any duration, and the duration sizes the background read,
// so cap it as importedWorkoutHeartRate does (MAX_WORKOUT_MS).
const MAX_WORKOUT_MINUTES = 24 * 60;

const exceedsCap = (entry: ExerciseEntryHeader): boolean =>
  Number(entry.duration_minutes) > MAX_WORKOUT_MINUTES;

// The cap only limits a timed entry: without a start time the days read do not
// depend on the duration.
const isReadCapped = (entry: ExerciseEntryHeader): boolean =>
  Boolean(entry.entry_time) && exceedsCap(entry);

const capDuration = (entry: ExerciseEntryHeader): ExerciseEntryHeader =>
  exceedsCap(entry)
    ? { ...entry, duration_minutes: MAX_WORKOUT_MINUTES }
    : entry;

/**
 * The heart rate buckets for workouts logged on `day`. Buckets are dated in
 * the user's timezone (`tz`) and an entry in the one it was recorded in, so
 * the range is the days each entry's start-to-end window falls on in `tz`,
 * and never less than the day before through the day after, which covers an
 * entry with no start time whose samples are tagged with it.
 * buildWorkoutHeartRateSeries keeps only each workout's own samples.
 */
function readHeartRateBuckets(
  userId: string,
  day: string,
  entries: readonly ExerciseEntryHeader[],
  tz: string
): Promise<HealthMetricSamples[]> {
  let from = addDays(day, -1);
  let to = addDays(day, 1);
  for (const entry of entries) {
    const window = workoutClockWindow(capDuration(entry), tz);
    if (!window || !Number.isFinite(window.endMs)) continue;
    const first = instantToDay(window.startMs, tz);
    const last = instantToDay(window.endMs, tz);
    if (first < from) from = first;
    if (last > to) to = last;
  }
  return getHealthMetricSamples(userId, userId, 'heart_rate', from, to);
}

/**
 * Background heart rate for one workout, by the web's own rule
 * (buildWorkoutHeartRateSeries): samples tagged with the entry's id win;
 * without any, untagged samples inside the logged start time and duration,
 * read in the entry's recorded timezone or else `tz`. An entry without a start
 * time or a duration gets tagged samples only.
 */
function backgroundHeartRate(
  buckets: readonly HealthMetricSamples[],
  entry: ExerciseEntryHeader,
  tz: string
): ActivitySample[] {
  return usable(
    buildWorkoutHeartRateSeries(buckets, entry.id, capDuration(entry), tz).map(
      (p) => ({
        timestampMs: p.timestamp,
        heartRate: toHeartRate(p.bpm),
        speedMps: null,
      })
    )
  );
}

/**
 * One sample per reading instant from two time-sorted series: heart rate from
 * the first, speed from the second, both on one sample where their times
 * match. No reading is dropped, so the averages are those of each series.
 */
function mergeOnClock(
  heartRates: readonly ActivitySample[],
  speeds: readonly ActivitySample[]
): ActivitySample[] {
  const merged: ActivitySample[] = heartRates.map((s) => ({
    ...s,
    speedMps: null,
  }));
  const unpaired = new Map<number, ActivitySample[]>();
  for (const sample of merged) {
    if (sample.heartRate === null) continue;
    const atInstant = unpaired.get(sample.timestampMs);
    if (atInstant) atInstant.push(sample);
    else unpaired.set(sample.timestampMs, [sample]);
  }
  for (const { timestampMs, speedMps } of speeds) {
    if (speedMps === null) continue;
    const match = unpaired.get(timestampMs)?.shift();
    if (match) match.speedMps = speedMps;
    else merged.push({ timestampMs, heartRate: null, speedMps });
  }
  return usable(merged);
}

/**
 * Heart rate from the first source that has it; speed from that source when
 * it has speed, else from the first source that does. Two different sources
 * are merged on the clock.
 */
function combineSources(
  entry: ExerciseEntryHeader,
  sources: readonly SourceSamples[]
): ActivitySamples {
  const hr = sources.find((s) => hasHeartRate(s.samples)) ?? null;
  const speed =
    hr && hasSpeed(hr.samples)
      ? hr
      : (sources.find((s) => hasSpeed(s.samples)) ?? null);
  let samples: ActivitySample[];
  if (hr && speed && hr !== speed) {
    samples = mergeOnClock(hr.samples, speed.samples);
  } else {
    samples = (hr ?? speed)?.samples ?? [];
  }
  return {
    entry,
    heart_rate_source: hr?.source ?? null,
    speed_source: speed?.source ?? null,
    heart_rate_capped:
      (!hr || hr.source === 'health_samples') && isReadCapped(entry),
    samples,
  };
}

const entryDay = (entry: ExerciseEntryHeader): string =>
  entry.entry_date ? String(entry.entry_date).slice(0, 10) : '';

async function getSamplesByEntryId(
  userId: string,
  entryId: string,
  tz: string
): Promise<ActivitySamplesLookup> {
  const entry = (await getExerciseEntryById(entryId, userId)) as
    (ExerciseEntryHeader & { user_id: string }) | undefined;
  if (!entry || entry.user_id !== userId) return { kind: 'not_found' };
  const sources = await loadRecording(userId, entryId);
  const day = entryDay(entry);
  if (!sources.some((s) => hasHeartRate(s.samples)) && day) {
    const background = backgroundHeartRate(
      await readHeartRateBuckets(userId, day, [entry], tz),
      entry,
      tz
    );
    if (background.length > 0) {
      sources.push({ source: 'health_samples', samples: background });
    }
  }
  return { kind: 'found', activity: combineSources(entry, sources) };
}

function pick(
  sampled: ActivitySamples[],
  backgroundOnly: boolean
): ActivitySamplesLookup {
  const [first, ...others] = sampled;
  if (!first) return { kind: 'not_found' };
  if (others.length > 0) {
    return {
      kind: 'ambiguous',
      candidates: sampled.map((a) => a.entry),
      background_only: backgroundOnly,
    };
  }
  return { kind: 'found', activity: first };
}

/**
 * Looks an activity up by entry id, or by date plus an optional exercise name.
 * When several activities that day have samples they are returned for the
 * caller to choose from rather than guessed between. On a date, activities
 * with their own recording (trackpoints or file) are the candidates; ones
 * matched only by background heart rate count only when none has its own,
 * because background samples cover the whole day and would otherwise match
 * every entry logged with a time.
 */
async function getActivitySamples(
  userId: string,
  query: ActivitySamplesQuery,
  tz: string
): Promise<ActivitySamplesLookup> {
  if (query.exercise_entry_id) {
    return getSamplesByEntryId(userId, query.exercise_entry_id, tz);
  }
  if (!query.date) return { kind: 'not_found' };
  const day = query.date;

  const nameFilter = query.exercise_name?.trim().toLowerCase() ?? '';
  const entries = (await getExerciseEntryHeadersByDate(userId, day)).filter(
    (e) => (e.exercise_name ?? '').toLowerCase().includes(nameFilter)
  );

  // Read once for the whole day, and only if some entry needs it.
  let buckets: HealthMetricSamples[] | null = null;
  const dayBuckets = async () =>
    (buckets ??= await readHeartRateBuckets(userId, day, entries, tz));

  // One at a time: a day holds few entries, and each load takes a connection.
  const recordings: { entry: ExerciseEntryHeader; sources: SourceSamples[] }[] =
    [];
  for (const entry of entries) {
    recordings.push({ entry, sources: await loadRecording(userId, entry.id) });
  }

  const recorded = recordings.filter((r) => r.sources.length > 0);
  if (recorded.length > 0) {
    const sampled: ActivitySamples[] = [];
    for (const { entry, sources } of recorded) {
      if (!sources.some((s) => hasHeartRate(s.samples))) {
        const background = backgroundHeartRate(await dayBuckets(), entry, tz);
        if (background.length > 0) {
          sources.push({ source: 'health_samples', samples: background });
        }
      }
      sampled.push(combineSources(entry, sources));
    }
    return pick(sampled, false);
  }

  const candidates = entries.filter(
    (e) => !isCalorieAggregateEntry(e.exercise_name)
  );
  if (candidates.length === 0) return { kind: 'not_found' };
  const sampled: ActivitySamples[] = [];
  for (const entry of candidates) {
    const background = backgroundHeartRate(await dayBuckets(), entry, tz);
    if (background.length > 0) {
      const activity = combineSources(entry, [
        { source: 'health_samples', samples: background },
      ]);
      // A choice list shows no samples, so hold only the first series.
      sampled.push(
        sampled.length === 0 ? activity : { ...activity, samples: [] }
      );
    }
  }
  if (sampled.length === 0) {
    return {
      kind: 'not_found',
      heart_rate_capped: candidates.some(isReadCapped),
    };
  }
  return pick(sampled, true);
}

export default { getActivitySamples };
