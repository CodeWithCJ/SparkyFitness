import { tool } from 'ai';
import { utcToLocalDateTimeInput } from '@workspace/shared';
import { log } from '../../config/logging.js';
import { actorUserIdFor } from '../../db/poolManager.js';
import activitySamplesService, {
  bucketSamples,
  summarizeSamples,
  type ActivitySamples,
  type SampleSource,
} from '../../services/activitySamplesService.js';
import preferenceService from '../../services/preferenceService.js';
import { normalizeDayKeywords } from './dates.js';
import { ERRORS, formatZodError, toolError } from './errors.js';
import { dayString, formatList } from './formatting.js';
import {
  activitySamplesInput,
  activitySamplesSchema,
} from './schemas/activitySamples.js';
import {
  CHARACTER_LIMIT,
  NOTE_PREVIEW_LIMIT,
  truncateIfNeeded,
} from './truncation.js';
import { KM_TO_MILES } from './unitConversion.js';

type SpeedUnit = 'km/h' | 'mph';

// Row lengths to widen to, in minutes, when a long activity would not fit.
const WIDER_INTERVALS = [2, 5, 10, 15, 30, 60];

// The entry name is free text of any length. Shorten it so a long name cannot
// take the response budget from the rows.
function entryName(name: string | null, fallback: string): string {
  if (name === null) return fallback;
  return name.length > NOTE_PREVIEW_LIMIT
    ? `${name.slice(0, NOTE_PREVIEW_LIMIT)}… (truncated)`
    : name;
}

function formatSpeed(mps: number | null, unit: SpeedUnit): string {
  if (mps === null) return '-';
  const kmh = mps * 3.6;
  return (unit === 'mph' ? kmh * KM_TO_MILES : kmh).toFixed(1);
}

const formatHeartRate = (bpm: number | null): string =>
  bpm === null ? '-' : String(Math.round(bpm));

const SOURCE_LABELS: Record<SampleSource, string> = {
  stored_trackpoints: 'stored trackpoints',
  activity_file: 'synced activity file',
  health_samples:
    "background heart rate samples from the day, not the activity's own recording",
};

function sourceLine(
  source: string | null,
  heartRate: SampleSource | null,
  speed: SampleSource | null
): string {
  const where =
    heartRate && speed && heartRate !== speed
      ? `heart rate from ${SOURCE_LABELS[heartRate]}; speed from ${SOURCE_LABELS[speed]}`
      : SOURCE_LABELS[(heartRate ?? speed)!];
  return `- Source: ${source ?? 'unknown'} (${where})`;
}

const CAPPED_READ_NOTE =
  'the logged duration is over 24 hours, but background heart rate was only looked for as if it were 24 hours, so later readings may be missing.';

function renderActivity(
  {
    entry,
    heart_rate_source,
    speed_source,
    heart_rate_capped,
    samples,
  }: ActivitySamples,
  interval: number,
  unit: SpeedUnit,
  tz: string,
  widenedFrom: number | null
): string {
  const stats = summarizeSamples(samples);
  const startMs = samples[0]!.timestampMs;
  const seconds = Math.round(
    (samples[samples.length - 1]!.timestampMs - startMs) / 1000
  );
  const start = utcToLocalDateTimeInput(
    new Date(startMs).toISOString(),
    tz
  ).replace('T', ' ');

  const lines = [
    `# Activity samples: ${entryName(entry.exercise_name, 'Exercise')} (${dayString(entry.entry_date)})`,
    '',
    `- Entry ID: ${entry.id}`,
    sourceLine(entry.source, heart_rate_source, speed_source),
    `- First sample: ${start} (${tz})`,
    `- Sampled span: ${Math.floor(seconds / 60)} min ${seconds % 60} s, ${stats.sample_count} samples`,
    `- Heart rate: avg ${formatHeartRate(stats.avg_hr)}, max ${formatHeartRate(stats.max_hr)} bpm`,
    ...(heart_rate_capped ? [`- Note: ${CAPPED_READ_NOTE}`] : []),
    speed_source === null && heart_rate_source === 'health_samples'
      ? '- Speed: none (background samples carry heart rate only)'
      : `- Speed: avg ${formatSpeed(stats.avg_speed_mps, unit)}, max ${formatSpeed(stats.max_speed_mps, unit)} ${unit}`,
    '',
    ...(widenedFrom === null
      ? []
      : [
          `Rows widened from ${widenedFrom} to ${interval} minutes to fit the response limit.`,
        ]),
    `Rows of ${interval} min from the first sample (minutes with no samples are left out).`,
    `from minute | avg HR | max HR | avg speed (${unit}) | samples`,
    ...bucketSamples(samples, interval).map(
      (b) =>
        `${b.start_minute} | ${formatHeartRate(b.avg_hr)} | ${formatHeartRate(b.max_hr)} | ${formatSpeed(b.avg_speed_mps, unit)} | ${b.sample_count}`
    ),
  ];
  return lines.join('\n');
}

function formatActivity(
  activity: ActivitySamples,
  requestedInterval: number,
  unit: SpeedUnit,
  tz: string
): string {
  let text = renderActivity(activity, requestedInterval, unit, tz, null);
  for (const wider of WIDER_INTERVALS) {
    if (text.length <= CHARACTER_LIMIT) break;
    if (wider <= requestedInterval) continue;
    text = renderActivity(activity, wider, unit, tz, requestedInterval);
  }
  // Hour-long rows still overflow only when samples fall in more than about
  // 200 separate hours; cut the trailing rows then.
  return truncateIfNeeded(
    text,
    'Later rows were left out; the summary above covers the whole activity.',
    'full',
    true
  );
}

export function buildActivitySamplesTools(userId: string, tz: string) {
  return {
    sparky_get_activity_samples: tool({
      description: `Heart rate and speed over time within one recorded activity (e.g. a run, ride or treadmill session), for questions about pacing, intervals, drift or recovery. Returns the overall average and maximum, then one row per interval_minutes (default 1) of elapsed time. Read-only. Speed is in km/h or mph, following the user's distance unit.

Identify the activity by exercise_entry_id (from the exercise diary), or by date plus an optional exercise_name filter. If several activities that day have samples, they are listed so you can call again with one entry id. Samples come from the activity's own recording (stored trackpoints, or a Garmin or FIT activity file), else from the day's background heart rate samples tagged with the workout or inside its logged start time and duration (heart rate only, no speed). The result names the source of each. On a date, activities with their own recording are preferred over ones matched only by background samples.`,
      inputSchema: activitySamplesInput,
      execute: async (rawArgs) => {
        const parsed = activitySamplesSchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) return formatZodError(parsed.error);
        const args = parsed.data;
        try {
          const lookup = await activitySamplesService.getActivitySamples(
            userId,
            args,
            tz
          );
          if (lookup.kind === 'not_found') {
            return args.exercise_entry_id
              ? ERRORS.NOT_FOUND('Exercise entry', args.exercise_entry_id)
              : toolError(
                  'NOT_FOUND',
                  `No activity with heart rate or speed samples on ${args.date}${args.exercise_name ? ` matching "${args.exercise_name}"` : ''}.${lookup.heart_rate_capped ? ` For at least one activity, ${CAPPED_READ_NOTE}` : ''}`,
                  'Check the exercise diary for that day.'
                );
          }
          if (lookup.kind === 'ambiguous') {
            return formatList(
              lookup.candidates,
              lookup.background_only
                ? 'Several activities have background heart rate samples in their time window. Call again with one exercise_entry_id'
                : 'Several activities have samples. Call again with one exercise_entry_id',
              (c) =>
                `**${entryName(c.exercise_name, 'Exercise')}** (${dayString(c.entry_date)}${c.entry_time ? ` ${c.entry_time.slice(0, 5)}` : ''}), ${Math.round(Number(c.duration_minutes ?? 0))} min, ${c.source ?? 'unknown'}\n  ID: ${c.id}`
            );
          }
          const { activity } = lookup;
          if (activity.samples.length === 0) {
            const { entry } = activity;
            const untimed =
              !entry.entry_time || typeof entry.duration_minutes !== 'number';
            return `${entryName(entry.exercise_name, 'This exercise entry')} has no heart rate or speed samples.${untimed ? ' It has no start time or duration, so only background samples tagged with it could be used.' : ''}${activity.heart_rate_capped ? ` Note: ${CAPPED_READ_NOTE}` : ''}`;
          }
          const prefs = await preferenceService.getUserPreferences(
            actorUserIdFor(userId),
            userId
          );
          return formatActivity(
            activity,
            args.interval_minutes ?? 1,
            prefs.default_distance_unit === 'miles' ? 'mph' : 'km/h',
            tz
          );
        } catch (error) {
          log('error', '[Activity Samples Tool] Error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),
  };
}
