import {
  addDays,
  buildWorkoutHeartRateSeries,
  classifyActivitySport,
  ownZone2Range,
  startOfWeek,
  todayInZone,
  zone2Percents,
  zone2TimeOfRun,
  type GpsTrackPoint,
  type HealthMetricSamples,
  type RunZone2Time,
  type TimedLap,
  type WeekStart,
  type Zone2TrendResponse,
} from '@workspace/shared';
import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import heartRateZoneService from './heartRateZoneService.js';

interface RunRow {
  id: string;
  exercise_name: string | null;
  category: string | null;
  notes: string | null;
  /** YYYY-MM-DD. */
  entry_day: string;
  entry_time: string | null;
  record_timezone: string | null;
  duration_minutes: string | number | null;
  provider_name: string | null;
  detail_data: unknown;
  laps: TimedLap[];
  /**
   * The entry's own calorie link, shared by both entries of a linked workout.
   * Entries without one, such as two logged runs of a repeated preset, are
   * separate runs.
   */
  link_id: string | null;
}

/** Runs whose track or samples are loaded per query. */
const BATCH_SIZE = 25;

/**
 * How much of each week's running was in, above and below heart rate zone 2,
 * over the running laps of runs with labelled laps. Heart rate comes from the
 * run's track, else from the day's stored samples, as on the run itself.
 */
async function getZone2Trend(
  targetUserId: string,
  weeks: number,
  weekStartsOn: WeekStart
): Promise<Zone2TrendResponse> {
  const [timezone, resolved] = await Promise.all([
    loadUserTimezone(targetUserId),
    heartRateZoneService.resolveZonesForUser(targetUserId),
  ]);
  const today = todayInZone(timezone);
  const firstWeek = addDays(startOfWeek(today, weekStartsOn), -7 * (weeks - 1));
  const totals = new Map<string, RunZone2Time & { runs: number }>();
  for (let i = 0; i < weeks; i++) {
    totals.set(addDays(firstWeek, 7 * i), {
      inZoneMs: 0,
      aboveMs: 0,
      belowMs: 0,
      runs: 0,
    });
  }

  const range = ownZone2Range(resolved);
  if (range) {
    const client: PoolClient = await getClient(targetUserId);
    try {
      const result = await client.query<RunRow>(
        `SELECT ee.id, ee.exercise_name, ee.category, ee.notes,
                to_char(ee.entry_date, 'YYYY-MM-DD') AS entry_day,
                ee.entry_time::text AS entry_time, ee.record_timezone,
                ee.duration_minutes, d.provider_name, d.detail_data, l.laps,
                ee.calorie_link_id AS link_id
         FROM public.exercise_entries ee
         JOIN LATERAL (
           SELECT jsonb_agg(jsonb_build_object(
                    'lap_type', lap_type,
                    'start_time', start_time,
                    'end_time', end_time)) AS laps
           FROM public.exercise_entry_laps
           WHERE exercise_entry_id = ee.id
           HAVING COUNT(*) = COUNT(lap_type)
              AND COUNT(*) FILTER (WHERE lap_type = 'active') > 0
         ) l ON TRUE
         LEFT JOIN LATERAL (
           SELECT provider_name, detail_data
           FROM public.exercise_entry_activity_details
           WHERE exercise_entry_id = ee.id
           ORDER BY CASE WHEN detail_type LIKE '%activity_data%' THEN 0 ELSE 1 END
           LIMIT 1
         ) d ON TRUE
         WHERE ee.user_id = $1
           AND ee.entry_date >= $2::date AND ee.entry_date <= $3::date`,
        [targetUserId, firstWeek, today]
      );
      const runs = result.rows.filter(
        (row) =>
          classifyActivitySport({
            exerciseName: row.exercise_name,
            category: row.category,
            notes: row.notes,
            providerName: row.provider_name,
            detailData: row.detail_data,
          }).sport === 'running'
      );

      const linked = new Set<string>();
      for (let i = 0; i < runs.length; i += BATCH_SIZE) {
        const batch = runs.slice(i, i + BATCH_SIZE);
        const tracks = await client.query<{
          exercise_entry_id: string;
          points: GpsTrackPoint[] | null;
        }>(
          `SELECT exercise_entry_id, points
           FROM public.exercise_entry_gps_points
           WHERE exercise_entry_id = ANY($1::uuid[])`,
          [batch.map((run) => run.id)]
        );
        const seriesById = new Map(
          tracks.rows.map((track) => [
            track.exercise_entry_id,
            (track.points ?? []).flatMap((point) =>
              point.hr
                ? [{ timestamp: Date.parse(point.t), bpm: point.hr }]
                : []
            ),
          ])
        );
        // A track with too little heart rate does not measure the run, so the
        // day's samples are tried next, as on the run itself.
        const times = new Map<string, RunZone2Time | null>();
        const withoutTrack = batch.filter((run) => {
          const track = seriesById.get(run.id) ?? [];
          const time = track.length
            ? zone2TimeOfRun(run.laps, track, resolved)
            : null;
          times.set(run.id, time);
          return time === null;
        });
        // Two days either side as well: samples are filed under the day of the
        // profile zone, and the record's zone can be up to 25 hours away.
        const daysAround = (day: string) => [
          addDays(day, -2),
          addDays(day, -1),
          day,
          addDays(day, 1),
          addDays(day, 2),
        ];
        const days = [
          ...new Set(withoutTrack.flatMap((run) => daysAround(run.entry_day))),
        ];
        const samples =
          days.length > 0
            ? await client.query<HealthMetricSamples & { sample_day: string }>(
                `SELECT metric, samples,
                        to_char(entry_date, 'YYYY-MM-DD') AS sample_day
                 FROM public.health_metric_samples
                 WHERE user_id = $1 AND metric = 'heart_rate'
                   AND entry_date = ANY($2::date[])`,
                [targetUserId, days]
              )
            : { rows: [] };
        for (const run of withoutTrack) {
          const near = daysAround(run.entry_day);
          const series = buildWorkoutHeartRateSeries(
            samples.rows.filter((row) => near.includes(row.sample_day)),
            run.id,
            {
              entry_date: run.entry_day,
              entry_time: run.entry_time,
              record_timezone: run.record_timezone,
              duration_minutes: Number(run.duration_minutes ?? 0),
            },
            timezone
          );
          times.set(run.id, zone2TimeOfRun(run.laps, series, resolved));
        }
        for (const run of batch) {
          const time = times.get(run.id) ?? null;
          const week = totals.get(startOfWeek(run.entry_day, weekStartsOn));
          if (!time || !week) continue;
          // Two entries of one linked workout are one run.
          if (run.link_id) {
            const key = `${run.link_id}|${run.entry_day}`;
            if (linked.has(key)) continue;
            linked.add(key);
          }
          week.inZoneMs += time.inZoneMs;
          week.aboveMs += time.aboveMs;
          week.belowMs += time.belowMs;
          week.runs++;
        }
      }
    } finally {
      client.release();
    }
  }

  return {
    range,
    weeks: [...totals].map(([weekStart, total]) => {
      const percents = zone2Percents(total);
      return {
        weekStart,
        runs: total.runs,
        inZonePercent: percents?.inZonePercent ?? null,
        abovePercent: percents?.abovePercent ?? null,
        belowPercent: percents?.belowPercent ?? null,
      };
    }),
  };
}

export default { getZone2Trend };
