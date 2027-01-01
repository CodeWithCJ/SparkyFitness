import {
  addDays,
  keepMostDetailedSleep,
  sleepEntryDetail,
  type NativeRecoveryNight,
} from '@workspace/shared';
import { withClient } from '../db/clientScope.js';
import { MAX_SLEEP_STAGES_PER_ENTRY } from '../utils/sleepStageLimits.js';

interface SleepRow {
  id?: string;
  date: string;
  source: string;
  bedtime: Date;
  wake_time: Date;
  changed_at?: Date | null;
  hrv: number | null;
  rhr: number | null;
  sleep_seconds: number;
  stages_overflowed?: boolean;
  resp: number | null;
  spo2: number | null;
  deep_sleep_seconds?: number | null;
  light_sleep_seconds?: number | null;
  rem_sleep_seconds?: number | null;
  awake_sleep_seconds?: number | null;
  sleep_score?: number | null;
  avg_sleep_stress?: number | null;
  body_battery_change?: number | null;
  skin_temp_deviation?: unknown;
  stages?: ReadonlyArray<{
    kind: string;
    start: string;
    end: string;
  }>;
}

export interface RecoveryV4NightObservation extends NativeRecoveryNight {
  wakeAt: Date;
  sleepChangedAt: Date | null;
  stagesOverflowed?: boolean;
  sleepEntryIds?: string[];
  daily?: DailyVitalFallback;
  /** Difference from the usual skin temperature, °C. For display only. */
  skinTempDeviationC?: number;
}

type MorningCheckIn = Pick<
  RecoveryV4NightObservation,
  'mood' | 'energy' | 'focus'
>;

type DailyVital = 'resp' | 'spo2';
type DailyVitalFallback = { date: string } & Partial<
  Record<DailyVital, number>
>;

interface DailyVitalRow {
  date: string;
  source?: string;
  name: 'respiratory_rate_avg' | 'blood_oxygen_saturation_avg';
  value: string;
}

const DAILY_VITAL_SOURCES = new Set(['healthkit', 'health connect']);

function dailyVitalSourceKey(source: string | undefined): string {
  return (source ?? 'healthkit').trim().toLowerCase();
}

function normalizeSkinTempSource(source: string): string {
  const lower = source.trim().toLowerCase();
  return lower === 'health_connect' || lower === 'healthconnect'
    ? 'health connect'
    : lower;
}

function dailyVitalsBySourceAndDay(
  rows: DailyVitalRow[]
): Map<string, DailyVitalFallback> {
  const result = new Map<string, DailyVitalFallback>();
  const counts = new Map<string, number>();
  for (const { date, source, name } of rows) {
    const key = `${dailyVitalSourceKey(source)}:${date}:${name}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const { date, source, name, value } of rows) {
    const sourceKey = dailyVitalSourceKey(source);
    if (counts.get(`${sourceKey}:${date}:${name}`) !== 1) continue;
    const text = value.trim();
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) continue;
    const number = Number(text);
    const field = name === 'respiratory_rate_avg' ? 'resp' : 'spo2';
    const [min, max] = field === 'resp' ? [1, 120] : [2, 100];
    if (!Number.isFinite(number) || number < min || number > max) continue;
    const dayKey = `${sourceKey}:${date}`;
    const entry = result.get(dayKey) ?? { date };
    entry[field] = number;
    result.set(dayKey, entry);
  }
  return result;
}

type Interval = [start: number, end: number];
const twoHours = 2 * 60 * 60 * 1000;
const oneDay = 24 * 60 * 60 * 1000;
const allowedStage = new Set([
  'deep',
  'light',
  'rem',
  'asleep',
  'core',
  'unspecified',
]);

function span(row: SleepRow): Interval {
  return [row.bedtime.getTime(), row.wake_time.getTime()];
}

function merge(intervals: Interval[]): Interval[] {
  const merged: Interval[] = [];
  for (const [start, end] of intervals.sort((a, b) => a[0] - b[0])) {
    if (!(start < end)) continue;
    const tail = merged.at(-1);
    if (tail && start <= tail[1]) tail[1] = Math.max(end, tail[1]);
    else merged.push([start, end]);
  }
  return merged;
}

function measuredStages(row: SleepRow) {
  const [bed, wake] = span(row);
  const asleep: Interval[] = [];
  const awake: Interval[] = [];
  for (const { kind, start, end } of row.stages ?? []) {
    const interval: Interval = [
      Math.max(bed, Date.parse(start)),
      Math.min(wake, Date.parse(end)),
    ];
    if (!(interval[0] < interval[1])) continue;
    if (kind === 'awake') awake.push(interval);
    else if (allowedStage.has(kind)) asleep.push(interval);
  }
  if (
    !asleep.length &&
    !awake.length &&
    Math.abs(row.sleep_seconds * 1000 - (wake - bed)) <= 2000
  ) {
    asleep.push([bed, wake]);
  }
  return { asleep, awake };
}

function subtractAwake(asleep: Interval[], awake: Interval[]): Interval[] {
  const awakeIntervals = merge(awake);
  const remaining: Interval[] = [];
  let awakeIndex = 0;
  for (const [start, end] of merge(asleep)) {
    let cursor = start;
    while (awakeIndex < awakeIntervals.length) {
      const [awakeStart, awakeEnd] = awakeIntervals[awakeIndex]!;
      if (awakeStart >= end) break;
      if (cursor < awakeStart) remaining.push([cursor, awakeStart]);
      cursor = Math.max(cursor, awakeEnd);
      // An awake interval can cover the start of the next sleep interval.
      if (awakeEnd >= end) break;
      awakeIndex++;
    }
    if (cursor < end) remaining.push([cursor, end]);
  }
  return remaining;
}

interface SleepBlock {
  row: SleepRow;
  bounds: Interval;
  asleep: Interval[];
  awake: Interval[];
  sleepSeconds: number;
  effectiveAsleep: Interval[];
}

function sleepBlocks(row: SleepRow): SleepBlock[] {
  const { asleep, awake } = measuredStages(row);
  const groups: Interval[][] = [];
  const effectiveAsleep = subtractAwake(asleep, awake);
  for (const interval of effectiveAsleep) {
    const group = groups.at(-1);
    if (group && interval[0] <= group.at(-1)![1] + twoHours) {
      group.push(interval);
    } else {
      groups.push([interval]);
    }
  }
  if (groups.length <= 1) {
    return [
      {
        row,
        bounds: span(row),
        asleep,
        awake,
        sleepSeconds: row.sleep_seconds,
        effectiveAsleep,
      },
    ];
  }
  // A single provider session can contain a night and a later nap. Use the
  // timed blocks for clustering while retaining their aggregate's provenance.
  return groups.map((group) => ({
    row,
    bounds: [group[0]![0], group.at(-1)![1]],
    asleep: group,
    effectiveAsleep: group,
    awake,
    sleepSeconds: group.reduce(
      (seconds, [a, b]) => seconds + (b - a) / 1000,
      0
    ),
  }));
}

function preferLongerSleep(a: SleepBlock, b: SleepBlock) {
  return b.sleepSeconds > a.sleepSeconds ||
    (b.sleepSeconds === a.sleepSeconds && b.bounds[0] < a.bounds[0])
    ? b
    : a;
}

/**
 * The longest reported sleep block anchors the cardiac measurements. Follow
 * adjacent blocks with at most two hours between them. Do not join across
 * stored wake dates: imported entries need not use the same local timezone,
 * and joining them here could move a valid observation off its original day.
 */
function mainNight(rows: SleepRow[]) {
  const blocks = rows.flatMap(sleepBlocks);
  const anchor = blocks.reduce(preferLongerSleep);
  const sorted = [...blocks].sort((a, b) => a.bounds[0] - b.bounds[0]);
  let cluster: SleepBlock[] = [];
  let boundary = -Infinity;
  for (const block of sorted) {
    const [bed, wake] = block.bounds;
    if (bed > boundary + twoHours) {
      if (cluster.includes(anchor)) break;
      cluster = [];
      boundary = -Infinity;
    }
    cluster.push(block);
    boundary = Math.max(boundary, wake);
  }
  const timed = cluster.filter(({ asleep }) => asleep.length);
  const intervals =
    timed.length === 1
      ? timed[0]!.effectiveAsleep
      : subtractAwake(
          timed.flatMap(({ asleep }) => asleep),
          [...new Set(timed.map(({ awake }) => awake))].flat()
        );
  let duration = intervals.reduce((sum, [a, b]) => sum + b - a, 0);
  let used = duration ? timed : [];
  // A duration summary with no timestamped sleep can only add to disjoint
  // periods. Prefer it instead if it alone exceeds the known sleep lower bound.
  for (const block of cluster
    .filter(({ asleep }) => !asleep.length)
    .sort((a, b) => b.sleepSeconds - a.sleepSeconds)) {
    const [bed, wake] = block.bounds;
    const summarized = Math.min(block.sleepSeconds * 1000, wake - bed);
    if (
      !used.some((other) => {
        const [a, b] = other.bounds;
        return bed < b && wake > a;
      })
    ) {
      used.push(block);
      duration += summarized;
    } else if (summarized > duration) {
      used = [block];
      duration = summarized;
    }
  }

  const changedAt = cluster.reduce<Date | null>((latest, { row }) => {
    const changed = row.changed_at;
    return changed && (!latest || changed > latest) ? changed : latest;
  }, null);
  const first = cluster[0] ?? anchor;
  const last = cluster.reduce(
    (a, b) => (a.bounds[1] > b.bounds[1] ? a : b),
    anchor
  );
  // Provider averages have no stage-level provenance. Use only a row whose
  // measured blocks belong to the selected night, never a night-plus-nap mean.
  const selectedBlocks = new Set(cluster);
  const excludedRows = new Set(
    blocks.filter((block) => !selectedBlocks.has(block)).map(({ row }) => row)
  );
  for (const row of new Set(cluster.map((block) => block.row))) {
    // The importer can save a primary cluster's bounds while keeping stages
    // from a disjoint nap on the same row. Those stages are clipped for
    // duration, but still rule out using the row's combined averages.
    if (
      row.stages?.some(({ kind, start, end }) => {
        if (!allowedStage.has(kind)) return false;
        const startAt = Date.parse(start);
        const endAt = Date.parse(end);
        return (
          startAt < endAt &&
          (startAt > last.bounds[1] + twoHours ||
            endAt < first.bounds[0] - twoHours)
        );
      })
    ) {
      excludedRows.add(row);
    }
  }
  const vitalAnchor = excludedRows.has(anchor.row)
    ? cluster
        .filter(({ row }) => !excludedRows.has(row))
        .sort(
          (a, b) => b.sleepSeconds - a.sleepSeconds || a.bounds[0] - b.bounds[0]
        )[0]?.row
    : anchor.row;
  const wake = last.bounds[1];
  return {
    ...anchor.row,
    bedtime: new Date(first.bounds[0]),
    wake_time: new Date(wake),
    changed_at: changedAt,
    entryIds: [
      ...new Set(cluster.flatMap(({ row }) => (row.id ? [row.id] : []))),
    ],
    sleepMinutes:
      duration > 0 && duration <= oneDay ? Math.round(duration / 60000) : null,
    hrv: vitalAnchor?.hrv ?? null,
    rhr: vitalAnchor?.rhr ?? null,
    resp: vitalAnchor?.resp ?? null,
    spo2: vitalAnchor?.spo2 ?? null,
    skin_temp_deviation: vitalAnchor?.skin_temp_deviation,
  };
}

function healthKitWristTemperature(samples: unknown, row: SleepRow) {
  if (row.source.toLowerCase() !== 'healthkit' || !Array.isArray(samples)) {
    return null;
  }
  const values = new Set<number>();
  const datedWrist = new Set<number>();
  for (const sample of samples) {
    if (
      !sample ||
      sample.site !== 'wrist' ||
      typeof sample.t !== 'string' ||
      typeof sample.celsius !== 'number'
    ) {
      continue;
    }
    const instant = Date.parse(sample.t);
    if (
      !Number.isFinite(instant) ||
      instant > Date.now() ||
      !(sample.celsius >= 20 && sample.celsius <= 45)
    )
      continue;

    const wake = row.wake_time.getTime();
    if (instant > wake && instant <= wake + twoHours) {
      datedWrist.add(sample.celsius);
    }
    if (
      instant >= row.bedtime.getTime() &&
      instant <= row.wake_time.getTime()
    ) {
      values.add(sample.celsius);
    }
  }
  // HealthKit's sleeping-wrist quantity is an overnight reading filed by its
  // end on the wake date. Its timestamp can be after the imported sleep end.
  // Allow the same two-hour tolerance as split sleep. A stale/misdated reading
  // outside that window cannot replace a night observation.
  const selected = values.size ? values : datedWrist;
  return selected.size === 1 ? ([...selected][0] ?? null) : null;
}

function googleHealthSkinTemperature(samples: unknown, row: SleepRow) {
  if (row.source.toLowerCase() !== 'google health' || !Array.isArray(samples)) {
    return null;
  }
  const values = new Set<number>();
  for (const sample of samples) {
    if (!sample || typeof sample.celsius !== 'number') continue;
    if (
      !Number.isFinite(sample.celsius) ||
      !(sample.celsius >= 20 && sample.celsius <= 45)
    ) {
      continue;
    }
    values.add(sample.celsius);
  }
  return values.size === 1 ? ([...values][0] ?? null) : null;
}

const HEALTH_CONNECT_SITE_ORDER: readonly (string | null)[] = [
  'wrist',
  null,
  'finger',
  'toe',
  'body',
];

function healthConnectSkinTemperatureReading(
  samples: unknown,
  row: SleepRow,
  field: 'celsius' | 'deviation_celsius'
): { value: number; site: string | null } | null {
  if (
    row.source.toLowerCase() !== 'health connect' ||
    !Array.isArray(samples)
  ) {
    return null;
  }
  const inWindowBySite = new Map<string | null, Set<number>>();
  const toleranceBySite = new Map<string | null, Set<number>>();
  const untimedBySite = new Map<string | null, Set<number>>();
  const bedtime = row.bedtime.getTime();
  const wake = row.wake_time.getTime();
  const start = bedtime - twoHours;
  const end = wake + twoHours;
  for (const sample of samples) {
    if (!sample || typeof sample !== 'object') continue;
    const rec = sample as Record<string, unknown>;
    const raw = rec[field];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
    const valid =
      field === 'celsius' ? raw >= 20 && raw <= 45 : Math.abs(raw) <= 10;
    if (!valid) continue;
    const site =
      typeof rec.site === 'string' && rec.site.trim() !== ''
        ? rec.site.trim().toLowerCase()
        : null;
    const t = rec.t;
    if (typeof t === 'string') {
      const instant = Date.parse(t);
      if (Number.isFinite(instant)) {
        if (instant >= bedtime && instant <= wake) {
          const set = inWindowBySite.get(site) ?? new Set<number>();
          set.add(raw);
          inWindowBySite.set(site, set);
        } else if (instant >= start && instant <= end) {
          const set = toleranceBySite.get(site) ?? new Set<number>();
          set.add(raw);
          toleranceBySite.set(site, set);
        }
        continue;
      }
    }
    const set = untimedBySite.get(site) ?? new Set<number>();
    set.add(raw);
    untimedBySite.set(site, set);
  }
  const hasTimed = inWindowBySite.size > 0 || toleranceBySite.size > 0;
  const extraSites = new Set<string | null>();
  for (const key of hasTimed
    ? [...inWindowBySite.keys(), ...toleranceBySite.keys()]
    : untimedBySite.keys()) {
    if (!HEALTH_CONNECT_SITE_ORDER.includes(key)) extraSites.add(key);
  }
  const candidateSites = [...HEALTH_CONNECT_SITE_ORDER, ...extraSites];
  for (const site of candidateSites) {
    const values = hasTimed
      ? (inWindowBySite.get(site) ?? toleranceBySite.get(site))
      : untimedBySite.get(site);
    if (values && values.size === 1) {
      const value = [...values][0];
      if (value !== undefined) return { value, site };
    }
  }
  return null;
}

function googleHealthSkinTemperatureDeviation(
  samples: unknown,
  row: SleepRow
): number | undefined {
  if (row.source.toLowerCase() !== 'google health' || !Array.isArray(samples)) {
    return undefined;
  }
  const values = new Set<number>();
  for (const sample of samples) {
    if (!sample || typeof sample.deviation_celsius !== 'number') continue;
    if (
      !Number.isFinite(sample.deviation_celsius) ||
      Math.abs(sample.deviation_celsius) > 10
    ) {
      continue;
    }
    values.add(sample.deviation_celsius);
  }
  return values.size === 1 ? [...values][0] : undefined;
}

/**
 * Health Connect samples for a night include timed samples from adjacent
 * calendar-day buckets so readings within the ±2h sleep boundary (such as a
 * 00:30 record after a 23:30 wake) still match. Untimed samples stay scoped to
 * `date` only.
 */
function healthConnectSamplesForNight(
  bySourceAndDate: Map<string, unknown[]>,
  date: string
): unknown[] | undefined {
  const sameDay = bySourceAndDate.get(`health connect:${date}`);
  const prevDay = bySourceAndDate.get(`health connect:${addDays(date, -1)}`);
  const nextDay = bySourceAndDate.get(`health connect:${addDays(date, 1)}`);
  const adjacentTimed = [...(prevDay ?? []), ...(nextDay ?? [])].filter(
    (sample) =>
      sample !== null &&
      typeof sample === 'object' &&
      typeof (sample as Record<string, unknown>).t === 'string' &&
      Number.isFinite(
        Date.parse((sample as Record<string, unknown>).t as string)
      )
  );
  if (!sameDay?.length && !adjacentTimed.length) return undefined;
  return [...(sameDay ?? []), ...adjacentTimed];
}

function nightSkinTemperature(
  bySourceAndDate: Map<string, unknown[]>,
  row: SleepRow
): { value: number | null; site: string | null } {
  const source = normalizeSkinTempSource(row.source);
  if (source === 'healthkit') {
    const samples = bySourceAndDate.get(`${source}:${row.date}`);
    return { value: healthKitWristTemperature(samples, row), site: null };
  }
  if (source === 'google health') {
    const samples = bySourceAndDate.get(`${source}:${row.date}`);
    return { value: googleHealthSkinTemperature(samples, row), site: null };
  }
  if (source === 'health connect') {
    const samples = healthConnectSamplesForNight(bySourceAndDate, row.date);
    const reading = healthConnectSkinTemperatureReading(
      samples,
      row,
      'celsius'
    );
    return reading ? reading : { value: null, site: null };
  }
  return { value: null, site: null };
}

function nightSkinTemperatureDeviation(
  bySourceAndDate: Map<string, unknown[]>,
  row: SleepRow
): number | undefined {
  const source = normalizeSkinTempSource(row.source);
  if (source === 'google health') {
    const samples = bySourceAndDate.get(`${source}:${row.date}`);
    return googleHealthSkinTemperatureDeviation(samples, row);
  }
  if (source === 'health connect') {
    const samples = healthConnectSamplesForNight(bySourceAndDate, row.date);
    return healthConnectSkinTemperatureReading(
      samples,
      row,
      'deviation_celsius'
    )?.value;
  }
  return undefined;
}

/** Garmin, Google Health, and Health Connect can report a difference from usual skin temp. */
function skinTemperatureDeviation(value: unknown) {
  return typeof value === 'number' && Math.abs(value) <= 10 ? value : undefined;
}

export function prepareRecoveryV4Nights(
  rows: SleepRow[],
  temperatures: { date: string; source_provider?: string; samples: unknown }[],
  dailyVitals: DailyVitalRow[] = []
): RecoveryV4NightObservation[] {
  const skinTempBySourceAndDay = new Map<string, unknown[]>();
  for (const { date, source_provider, samples } of temperatures) {
    if (!Array.isArray(samples)) continue;
    const key = `${normalizeSkinTempSource(source_provider ?? 'healthkit')}:${date}`;
    const existing = skinTempBySourceAndDay.get(key);
    if (existing) existing.push(...samples);
    else skinTempBySourceAndDay.set(key, [...samples]);
  }
  const overflowDates = new Set(
    rows.filter((row) => row.stages_overflowed).map((row) => row.date)
  );
  const sessions = new Map<string, SleepRow[]>();
  const dailyBySourceAndDay = dailyVitalsBySourceAndDay(dailyVitals);
  for (const row of rows) {
    const key = JSON.stringify([row.date, row.source]);
    const group = sessions.get(key);
    if (group) group.push(row);
    else sessions.set(key, [row]);
  }
  const nights = [...sessions.values()].map(mainNight);
  // Keep the other providers for their individual baselines. Only the best
  // complete record of an overlapping sleep can be selected for that day.
  const candidates = new Set(
    keepMostDetailedSleep(nights, (night) => {
      const start = night.bedtime.getTime();
      const end = night.wake_time.getTime();
      return {
        day: night.date,
        start,
        end,
        detail: sleepEntryDetail({
          ...night,
          entry_date: night.date,
          duration_in_seconds: (night.sleepMinutes ?? 0) * 60,
          avg_overnight_hrv: night.hrv,
          resting_heart_rate: night.rhr,
          average_respiration_value: night.resp,
          average_spo2_value: night.spo2,
          stage_events: night.stages
            ?.filter(
              (stage) =>
                Date.parse(stage.start) < end && Date.parse(stage.end) > start
            )
            .map(({ kind }) => ({
              stage_type: kind === 'core' ? 'light' : kind,
            })),
        }),
      };
    })
  );
  return nights.map((row) => {
    const sourceKey = row.source.toLowerCase();
    const daily =
      dailyBySourceAndDay.size > 0 && DAILY_VITAL_SOURCES.has(sourceKey)
        ? dailyBySourceAndDay.get(`${sourceKey}:${addDays(row.date, -1)}`)
        : undefined;
    const { value: wrist, site: wristSite } = nightSkinTemperature(
      skinTempBySourceAndDay,
      row
    );
    const deviation =
      skinTemperatureDeviation(row.skin_temp_deviation) ??
      (wrist === null
        ? nightSkinTemperatureDeviation(skinTempBySourceAndDay, row)
        : undefined);
    return {
      date: row.date,
      source: row.source,
      hrv: row.hrv,
      rhr: row.rhr,
      sleepMinutes: row.sleepMinutes,
      mainNightCandidate: candidates.has(row),
      wakeAt: row.wake_time,
      sleepChangedAt: row.changed_at ?? null,
      ...(overflowDates.has(row.date) && { stagesOverflowed: true }),
      sleepEntryIds: row.entryIds,
      wrist,
      ...(wristSite !== null && { wristSite }),
      resp: row.resp,
      spo2: row.spo2,
      mood: null,
      energy: null,
      focus: null,
      ...(daily && { daily }),
      ...(deviation !== undefined && { skinTempDeviationC: deviation }),
    };
  });
}

const sleepColumns = `SELECT n.id, n.entry_date AS date, n.source, n.bedtime, n.wake_time,
              n.avg_overnight_hrv AS hrv, n.resting_heart_rate AS rhr,
              n.average_respiration_value AS resp, n.average_spo2_value AS spo2,
              n.deep_sleep_seconds, n.light_sleep_seconds, n.rem_sleep_seconds,
              n.awake_sleep_seconds, n.sleep_score, n.avg_sleep_stress,
              n.body_battery_change,
              n.device_details->'skin_temp_deviation_c' AS skin_temp_deviation,
              COALESCE(n.time_asleep_in_seconds, n.duration_in_seconds) AS sleep_seconds,
              GREATEST(n.created_at, n.updated_at, stage.changed_at) AS changed_at,
              stage.stages, stage.stages_overflowed`;
// Oversized legacy rows use the stored duration and stay provisional.
const sleepStages = `LEFT JOIN LATERAL (
         SELECT CASE WHEN COUNT(*) <= ${MAX_SLEEP_STAGES_PER_ENTRY} THEN
           JSONB_AGG(JSONB_BUILD_OBJECT(
             'kind', stage_type, 'start', start_time, 'end', end_time
           ))
         END AS stages,
         MAX(GREATEST(created_at, updated_at)) AS changed_at,
         COUNT(*) > ${MAX_SLEEP_STAGES_PER_ENTRY} AS stages_overflowed
         FROM (
           SELECT stage_type, start_time, end_time, created_at, updated_at
           FROM sleep_entry_stages
           WHERE user_id = $1 AND entry_id = n.id
           LIMIT ${MAX_SLEEP_STAGES_PER_ENTRY + 1}
         ) bounded_stages
       ) stage ON TRUE`;
const validSleep = `n.wake_time > n.bedtime AND n.wake_time <= CURRENT_TIMESTAMP
         AND EXTRACT(EPOCH FROM (n.wake_time - n.bedtime)) <= 86400
         AND COALESCE(n.time_asleep_in_seconds, n.duration_in_seconds) BETWEEN 1 AND 86400`;
const sleepOrder =
  'n.entry_date, n.source, sleep_seconds DESC, n.bedtime, n.id';

/** Find the newest complete HealthKit day before loading its stages and wrist samples. */
export async function getLatestAppleHealthObservations(
  userId: string,
  start: string,
  end: string
) {
  return withClient({ targetUserId: userId }, async (client) => {
    const { rows } = await client.query<SleepRow & { samples: unknown }>(
      `WITH latest AS (
         SELECT n.entry_date
         FROM sleep_entries n
         WHERE n.user_id = $1 AND n.entry_date BETWEEN $2::date AND $3::date
           AND LOWER(n.source) = 'healthkit' AND ${validSleep}
           -- Shorter anchors round to zero minutes. Keep small fragments in the outer query.
           AND COALESCE(n.time_asleep_in_seconds, n.duration_in_seconds) >= 30
           AND n.wake_time - n.bedtime >= INTERVAL '30 seconds'
         ORDER BY n.entry_date DESC
         LIMIT 1
       )
       ${sleepColumns}, wrist.samples
       FROM latest
       JOIN sleep_entries n ON n.entry_date = latest.entry_date AND n.user_id = $1
       ${sleepStages}
       LEFT JOIN health_metric_samples wrist
         ON wrist.user_id = n.user_id AND wrist.entry_date = n.entry_date
           AND wrist.metric = 'skin_temperature' AND wrist.source_provider = 'healthkit'
       WHERE LOWER(n.source) = 'healthkit' AND ${validSleep}
       ORDER BY ${sleepOrder}`,
      [userId, start, end]
    );
    const first = rows[0];
    return first ? prepareRecoveryV4Nights(rows, [first]) : [];
  });
}

/**
 * Read the main night per day and provider using the regular request RLS
 * context. Night-specific respiratory rate and oxygen come from its anchor
 * sleep entry. Previous-day HealthKit and Health Connect averages stay separate
 * from the night.
 */
export async function getRecoveryV4Nights(
  userId: string,
  start: string,
  end: string
): Promise<RecoveryV4NightObservation[]> {
  return withClient({ targetUserId: userId }, async (client) => {
    const { rows } = await client.query<SleepRow>(
      `${sleepColumns}
       FROM sleep_entries n
       ${sleepStages}
       WHERE n.user_id = $1 AND n.entry_date BETWEEN $2::date AND $3::date
         AND ${validSleep}
       ORDER BY ${sleepOrder}`,
      [userId, start, end]
    );
    if (!rows.length) return [];

    const temperatures = await client.query<{
      date: string;
      source_provider: string;
      samples: unknown;
    }>(
      `SELECT entry_date AS date, source_provider, samples
       FROM health_metric_samples
       WHERE user_id = $1 AND entry_date BETWEEN $2::date - 1 AND $3::date + 1
         AND metric = 'skin_temperature'
         AND LOWER(source_provider) IN ('healthkit', 'google health', 'health_connect', 'health connect')`,
      [userId, start, end]
    );
    const dailyVitals = rows.some((row) =>
      DAILY_VITAL_SOURCES.has(row.source.toLowerCase())
    )
      ? (
          await client.query<DailyVitalRow>(
            `SELECT cm.entry_date::text AS date, cm.source, cc.name, cm.value
       FROM custom_measurements cm
       JOIN custom_categories cc ON cc.id = cm.category_id AND cc.user_id = cm.user_id
       WHERE cm.user_id = $1
         AND cm.entry_date BETWEEN $2::date - 1 AND $3::date - 1
         AND LOWER(cm.source) IN ('healthkit', 'health connect')
         AND (cm.entry_hour IS NULL OR cm.entry_hour = 0)
         AND cc.frequency = 'Daily' AND cc.data_type = 'numeric'
         AND (
           (cc.name = 'respiratory_rate_avg' AND cc.measurement_type = 'breaths/min')
           OR (cc.name = 'blood_oxygen_saturation_avg' AND cc.measurement_type = 'percent')
         )`,
            [userId, start, end]
          )
        ).rows
      : [];
    const nights = prepareRecoveryV4Nights(
      rows,
      temperatures.rows,
      dailyVitals
    );
    // Match manual check-ins against the selected wake, after separating naps.
    const { rows: checkIns } = await client.query<MorningCheckIn>(
      `SELECT mood.mood, mood.energy, mood.focus
       FROM UNNEST($2::date[], $3::timestamptz[])
         WITH ORDINALITY AS night(entry_date, wake_time, position)
       CROSS JOIN LATERAL (
         SELECT
           (ARRAY_AGG(mood_value ORDER BY entry_timestamp DESC, id DESC)
              FILTER (WHERE mood_value IS NOT NULL))[1] AS mood,
           (ARRAY_AGG(energy_value ORDER BY entry_timestamp DESC, id DESC)
              FILTER (WHERE energy_value IS NOT NULL))[1] AS energy,
           (ARRAY_AGG(focus_value ORDER BY entry_timestamp DESC, id DESC)
              FILTER (WHERE focus_value IS NOT NULL))[1] AS focus
         FROM mood_entries
         WHERE user_id = $1 AND entry_date = night.entry_date AND source = 'manual'
           AND entry_timestamp BETWEEN night.wake_time AND LEAST(
             CURRENT_TIMESTAMP, night.wake_time + INTERVAL '90 minutes'
           )
       ) mood
       ORDER BY night.position`,
      [
        userId,
        nights.map(({ date }) => date),
        nights.map(({ wakeAt }) => wakeAt),
      ]
    );
    return nights.map((night, index) => ({ ...night, ...checkIns[index] }));
  });
}
