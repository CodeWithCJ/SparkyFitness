/**
 * Day-bucketed writer for health_metric_samples.
 *
 * Extracted from garminHealthProcessor so the generic /api/health-data workout
 * path can reuse it rather than growing a second copy of the bucketing rules
 * (which would drift). Garmin's behaviour is unchanged: `replace` is the default
 * and its call sites pass no options.
 */

import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import {
  getEntryIdsFromSourcesWithClient,
  getExistingExerciseEntryIdsWithClient,
  type TelemetryDbClient,
} from '../models/workoutTelemetryRepository.js';
import * as genericHealthRepo from '../models/genericHealthRepository.js';
import {
  type HealthMetric,
  healthMetricSamplesInitializerSchema,
} from '@workspace/shared';

interface SampleBucket {
  entry_date: string;
  device_name: string | null;
  samples: Record<string, unknown>[];
}

/** A flat sample as the provider processors build them. */
export interface FlatHealthSample {
  entry_date: string;
  timestamp: Date;
  /** Links the sample to an exercise_entries row. */
  ex?: string;
  /** Links the sample to a sleep_entries row. */
  sl?: string;
  device_name?: string | null;
  [key: string]: unknown;
}

export type SampleWriteMode = 'replace' | 'merge';

export interface SampleWriteOptions {
  /**
   * `replace` overwrites the day's whole array — correct for a provider that
   * returns the full day on every sync (Garmin).
   *
   * `merge` keeps existing samples that fall outside `window` and replaces only
   * those inside it. Required for any partial-day writer: health_metric_samples
   * stores ONE row per (user, metric, day, provider), so writing a single 40
   * minute workout in replace mode would delete the rest of that day's readings.
   */
  mode?: SampleWriteMode;
  /** Instants bounding the samples being written. Required for `merge`. */
  window?: { startMs: number; endMs: number };
  /**
   * When set, a merge replaces only this exercise entry's samples inside
   * `window`. A sample tagged with a different entry is kept, so two
   * overlapping workouts do not erase each other's charts, unless that entry
   * no longer exists (its tag is left behind when it is deleted). Stored
   * `checkin_only` samples stay too, except at the instants being written:
   * the entry's series was built without them.
   */
  ex?: string;
  /**
   * The site of the samples being written (a skin temperature's `site`). A
   * merge never replaces a stored sample tagged with another site, so a sync of
   * one place (wrist) never erases the other's (body) in the shared provider
   * row, and a write with no site (an older app) replaces only untagged
   * samples. A stored sample with no site predates the field and is replaced
   * like a match. Metrics without sites are unaffected: none of their samples
   * carry one.
   */
  site?: string;
  /**
   * Days (YYYY-MM-DD) a `merge` also processes when no incoming sample falls
   * on them, so a resend clears the window on a day that no longer has
   * readings. A listed day without a stored row is skipped, not created.
   */
  days?: string[];
  /**
   * Specific prior instants (epoch ms) to remove from named days during a
   * `merge` write (for example, when re-syncing a clipped skin-temperature
   * record whose timestamp shifted). Only removes unkeyed legacy samples
   * (samples without a `source_id`) matching `site`; keyed samples are
   * reconciled exclusively by `replaceSourceIdsByDay`. On days with no
   * incoming samples that are not also in `days`, only explicit removals run
   * without applying `window` to other samples on those days.
   */
  replaceByDay?: ReadonlyMap<string, ReadonlySet<number>>;
  /**
   * Specific prior `source_id` values to remove from named days during a
   * `merge` write so moving or dropping a keyed record (such as a Health
   * Connect skin-temperature record whose sleep cluster expanded) reconciles
   * its earlier sample without affecting unrelated readings.
   */
  replaceSourceIdsByDay?: ReadonlyMap<string, ReadonlySet<string>>;
  /**
   * Keeps stored samples linked to a workout or sleep session (`ex`/`sl`) in
   * both modes. For writers whose samples belong to no session, so a write
   * under a source a workout also used cannot erase that workout's samples.
   */
  keepLinked?: boolean;
  /**
   * With `keepLinked`, drops an incoming sample that falls on the same instant
   * as a kept linked sample. For a passive all-day writer whose source also
   * holds a workout's copy of the same readings (Google Health), so a re-sync
   * does not store each workout reading twice.
   */
  skipLinkedDuplicates?: boolean;
  /**
   * Keeps stored samples tagged with an exercise entry from one of these
   * sources, in place of incoming ones at the same instants. For a `replace`
   * writer that tags samples itself (Garmin): the heart rate fill gave those
   * workouts their readings and worked their average out from them, so a
   * refresh must not take them back.
   */
  keepTagsOfSources?: readonly string[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Entry ids that tag stored samples inside `window` but no longer exist.
 * `ex` is a plain id, not a foreign key, so deleting an entry leaves its tag
 * behind; a workout stored again (an imported entry re-created by a sync)
 * would otherwise keep those copies beside its own. Read through the write's
 * own transaction client, so only the owner's write can call an entry gone:
 * under a delegate's RLS a live entry could look missing, so a delegate's
 * write keeps every tagged sample.
 */
async function orphanedEntryIds(
  client: PoolClient,
  userId: string,
  actingUserId: string,
  existing: readonly Record<string, unknown>[],
  window: { startMs: number; endMs: number },
  ex: string
): Promise<Set<string>> {
  if (actingUserId !== userId) return new Set();
  // Tags keep the case they were sent in (the watch route accepts an
  // uppercase id), while the database returns ids in lowercase.
  const own = ex.toLowerCase();
  const candidates = new Set<string>();
  for (const sample of existing) {
    if (typeof sample.ex !== 'string' || !UUID.test(sample.ex)) continue;
    if (sample.ex.toLowerCase() === own) continue;
    const ms = Date.parse(String(sample.t));
    if (!Number.isFinite(ms) || ms < window.startMs || ms > window.endMs) {
      continue;
    }
    candidates.add(sample.ex);
  }
  if (candidates.size === 0) return candidates;
  const live = await getExistingExerciseEntryIdsWithClient(
    client as unknown as TelemetryDbClient,
    userId,
    [...candidates]
  );
  return new Set([...candidates].filter((id) => !live.has(id.toLowerCase())));
}

/** The entries behind `keepTagsOfSources` that tag samples stored on a day. */
async function entriesKeepingTags(
  client: PoolClient,
  userId: string,
  existing: readonly Record<string, unknown>[],
  sources: readonly string[]
): Promise<Set<string>> {
  const ids = new Set<string>();
  for (const { ex } of existing) {
    if (typeof ex === 'string' && UUID.test(ex)) ids.add(ex.toLowerCase());
  }
  return getEntryIdsFromSourcesWithClient(
    client as unknown as TelemetryDbClient,
    userId,
    [...ids],
    sources
  );
}

const isLinked = (sample: Record<string, unknown>): boolean =>
  (typeof sample.ex === 'string' && sample.ex.length > 0) ||
  (typeof sample.sl === 'string' && sample.sl.length > 0);

/**
 * Groups flat {entry_date, timestamp, ex, sl, ...fields} samples into one bucket
 * per day and upserts each as a single health_metric_samples row.
 *
 * Bucketing by the caller-supplied `entry_date` (rather than deriving a day from
 * the timestamp here) is what keeps a workout or sleep session that crosses
 * midnight landing on the correct calendar days.
 *
 * The whole batch runs in the caller's transaction on `client`, which must
 * already be open: the advisory locks taken here last until it ends, and the
 * caller commits or rolls back. In `merge` mode (and in `replace`
 * with `keepLinked`) each bucket's existing row is read with
 * `SELECT ... FOR UPDATE` before being merged and written back, so a
 * concurrent writer targeting the same (user, metric, day,
 * provider) row blocks until this transaction commits instead of reading a
 * stale snapshot and silently dropping this write's samples (or vice versa).
 *
 * Returns the number of day rows written.
 */
export async function upsertSamplesByDayWithClient(
  client: PoolClient,
  userId: string,
  actingUserId: string,
  metric: HealthMetric,
  sourceProvider: string,
  flatSamples: FlatHealthSample[],
  options: SampleWriteOptions = {}
): Promise<number> {
  const mode: SampleWriteMode = options.mode ?? 'replace';
  const extraDays = mode === 'merge' ? (options.days ?? []) : [];
  const replaceByDay = mode === 'merge' ? options.replaceByDay : undefined;
  const replaceSourceIdsByDay =
    mode === 'merge' ? options.replaceSourceIdsByDay : undefined;
  if (
    flatSamples.length === 0 &&
    extraDays.length === 0 &&
    (!replaceByDay || replaceByDay.size === 0) &&
    (!replaceSourceIdsByDay || replaceSourceIdsByDay.size === 0)
  ) {
    return 0;
  }

  const byDate = new Map<string, SampleBucket>();
  for (const s of flatSamples) {
    const { entry_date, timestamp, ex, sl, device_name, ...metricFields } = s;
    const bucket = byDate.get(entry_date) ?? {
      entry_date,
      device_name: device_name ?? null,
      samples: [],
    };
    const sample: Record<string, unknown> = {
      t: timestamp.toISOString(),
      ...metricFields,
    };
    if (ex) sample.ex = ex;
    if (sl) sample.sl = sl;
    bucket.samples.push(sample);
    if (!bucket.device_name && device_name) bucket.device_name = device_name;
    byDate.set(entry_date, bucket);
  }
  // Days with nothing incoming: merged like the others, but only written when
  // a stored row exists (see the skip below).
  const daysWithoutIncoming = new Set<string>();
  const replaceOnlyDays = new Set<string>();
  for (const day of extraDays) {
    if (byDate.has(day)) continue;
    byDate.set(day, { entry_date: day, device_name: null, samples: [] });
    daysWithoutIncoming.add(day);
  }
  if (replaceByDay) {
    for (const day of replaceByDay.keys()) {
      if (byDate.has(day)) continue;
      byDate.set(day, { entry_date: day, device_name: null, samples: [] });
      daysWithoutIncoming.add(day);
      replaceOnlyDays.add(day);
    }
  }
  if (replaceSourceIdsByDay) {
    for (const day of replaceSourceIdsByDay.keys()) {
      if (byDate.has(day)) continue;
      byDate.set(day, { entry_date: day, device_name: null, samples: [] });
      daysWithoutIncoming.add(day);
      replaceOnlyDays.add(day);
    }
  }
  let written = 0;

  // Chronological order, not Map insertion order: two concurrent merge
  // requests covering the same set of days in opposite orders would
  // otherwise each hold one day's advisory lock while waiting on the
  // other's, and Postgres aborts one transaction outright (no retry here)
  // rather than resolving the deadlock.
  const buckets = [...byDate.values()].sort((a, b) =>
    a.entry_date.localeCompare(b.entry_date)
  );

  for (const bucket of buckets) {
    // Replace only reads the stored row when linked samples must survive it.
    if (mode === 'merge' || options.keepLinked || options.keepTagsOfSources) {
      // Advisory lock first: FOR UPDATE alone can't serialize a first write
      // (no row exists yet to lock), so a second concurrent "first write" for
      // the same key must block here, not just at the row-lock below.
      await genericHealthRepo.acquireHealthMetricSampleLockWithClient(
        client,
        userId,
        metric,
        bucket.entry_date,
        sourceProvider
      );
      // Locks the row (if any) for the rest of this transaction — a second
      // concurrent merge for the same key blocks here until this COMMIT,
      // then sees this write's result rather than the pre-merge snapshot.
      const existingRow =
        await genericHealthRepo.getHealthMetricSampleRowForUpdateWithClient(
          client,
          userId,
          metric,
          bucket.entry_date,
          sourceProvider
        );
      if (!existingRow && daysWithoutIncoming.has(bucket.entry_date)) {
        continue;
      }
      const existing = Array.isArray(existingRow?.samples)
        ? (existingRow.samples as Record<string, unknown>[])
        : [];

      // Without a window there is nothing to scope the replacement to, so keep
      // every prior sample and treat the write as purely additive.
      const window = options.window;
      const orphaned =
        mode === 'merge' && options.ex && window
          ? await orphanedEntryIds(
              client,
              userId,
              actingUserId,
              existing,
              window,
              options.ex
            )
          : new Set<string>();
      const keepingTags = options.keepTagsOfSources
        ? await entriesKeepingTags(
            client,
            userId,
            existing,
            options.keepTagsOfSources
          )
        : new Set<string>();
      const keepsTag = (sample: Record<string, unknown>) =>
        typeof sample.ex === 'string' &&
        keepingTags.has(sample.ex.toLowerCase());
      const incomingTimes = new Set(
        bucket.samples.map((sample) => Date.parse(String(sample.t)))
      );
      const bucketReplaceTimes = replaceByDay?.get(bucket.entry_date);
      const bucketReplaceSourceIds = replaceSourceIdsByDay?.get(
        bucket.entry_date
      );
      const isReplaceOnlyDay = replaceOnlyDays.has(bucket.entry_date);
      const retained = existing.filter((sample) => {
        if (keepsTag(sample)) return true;
        if (options.keepLinked && isLinked(sample)) return true;
        if (mode === 'replace') return false;
        // A merge never replaces a stored sample tagged with another site.
        if (typeof sample.site === 'string' && sample.site !== options.site) {
          return true;
        }
        const isUnkeyed =
          typeof sample.source_id !== 'string' || sample.source_id.length === 0;
        if (!isUnkeyed && bucketReplaceSourceIds !== undefined) {
          // Keyed samples are reconciled exclusively by source_id when the
          // write carries identity-scoped cleanup, so differently keyed
          // samples at the same timestamp survive across upload chunks.
          return !bucketReplaceSourceIds.has(sample.source_id as string);
        }
        const ms = Date.parse(String(sample.t));
        if (!Number.isFinite(ms)) return true;
        const insideWindow =
          !isReplaceOnlyDay &&
          window !== undefined &&
          ms >= window.startMs &&
          ms <= window.endMs;
        const matchesReplaced =
          isUnkeyed &&
          bucketReplaceTimes !== undefined &&
          bucketReplaceTimes.has(ms);
        if (!insideWindow && !matchesReplaced) return true;
        // Without an entry id, the whole span is replaced. With one, another
        // entry's samples in that span stay, unless that entry is gone.
        const ex = options.ex;
        if (ex !== undefined && sample.checkin_only === true) {
          return !incomingTimes.has(ms);
        }
        return (
          ex !== undefined &&
          typeof sample.ex === 'string' &&
          sample.ex.length > 0 &&
          sample.ex.toLowerCase() !== ex.toLowerCase() &&
          !orphaned.has(sample.ex)
        );
      });
      if (isReplaceOnlyDay && retained.length === existing.length) {
        continue;
      }

      let incoming = bucket.samples;
      if (options.keepLinked && options.skipLinkedDuplicates) {
        const linkedTimes = new Set(
          retained
            .filter(isLinked)
            .map((sample) => Date.parse(String(sample.t)))
        );
        incoming = incoming.filter(
          (sample) => !linkedTimes.has(Date.parse(String(sample.t)))
        );
      }
      if (keepingTags.size > 0) {
        const keptTimes = new Set(
          retained
            .filter(keepsTag)
            .map((sample) => Date.parse(String(sample.t)))
        );
        incoming = incoming.filter(
          (sample) => !keptTimes.has(Date.parse(String(sample.t)))
        );
      }
      bucket.samples = retained.concat(incoming);
    }

    // Date.parse, not localeCompare: lexicographic order only agrees with
    // chronological order when every sample uses the same UTC offset, and this
    // merges freshly-written samples with whatever was already stored.
    bucket.samples.sort(
      (a, b) => Date.parse(String(a.t)) - Date.parse(String(b.t))
    );

    // Validates AND narrows to the metric's specific sample shape (the
    // discriminated union's whole purpose) instead of an `any`/type-assertion
    // cast — also catches malformed upstream data at ingest with a clear error
    // rather than a silent bad write.
    const row = healthMetricSamplesInitializerSchema.parse({
      user_id: userId,
      metric,
      entry_date: bucket.entry_date,
      source_provider: sourceProvider,
      device_name: bucket.device_name,
      samples: bucket.samples,
    });
    await genericHealthRepo.upsertHealthMetricSamplesWithClient(
      client,
      userId,
      row
    );
    written++;
  }

  return written;
}

/** upsertSamplesByDayWithClient in a transaction of its own. */
export async function upsertSamplesByDay(
  userId: string,
  actingUserId: string,
  metric: HealthMetric,
  sourceProvider: string,
  flatSamples: FlatHealthSample[],
  options: SampleWriteOptions = {}
): Promise<number> {
  const clearsDays =
    options.mode === 'merge' &&
    (!!options.days?.length ||
      !!options.replaceByDay?.size ||
      !!options.replaceSourceIdsByDay?.size);
  if (flatSamples.length === 0 && !clearsDays) return 0;

  const client = await getClient(userId, actingUserId);
  try {
    await client.query('BEGIN');
    const written = await upsertSamplesByDayWithClient(
      client,
      userId,
      actingUserId,
      metric,
      sourceProvider,
      flatSamples,
      options
    );
    await client.query('COMMIT');
    return written;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
