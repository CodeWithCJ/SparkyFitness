import { tool } from 'ai';
import { utcToLocalDateTimeInput } from '@workspace/shared';
import { log } from '../../config/logging.js';
import { actorUserIdFor } from '../../db/poolManager.js';
import activitySamplesService, {
  bucketSamples,
  summarizeSamples,
  type ActivitySamples,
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

function renderActivity(
  { entry, sample_source, samples }: ActivitySamples,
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
    `- Source: ${entry.source ?? 'unknown'} (${sample_source === 'activity_file' ? 'synced activity file' : 'stored trackpoints'})`,
    `- First sample: ${start} (${tz})`,
    `- Sampled span: ${Math.floor(seconds / 60)} min ${seconds % 60} s, ${stats.sample_count} samples`,
    `- Heart rate: avg ${formatHeartRate(stats.avg_hr)}, max ${formatHeartRate(stats.max_hr)} bpm`,
    `- Speed: avg ${formatSpeed(stats.avg_speed_mps, unit)}, max ${formatSpeed(stats.max_speed_mps, unit)} ${unit}`,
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

Identify the activity by exercise_entry_id (from the exercise diary), or by date plus an optional exercise_name filter. If several activities that day have samples, they are listed so you can call again with one entry id. Only activities synced with per-sample data (stored trackpoints, or a Garmin or FIT activity file) have anything to return.`,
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
            args
          );
          if (lookup.kind === 'not_found') {
            return args.exercise_entry_id
              ? ERRORS.NOT_FOUND('Exercise entry', args.exercise_entry_id)
              : toolError(
                  'NOT_FOUND',
                  `No activity with heart rate or speed samples on ${args.date}${args.exercise_name ? ` matching "${args.exercise_name}"` : ''}.`,
                  'Check the exercise diary for that day.'
                );
          }
          if (lookup.kind === 'ambiguous') {
            return formatList(
              lookup.candidates,
              'Several activities have samples. Call again with one exercise_entry_id',
              (c) =>
                `**${c.exercise_name ?? 'Exercise'}** (${dayString(c.entry_date)}${c.entry_time ? ` ${c.entry_time.slice(0, 5)}` : ''}), ${Math.round(Number(c.duration_minutes ?? 0))} min, ${c.source ?? 'unknown'}\n  ID: ${c.id}`
            );
          }
          const { activity } = lookup;
          if (activity.samples.length === 0) {
            return `${entryName(activity.entry.exercise_name, 'This exercise entry')} has no heart rate or speed samples.`;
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
