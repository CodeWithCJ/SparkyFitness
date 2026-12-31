import { tool } from 'ai';
import {
  addDays,
  instantForDay,
  todayInZone,
  utcOffsetMinutesFromIsoString,
  BUILT_IN_MOODS,
  chatScoreToMoodValue,
  moodValueToChatScore,
  instantHourMinute,
  immunizationDueStatus,
  immunizationsWithOpenDueDates,
  normalizeVaccineName,
  resolveRecordZone,
  isRawSeriesValue,
  type RawSeriesCategoryLike,
  type RecordZone,
  isBloodPressureInFuture,
  sleepScoreOf,
  isUserOriginatedSource,
} from '@workspace/shared';
import { log } from '../../config/logging.js';
import measurementService from '../../services/measurementService.js';
import { CustomCategoryExistsError } from '../../utils/errors.js';
import preferenceService from '../../services/preferenceService.js';
import moodRepository, {
  hasMoodContent,
  type MoodEntryRow,
} from '../../models/moodRepository.js';
import fastingRepository, {
  type FastUpdate,
} from '../../models/fastingRepository.js';
import fastingAutoCalculationService from '../../services/fastingAutoCalculationService.js';
import sleepRepository from '../../models/sleepRepository.js';
import * as oralCareService from '../../services/oralCareService.js';
import * as bloodPressureService from '../../services/bloodPressureService.js';
import {
  latestImmunizationDays,
  listImmunizations,
} from '../../models/immunizationRepository.js';
import { ERRORS } from './errors.js';
import { formatActionZodError } from './crossActionKeys.js';
import {
  formatConfirmation,
  formatJsonResult,
  roundNutrient,
  formatList,
  formatSuccess,
} from './formatting.js';
import {
  CHARACTER_LIMIT,
  NOTE_PREVIEW_LIMIT,
  truncateIfNeeded,
  truncateNote,
} from './truncation.js';
import { convertWeight, convertMeasurement } from './unitConversion.js';
import {
  BIOMETRIC_METRICS,
  manageCheckinSchema,
  manageCheckinInput,
  type ManageCheckinInput,
} from './schemas/checkin.js';
import { actorUserIdFor } from '../../db/poolManager.js';
import {
  VALID_ACTIONS,
  formatLocalDateTime,
  normalizeCheckinArgs,
  resolveFastStatus,
  FUTURE_SLACK_MS,
  resolveFastingWindow,
  resolveSleepTimes,
  toStoredBiometrics,
} from './checkinArgs.js';

interface BiometricsRow {
  entry_date: string;
  weight?: number | string | null;
  height?: number | string | null;
  neck?: number | string | null;
  waist?: number | string | null;
  hips?: number | string | null;
  steps?: number | null;
  body_fat_percentage?: number | string | null;
  [key: string]: unknown;
}

interface CustomCategoryRow {
  is_archived?: boolean;
  id: string;
  name: string;
  measurement_type: string;
  created_at?: string | Date;
}

interface SleepEntryRow {
  created_at: string | Date;
  duration_in_seconds?: number;
  bedtime?: string | null;
  wake_time?: string | null;
  source?: string;
  sleep_score?: number | null;
  sparky_sleep_score?: number | null;
  record_timezone?: string | null;
  record_utc_offset_minutes?: number | null;
  [key: string]: unknown;
}

interface FastingLogRow {
  id: string;
  start_time?: string | null;
  end_time?: string | null;
  status?: string;
  fasting_type?: string | null;
  duration_minutes?: number | null;
  [key: string]: unknown;
}

interface CustomMeasurementEntryRow {
  id: string;
  custom_categories?: {
    name?: string;
    display_name?: string | null;
    measurement_type?: string;
  } | null;
  value?: string | number | null;
  notes?: string;
  source?: string | null;
  entry_date?: string;
  created_at?: string | Date;
  [key: string]: unknown;
}

/** How many vaccines `list_immunizations` returns before it says it was cut off. */
const LIST_IMMUNIZATIONS_LIMIT = 200;

// Optional inputs and nullable DB columns are treated alike: absent.
function isSet<T>(value: T | null | undefined): value is T {
  return value !== null && value !== undefined;
}

function formatMoodRatings(
  energy?: number | null,
  focus?: number | null
): string {
  let out = '';
  if (isSet(energy)) out += `, energy ${energy}/5`;
  if (isSet(focus)) out += `, focus ${focus}/5`;
  return out;
}

function formatClock(ts: Date | string, tz: string): string {
  const { hour, minute } = instantHourMinute(ts, tz);
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

// Integrations store whole-day series as one text metric (Garmin's "Raw Stress
// Data" is ~20 KB a day, measurement type "JSON"; the shared isRawSeriesValue
// recognises them). Only charts use them; in a tool result they crowd out
// everything else, so they are left out.
const RAW_SERIES_PLACEHOLDER = '(raw data series, not shown)';

// A custom metric value as the model should see it: raw series left out, long
// decimals rounded, long text cut short.
function formatCustomValue(
  value: unknown,
  category?: RawSeriesCategoryLike | null
): string {
  if (!isSet(value)) return '';
  if (isRawSeriesValue(value, category)) return RAW_SERIES_PLACEHOLDER;
  const text = String(value).trim();
  if (/^-?\d+\.\d{3,}$/.test(text)) {
    const rounded = Math.round(Number(text) * 100) / 100;
    if (Number.isFinite(rounded)) return String(rounded);
  }
  if (text.length > NOTE_PREVIEW_LIMIT) {
    return `${text.slice(0, NOTE_PREVIEW_LIMIT)}… (truncated)`;
  }
  return text;
}

// The zone a time was shown in, for a line whose zone is not the profile's:
// the IANA name, else the fixed offset as UTC+HH:MM.
function zoneLabel(zone: RecordZone): string {
  if (zone.kind === 'tz') return zone.tz;
  const sign = zone.minutes < 0 ? '-' : '+';
  const abs = Math.abs(zone.minutes);
  return `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

// Unit suffix for a custom metric; categories without a real unit store "N/A".
function customUnit(measurementType?: string): string {
  if (!measurementType) return '';
  const unit = measurementType.trim();
  // 'unit' is what create_category stores when no unit was given.
  if (!unit || ['N/A', 'JSON', 'UNIT'].includes(unit.toUpperCase())) return '';
  return ` ${unit}`;
}

// `<score>/10<ratings><tags>` followed by ` — notes` when there are notes. The
// score is omitted for a check-in with no mood, so the ratings' leading ", " is
// dropped. Each part carries its own leading space, so any may be absent.
function formatCheckinDetail(row: MoodEntryRow): string {
  const score =
    row.mood_value === null ? '' : `${moodValueToChatScore(row.mood_value)}/10`;
  const body =
    `${score}${formatMoodRatings(row.energy_value, row.focus_value)}${formatMoodTags(row.mood_tags)}`
      .replace(/^, /, '')
      .trim();
  return `${body ? ' ' + body : ''}${row.notes ? ' — ' + row.notes : ''}`;
}

function formatMoodTags(tags?: string[] | null): string {
  if (!tags || !tags.length) return '';
  const formatted = tags.map((t) => {
    const matched = BUILT_IN_MOODS.find(
      (m) => m.name.toLowerCase() === t.toLowerCase()
    );
    if (matched) {
      return `${matched.emoji} ${matched.displayName}`;
    }
    return t; // fallback if it is a custom tag or not found
  });
  return ` [${formatted.join(', ')}]`;
}

type BiometricMetric = (typeof BIOMETRIC_METRICS)[number];

// Where each metric lives on a check_in_measurements row (as returned by
// getBiometricsHistoryRows, which already converts weight and lengths), and
// whether the stored value is still in kg.
const BIOMETRIC_COLUMNS: Record<
  BiometricMetric,
  { column: string; storedKg?: boolean }
> = {
  weight: { column: 'weight' },
  height: { column: 'height' },
  neck: { column: 'neck' },
  waist: { column: 'waist' },
  hips: { column: 'hips' },
  steps: { column: 'steps' },
  body_fat: { column: 'body_fat_percentage' },
  muscle_mass: { column: 'muscle_mass_kg', storedKg: true },
  bone_mass: { column: 'bone_mass_kg', storedKg: true },
  body_water: { column: 'body_water_percentage' },
  bmr: { column: 'bmr' },
  resting_heart_rate: { column: 'resting_heart_rate' },
};

// Room for one day's custom values in get_biometrics_history: half the reply
// limit it is formatted with (the full profile), so a day fits whole next to
// the rest of the reply.
const CUSTOM_CHARS_PER_DAY = CHARACTER_LIMIT / 2;

// Two decimals with ties rounded up from the decimal form (1.005 -> 1.01).
function round2(value: number): number {
  return roundNutrient(value, 2);
}

// Custom values the person entered (in Sparky or by hand) as opposed to ones
// from a health app, device or import. The web, mobile and chat paths write
// 'manual'; a row without a source is treated the same way.
function isLoggedByPerson(row: { source?: string | null }): boolean {
  return (
    typeof row.source !== 'string' ||
    row.source.trim() === '' ||
    isUserOriginatedSource(row.source)
  );
}

// The distinct sources of the given rows, in first-seen order.
function sourceList(rows: { source?: string | null }[]): string {
  return [
    ...new Set(rows.map((row) => row.source?.trim() || 'no source')),
  ].join(', ');
}

function customLabel(row: CustomMeasurementEntryRow): string {
  const category = row.custom_categories;
  return category?.display_name?.trim() || category?.name?.trim() || 'Unknown';
}

type UserPreferences = Awaited<
  ReturnType<typeof preferenceService.getUserPreferences>
>;

// Biometrics rows converted into the user's preferred weight and length
// units, oldest-first. Used by get_biometrics_history and the report tools;
// pass prefs when the caller already read them.
export async function getBiometricsHistoryRows(
  userId: string,
  startDate?: string,
  endDate?: string,
  knownPrefs?: UserPreferences
): Promise<BiometricsRow[]> {
  const prefs =
    knownPrefs ??
    (await preferenceService.getUserPreferences(
      actorUserIdFor(userId),
      userId
    ));
  const wUnit = prefs.default_weight_unit || 'kg';
  const mUnit = prefs.default_measurement_unit || 'cm';

  const rows = await measurementService.getCheckInMeasurementsByDateRange(
    actorUserIdFor(userId),
    userId,
    startDate || '1970-01-01',
    endDate || '9999-12-31'
  );
  // The repository returns newest-first; MCP rendered oldest-first.
  return [...rows].reverse().map((row: BiometricsRow) => ({
    ...row,
    weight: isSet(row.weight)
      ? convertWeight(Number(row.weight), 'kg', wUnit)
      : null,
    height: isSet(row.height)
      ? convertMeasurement(Number(row.height), 'cm', mUnit)
      : null,
    neck: isSet(row.neck)
      ? convertMeasurement(Number(row.neck), 'cm', mUnit)
      : null,
    waist: isSet(row.waist)
      ? convertMeasurement(Number(row.waist), 'cm', mUnit)
      : null,
    hips: isSet(row.hips)
      ? convertMeasurement(Number(row.hips), 'cm', mUnit)
      : null,
    weight_unit: wUnit,
    measurement_unit: mUnit,
  }));
}

function formatFastLength(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return '';
  return `, ${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function describeFast(fast: FastingLogRow, tz: string): string {
  const zone: RecordZone = { kind: 'tz', tz };
  const type = fast.fasting_type ? ` (${fast.fasting_type})` : '';
  const end = fast.end_time
    ? ` → ${formatLocalDateTime(fast.end_time, zone)}`
    : '';
  return `${fast.status || 'ACTIVE'}${type}: ${fast.start_time ? formatLocalDateTime(fast.start_time, zone) : 'unknown start'}${end}${formatFastLength(fast.duration_minutes)}`;
}

export function buildCheckinTools(userId: string, tz: string) {
  return {
    sparky_manage_checkin: tool({
      description: `Health tracking: weight, steps, body measurements, mood (with optional energy and focus), sleep, fasting, custom metrics.

Actions ("?" = optional, always send the rest; entry_date is today unless the user names a day):
- log_biometrics(entry_date, weight?, steps?, height?, neck?, waist?, hips?, body_fat?, muscle_mass?, bone_mass?, body_water?, bmr?, weight_unit?:"kg"|"lbs", height_unit?:"cm"|"in", measurements_unit?:"cm"|"in")
- log_mood(entry_date?, mood_value?:1-10, energy_value?:1-5, focus_value?:1-5, notes?, mood_tags?) -- each call logs a NEW check-in (several per day are fine); every field is optional but at least one is required
- log_sleep(entry_date, duration_seconds?, sleep_score?:0-100, bedtime?, wake_time?, source?)
- log_fasting(start_time:ISO8601, end_time?, fasting_status?:"ACTIVE"|"COMPLETED"|"CANCELLED", fasting_type?) — an end_time with no status logs it as COMPLETED; ACTIVE cannot take an end_time, and COMPLETED requires one
- list_fasting(limit?:1-50, offset?) — saved fasts, newest first, with their IDs
- update_fasting(fast_id, start_time?, end_time?, fasting_status?:"COMPLETED"|"CANCELLED", fasting_type?) — changes a saved fast; an end_time ends one that is still active
- delete_fasting(fast_id) — deletes a fast; take fast_id from list_fasting. When automatic fasting is on, syncing can create a fast for the same period again from the food diary
- log_custom_metric(entry_date, category_name, value:string|number, unit?, notes?)
- create_category(category_name, unit?)
- list_categories()
- list_checkin_diary(entry_date?, include_custom?) — one day's check-ins; custom metric values from a health app, device or import (HealthKit, Health Connect, Garmin, ...) are counted but listed only with include_custom:true
- get_fasting_status() — returns the currently active fasting session if any
- get_biometrics_history(start_date?, end_date?, metrics?, include_custom?, limit?:1-366, offset?) — one row per day, newest first, with only the standard fields that have a value (weight, muscle_mass and bone_mass in weight_unit, lengths in measurement_unit) and updated_at, when that day's measurements were last written. metrics (e.g. ["weight","body_fat"]) keeps those fields and the days that have them. Custom metric values entered by hand are listed per day under custom unless metrics is set; values from a health app, device or import only with include_custom:true, which lists all custom values. Pages of 60 days by default: when has_more, call again with offset=next_offset
- get_custom_metrics_history(start_date?, end_date?, category_name?) — custom metric values by day, newest first; category_name keeps one metric (if several share that display name, the reply lists their stored names)
- get_oral_care_summary(start_date?, end_date?) — brushing per day against the daily goal, other oral care (flossing, mouthwash, ...) and the streak; defaults to the last 7 days. A brush logged in Sparky that a synced toothbrush also recorded counts once
- log_blood_pressure(systolic_mmhg, diastolic_mmhg, pulse_bpm?, arm?:"left"|"right", body_position?:"sitting"|"standing"|"lying"|"reclining", notes?, taken_at?:ISO8601, entry_date?) — one reading in mmHg, taken now unless taken_at (or entry_date, which uses noon) says otherwise
- get_blood_pressure_summary(start_date?, end_date?) — readings with their category, the average, morning and evening averages, the highest and lowest and a home average (first day left out, needs 5 days); defaults to the last 30 days. Information only, not a diagnosis: never diagnose, and suggest talking to a clinician about concerning readings
- list_immunizations(start_date?, end_date?) — the vaccines the person has had, newest first: name, date given, dose, lot, who gave it, next-due date and whether it is overdue or due soon; start_date/end_date limit by the day it was given`,
      inputSchema: manageCheckinInput,
      execute: async (rawArgs) => {
        const normalized = normalizeCheckinArgs(rawArgs, tz);

        const parsed = manageCheckinSchema.safeParse(normalized);
        if (!parsed.success) {
          return formatActionZodError(
            parsed.error,
            manageCheckinSchema,
            normalized.action,
            tz
          );
        }
        const args: ManageCheckinInput = parsed.data;
        try {
          switch (args.action) {
            case 'log_biometrics': {
              const prefs = await preferenceService.getUserPreferences(
                actorUserIdFor(userId),
                userId
              );
              const { measurements, wUnit, mUnit, hUnit } = toStoredBiometrics(
                args,
                prefs
              );

              await measurementService.upsertCheckInMeasurements(
                userId,
                actorUserIdFor(userId),
                args.entry_date,
                measurements
              );

              const parts: string[] = [];
              if (isSet(args.weight))
                parts.push(`weight: ${args.weight}${wUnit}`);
              if (isSet(args.steps)) parts.push(`steps: ${args.steps}`);
              if (isSet(args.height))
                parts.push(`height: ${args.height}${hUnit}`);
              if (isSet(args.body_fat))
                parts.push(`body fat: ${args.body_fat}%`);
              if (isSet(args.neck)) parts.push(`neck: ${args.neck}${mUnit}`);
              if (isSet(args.waist)) parts.push(`waist: ${args.waist}${mUnit}`);
              if (isSet(args.hips)) parts.push(`hips: ${args.hips}${mUnit}`);
              if (isSet(args.muscle_mass))
                parts.push(`muscle mass: ${args.muscle_mass}${wUnit}`);
              if (isSet(args.bone_mass))
                parts.push(`bone mass: ${args.bone_mass}${wUnit}`);
              if (isSet(args.body_water))
                parts.push(`body water: ${args.body_water}%`);
              if (isSet(args.bmr)) parts.push(`bmr: ${args.bmr}kcal`);
              const summary =
                parts.length > 0 ? parts.join(', ') : 'no changes';
              return formatConfirmation(
                `Biometrics logged for ${args.entry_date} (${summary}).`
              );
            }

            case 'log_custom_metric': {
              const categories = await measurementService.getCustomCategories(
                actorUserIdFor(userId),
                userId
              );
              const category = categories.find(
                (cat: CustomCategoryRow) =>
                  !cat.is_archived &&
                  String(cat.name).toLowerCase() ===
                    args.category_name.toLowerCase()
              );
              if (!category) {
                return ERRORS.VALIDATION(
                  `Category "${args.category_name}" not found. Create it first using the create_category action.`
                );
              }
              await measurementService.upsertCustomMeasurementEntry(
                userId,
                actorUserIdFor(userId),
                {
                  category_id: category.id,
                  value: String(args.value),
                  entry_date: args.entry_date,
                  notes: args.notes,
                }
              );
              return formatConfirmation(
                `Custom metric "${args.category_name}" logged: ${args.value}${args.unit ? ' ' + args.unit : ''} on ${args.entry_date}.`
              );
            }

            case 'list_categories': {
              const rows = await measurementService.getCustomCategories(
                actorUserIdFor(userId),
                userId
              );
              interface MappedCategoryRow {
                id: string;
                category_name: string;
                measurement_type: string;
                created_at?: string | Date;
              }
              const categories = rows
                .filter((cat: CustomCategoryRow) => !cat.is_archived)
                .map((row: CustomCategoryRow) => ({
                  id: row.id,
                  category_name: row.name,
                  measurement_type: row.measurement_type,
                  created_at: row.created_at,
                }))
                .sort((a: MappedCategoryRow, b: MappedCategoryRow) =>
                  String(a.category_name).localeCompare(String(b.category_name))
                );
              return formatList(
                categories,
                'Custom Measurement Categories',
                (c: MappedCategoryRow) =>
                  `**${c.category_name}**\n  ID: ${c.id}`
              );
            }

            case 'create_category': {
              await measurementService.createCustomCategory(
                userId,
                actorUserIdFor(userId),
                {
                  name: args.category_name,
                  measurement_type: args.unit || 'unit',
                  data_type: args.data_type || 'numeric',
                  frequency: 'Daily',
                }
              );
              return formatConfirmation(
                `Category "${args.category_name}" created${args.unit ? ` with measurement type "${args.unit}"` : ''}.`
              );
            }

            case 'log_mood': {
              const checkin = {
                // The tool speaks in 1-10; the column holds 10-100.
                moodValue:
                  args.mood_value === undefined
                    ? null
                    : chatScoreToMoodValue(args.mood_value),
                notes: args.notes?.trim() || null,
                moodTags: args.mood_tags || null,
                energyValue: args.energy_value,
                focusValue: args.focus_value,
              };
              if (!hasMoodContent(checkin)) {
                return ERRORS.VALIDATION(
                  'A check-in needs at least one of mood, energy, focus, notes or tags.'
                );
              }
              const row = await moodRepository.createCheckin(userId, {
                ...checkin,
                entryDate: args.entry_date,
                // Now for today; local noon for another day, so the time
                // stays on the day it was logged for.
                entryTimestamp: instantForDay(args.entry_date, tz),
              });
              return formatConfirmation(
                `Check-in logged for ${args.entry_date} at ${formatClock(row.entry_timestamp, tz)}:${formatCheckinDetail(row)}.`
              );
            }

            case 'log_fasting': {
              const fastWindow = resolveFastingWindow(
                args.start_time,
                args.end_time,
                tz
              );
              if ('error' in fastWindow) {
                return ERRORS.VALIDATION(fastWindow.error);
              }
              const { start, end, durationMinutes } = fastWindow;
              const status =
                args.fasting_status ?? (end ? 'COMPLETED' : 'ACTIVE');
              if (status === 'ACTIVE' && end !== null) {
                return ERRORS.VALIDATION(
                  'An active fast cannot have an end_time. Omit fasting_status or set it to COMPLETED.'
                );
              }
              if (status === 'COMPLETED' && end === null) {
                return ERRORS.VALIDATION('A completed fast needs an end_time.');
              }
              if (
                status === 'COMPLETED' &&
                end !== null &&
                durationMinutes !== null
              ) {
                // Saved like a past fast added in the app (POST /fasting/manual).
                const saved = await fastingRepository.createManualFast(userId, {
                  startTime: start,
                  endTime: end,
                  targetEndTime: null,
                  durationMinutes,
                  fastingType: args.fasting_type || 'Custom',
                });
                if (!saved) {
                  return ERRORS.VALIDATION(
                    'This fast overlaps another fast. Find it with list_fasting and change it with update_fasting instead.'
                  );
                }
              } else if (status === 'CANCELLED') {
                // The row starts out active, so both writes go together.
                await fastingRepository.withUserLock(userId, async (client) => {
                  const created = await fastingRepository.createFastingLog(
                    userId,
                    start,
                    null,
                    args.fasting_type || null,
                    null,
                    client
                  );
                  const updates: FastUpdate = { status };
                  if (end !== null) {
                    updates.end_time = end;
                    updates.duration_minutes = durationMinutes;
                  }
                  await fastingRepository.updateFast(
                    created.id,
                    userId,
                    updates,
                    client
                  );
                });
              } else {
                await fastingRepository.createFastingLog(
                  userId,
                  start,
                  null,
                  args.fasting_type || null
                );
              }
              return formatConfirmation(
                `Fasting window logged (${status})${args.fasting_type ? ' — ' + args.fasting_type : ''}${formatFastLength(durationMinutes)}.`
              );
            }

            case 'list_fasting': {
              const limit = args.limit ?? 20;
              const offset = args.offset ?? 0;
              // One extra row tells whether another page follows.
              const found: FastingLogRow[] =
                await fastingRepository.getFastingHistory(
                  userId,
                  limit + 1,
                  offset
                );
              if (found.length === 0) return 'No fasts found.';
              const lines = found
                .slice(0, limit)
                .map((fast) => `- ${describeFast(fast, tz)} [id: ${fast.id}]`);
              if (found.length > limit) {
                lines.push(
                  `\nMore fasts: call again with offset=${offset + limit}.`
                );
              }
              return `# Fasts\n\n${lines.join('\n')}`;
            }

            case 'update_fasting': {
              if (
                !args.start_time &&
                !args.end_time &&
                !args.fasting_status &&
                !args.fasting_type
              ) {
                return ERRORS.VALIDATION(
                  'Give at least one of start_time, end_time, fasting_status or fasting_type.'
                );
              }
              // One locked step, so the duration and the overlap check match
              // the times that are saved.
              return await fastingRepository.withUserLock(
                userId,
                async (client) => {
                  const fast = await fastingRepository.lockFast(
                    args.fast_id,
                    userId,
                    client
                  );
                  if (!fast) return ERRORS.NOT_FOUND('Fast', args.fast_id);
                  const updates: FastUpdate = {};
                  const status = resolveFastStatus(args, fast.status);
                  const editingTimes = Boolean(
                    args.start_time || args.end_time
                  );
                  if (editingTimes || fast.end_time) {
                    const fastWindow = resolveFastingWindow(
                      args.start_time || fast.start_time,
                      args.end_time || fast.end_time,
                      tz
                    );
                    if ('error' in fastWindow) {
                      // Cancelling or renaming a fast saved with bad times
                      // still works; completing it does not.
                      if (editingTimes || status === 'COMPLETED') {
                        return ERRORS.VALIDATION(fastWindow.error);
                      }
                    } else {
                      // With no end to compare it to, a start still ahead would leave a
                      // fast that cannot be ended yet.
                      if (
                        args.start_time &&
                        Date.parse(fastWindow.start) >
                          Date.now() + FUTURE_SLACK_MS
                      ) {
                        return ERRORS.VALIDATION(
                          'start_time cannot be in the future.'
                        );
                      }
                      if (args.start_time)
                        updates.start_time = fastWindow.start;
                      if (args.end_time) updates.end_time = fastWindow.end;
                      updates.duration_minutes = fastWindow.durationMinutes;
                    }
                  }
                  if (
                    status === 'COMPLETED' &&
                    !args.end_time &&
                    !fast.end_time
                  ) {
                    return ERRORS.VALIDATION(
                      'A completed fast needs an end_time.'
                    );
                  }
                  // A cancelled fast takes up no time, so bringing it back
                  // counts as moving it.
                  const restoring =
                    fast.status === 'CANCELLED' && status === 'COMPLETED';
                  if (
                    (editingTimes || restoring) &&
                    (status ?? fast.status) !== 'CANCELLED' &&
                    (await fastingRepository.hasOverlappingFast(
                      userId,
                      updates.start_time ?? fast.start_time,
                      updates.end_time ?? fast.end_time ?? 'infinity',
                      client,
                      args.fast_id
                    ))
                  ) {
                    return ERRORS.VALIDATION(
                      'These times overlap another fast. Find it with list_fasting.'
                    );
                  }
                  if (status) updates.status = status;
                  if (args.fasting_type)
                    updates.fasting_type = args.fasting_type;
                  const updated = await fastingRepository.updateFast(
                    args.fast_id,
                    userId,
                    updates,
                    client
                  );
                  return formatConfirmation(
                    `Fast updated: ${describeFast(updated, tz)}.`
                  );
                }
              );
            }

            case 'delete_fasting': {
              const deleted = await fastingRepository.deleteFastingLog(
                args.fast_id,
                userId
              );
              if (!deleted) return ERRORS.NOT_FOUND('Fast', args.fast_id);
              return formatConfirmation(
                `Fast deleted: ${describeFast(deleted, tz)}.`
              );
            }

            case 'log_sleep': {
              // An explicit ±HH:MM suffix on a caller-supplied timestamp is a
              // recording-zone claim worth stamping; generated defaults are
              // profile-tz wall clocks and stay unstamped (Z suffix → null).
              const recordUtcOffsetMinutes =
                utcOffsetMinutesFromIsoString(args.bedtime) ??
                utcOffsetMinutesFromIsoString(args.wake_time);

              const { bedtime, wakeTime, duration } = resolveSleepTimes(
                args,
                tz
              );

              await measurementService.processSleepEntry(
                userId,
                actorUserIdFor(userId),
                {
                  entry_date: args.entry_date,
                  bedtime,
                  wake_time: wakeTime,
                  duration_in_seconds: duration,
                  source: args.source || 'manual',
                  record_utc_offset_minutes:
                    recordUtcOffsetMinutes ?? undefined,
                }
              );

              const parts: string[] = [];
              if (isSet(args.duration_seconds)) {
                const hours = Math.floor(args.duration_seconds / 3600);
                const mins = Math.floor((args.duration_seconds % 3600) / 60);
                parts.push(`${hours}h ${mins}m`);
              }
              // args.sleep_score is accepted for schema parity but this
              // tool never passes it on (a typed score is not a device's), so
              // it must not be echoed in the confirmation either.
              if (args.source) parts.push(`source: ${args.source}`);
              const summary = parts.length > 0 ? parts.join(', ') : 'recorded';
              return formatConfirmation(
                `Sleep logged for ${args.entry_date} (${summary}).`
              );
            }

            case 'list_checkin_diary': {
              const date = args.entry_date || todayInZone(tz);
              const dateLabel = args.entry_date || 'today';

              // A daily diary must show only values measured on that day.
              // getCheckInMeasurements carries older values forward for web/mobile
              // editors, which would otherwise mislabel their source date here.
              const exactBiometricRows =
                await measurementService.getCheckInMeasurementsByDateRange(
                  actorUserIdFor(userId),
                  userId,
                  date,
                  date
                );
              const bioRow = exactBiometricRows[0] ?? null;
              const checkins = await moodRepository.getCheckinsForDate(
                userId,
                date
              );
              // A derived mood (Garmin, import) only stands in when no manual
              // check-in that day has a mood.
              const hasManualMood = checkins.some((c) => c.mood_value !== null);
              const legacyMood = hasManualMood
                ? undefined
                : await moodRepository.getLegacyMoodEntryForDate(userId, date);
              const derivedMood =
                legacyMood && legacyMood.source !== 'manual'
                  ? legacyMood
                  : undefined;
              const sleepRows =
                await sleepRepository.getSleepEntriesByUserIdAndDateRange(
                  userId,
                  date,
                  date
                );
              const fastRows =
                await fastingRepository.getFastingLogsOverlappingDay(
                  userId,
                  date,
                  tz
                );
              const customRows =
                await measurementService.getCustomMeasurementEntriesByDate(
                  actorUserIdFor(userId),
                  userId,
                  date
                );
              const prefs = await preferenceService.getUserPreferences(
                actorUserIdFor(userId),
                userId
              );
              const wUnit = prefs.default_weight_unit || 'kg';
              const mUnit = prefs.default_measurement_unit || 'cm';

              let bio: BiometricsRow | null =
                bioRow && Object.keys(bioRow).length > 0
                  ? (bioRow as BiometricsRow)
                  : null;
              if (bio) {
                bio = {
                  ...bio,
                  weight: isSet(bio.weight)
                    ? convertWeight(Number(bio.weight), 'kg', wUnit)
                    : null,
                  height: isSet(bio.height)
                    ? convertMeasurement(Number(bio.height), 'cm', mUnit)
                    : null,
                  neck: isSet(bio.neck)
                    ? convertMeasurement(Number(bio.neck), 'cm', mUnit)
                    : null,
                  waist: isSet(bio.waist)
                    ? convertMeasurement(Number(bio.waist), 'cm', mUnit)
                    : null,
                  hips: isSet(bio.hips)
                    ? convertMeasurement(Number(bio.hips), 'cm', mUnit)
                    : null,
                  weight_unit: wUnit,
                  measurement_unit: mUnit,
                };
              }

              const sleeps = [...sleepRows]
                .sort(
                  (a: SleepEntryRow, b: SleepEntryRow) =>
                    new Date(a.created_at).getTime() -
                    new Date(b.created_at).getTime()
                )
                .map((row: SleepEntryRow) => {
                  // A night is shown in the zone it was recorded in, as the
                  // web sleep views do; else the profile zone.
                  const zone: RecordZone = resolveRecordZone(
                    row.record_timezone,
                    row.record_utc_offset_minutes
                  ) ?? { kind: 'tz', tz };
                  return {
                    ...row,
                    // The device's own score when it reported one, else
                    // Sparky's (the same method for every source).
                    sleep_score: sleepScoreOf(row),
                    // Named only when it differs from the profile zone, so
                    // the usual line stays short.
                    zone_label:
                      zone.kind === 'tz' && zone.tz === tz
                        ? null
                        : zoneLabel(zone),
                    duration_seconds: row.duration_in_seconds,
                    bedtime: row.bedtime
                      ? formatLocalDateTime(row.bedtime, zone)
                      : null,
                    wake_time: row.wake_time
                      ? formatLocalDateTime(row.wake_time, zone)
                      : null,
                  };
                });
              const profileZone: RecordZone = { kind: 'tz', tz };
              const fasts = fastRows.map((row: FastingLogRow) => ({
                id: row.id,
                start_time: row.start_time
                  ? formatLocalDateTime(row.start_time, profileZone)
                  : null,
                end_time: row.end_time
                  ? formatLocalDateTime(row.end_time, profileZone)
                  : null,
                fasting_status: row.status,
                fasting_type: row.fasting_type,
              }));
              // Synced custom metrics (HealthKit, Health Connect, ...) can be
              // dozens a day; they are listed only when asked for.
              const hiddenCustoms = args.include_custom
                ? []
                : customRows.filter(
                    (row: CustomMeasurementEntryRow) => !isLoggedByPerson(row)
                  );
              interface DiaryCustomMetric {
                label: string;
                value: string;
                measurement_type?: string;
                synced_from: string | null;
                notes?: string;
                created_at?: string | Date;
              }
              const customs = customRows
                .filter(
                  (row: CustomMeasurementEntryRow) =>
                    args.include_custom || isLoggedByPerson(row)
                )
                .map((row: CustomMeasurementEntryRow): DiaryCustomMetric => ({
                  label: customLabel(row),
                  value: formatCustomValue(row.value, row.custom_categories),
                  measurement_type: row.custom_categories?.measurement_type,
                  synced_from: isLoggedByPerson(row)
                    ? null
                    : String(row.source).trim(),
                  notes: row.notes,
                  created_at: row.created_at,
                }))
                .sort(
                  (a: DiaryCustomMetric, b: DiaryCustomMetric) =>
                    Number(a.synced_from !== null) -
                      Number(b.synced_from !== null) ||
                    a.label.localeCompare(b.label) ||
                    new Date(a.created_at || 0).getTime() -
                      new Date(b.created_at || 0).getTime()
                );

              let text = `### Check-in Diary: ${dateLabel}\n\n`;

              // Biometrics
              if (bio) {
                const b = bio;
                const bw = b.weight_unit || 'kg';
                const bm = b.measurement_unit || 'cm';

                text += '#### Biometrics\n';
                if (b.weight) text += `- **Weight:** ${b.weight} ${bw}\n`;
                if (b.height) text += `- **Height:** ${b.height} ${bm}\n`;
                if (b.steps) text += `- **Steps:** ${b.steps}\n`;
                if (b.body_fat_percentage)
                  text += `- **Body Fat:** ${b.body_fat_percentage}%\n`;
                if (b.neck) text += `- **Neck:** ${b.neck} ${bm}\n`;
                if (b.waist) text += `- **Waist:** ${b.waist} ${bm}\n`;
                if (b.hips) text += `- **Hips:** ${b.hips} ${bm}\n`;
                text += '\n';
              }

              // Mood
              if (checkins.length > 0 || derivedMood) {
                text += '## Mood\n';
                for (const c of checkins) {
                  text += `- ${formatClock(c.entry_timestamp, tz)}${formatCheckinDetail(c)}\n`;
                }
                if (derivedMood) {
                  text += `- Derived mood (${derivedMood.source}): ${moodValueToChatScore(derivedMood.mood_value)}/10\n`;
                }
                text += '\n';
              }

              // Sleep
              if (sleeps.length > 0) {
                text += '## Sleep\n';
                for (const s of sleeps) {
                  const parts: string[] = [];
                  if (isSet(s.duration_seconds)) {
                    const hours = Math.floor(s.duration_seconds / 3600);
                    const mins = Math.floor((s.duration_seconds % 3600) / 60);
                    parts.push(`${hours}h ${mins}m`);
                  }
                  if (isSet(s.sleep_score))
                    parts.push(`score: ${s.sleep_score}/100`);
                  if (s.bedtime) parts.push(`bed: ${s.bedtime}`);
                  if (s.wake_time) parts.push(`wake: ${s.wake_time}`);
                  if (s.zone_label && (s.bedtime || s.wake_time))
                    parts.push(`times in ${s.zone_label}`);
                  if (s.source) parts.push(`(${s.source})`);
                  text += `- ${parts.join(' | ')}\n`;
                }
                text += '\n';
              }

              // Fasting
              if (fasts.length > 0) {
                text += '## Fasting\n';
                for (const f of fasts) {
                  let line = `- ${f.fasting_status || 'ACTIVE'}`;
                  if (f.fasting_type) line += ` (${f.fasting_type})`;
                  line += `: ${f.start_time}`;
                  if (f.end_time) line += ` → ${f.end_time}`;
                  text += line + '\n';
                }
                text += '\n';
              }

              // Custom metrics
              if (customs.length > 0 || hiddenCustoms.length > 0) {
                text += '## Custom Metrics\n';
                for (const c of customs) {
                  const unit =
                    c.value === RAW_SERIES_PLACEHOLDER || c.value === ''
                      ? ''
                      : customUnit(c.measurement_type);
                  let line = `- **${c.label}**: ${c.value}${unit}`;
                  if (c.synced_from) line += ` (${c.synced_from})`;
                  if (c.notes) line += ` — ${c.notes}`;
                  text += line + '\n';
                }
                if (hiddenCustoms.length > 0) {
                  const n = hiddenCustoms.length;
                  text += `- ${n} synced value${n === 1 ? '' : 's'} (${sourceList(hiddenCustoms)}) not shown; pass include_custom: true to list them.\n`;
                }
                text += '\n';
              }

              // Check if empty
              if (
                !bio &&
                checkins.length === 0 &&
                !derivedMood &&
                sleeps.length === 0 &&
                fasts.length === 0 &&
                customs.length === 0 &&
                hiddenCustoms.length === 0
              ) {
                text += 'No check-in data found for this date.\n';
              }

              return text;
            }

            case 'get_fasting_status': {
              let fast = await fastingRepository.getCurrentFast(userId);
              let isAuto = false;
              let isEatingWindow = false;
              let eatingWindowRemainingMinutes: number | undefined;
              let startMealName: string | undefined;

              if (!fast) {
                try {
                  const autoFast =
                    await fastingAutoCalculationService.getCurrentAutoFast(
                      userId,
                      tz
                    );
                  if (autoFast) {
                    isAuto = true;
                    startMealName = autoFast.start_meal_name;
                    isEatingWindow = Boolean(autoFast.is_eating_window);
                    eatingWindowRemainingMinutes =
                      autoFast.eating_window_remaining_minutes;
                    fast = {
                      id: autoFast.id,
                      user_id: autoFast.user_id,
                      start_time: autoFast.start_time,
                      end_time: autoFast.end_time,
                      status: autoFast.status,
                      fasting_type: autoFast.fasting_type,
                      created_at: new Date(autoFast.start_time),
                    } as unknown as typeof fast;
                  }
                } catch {
                  // Fall back gracefully if auto-calculation cannot query
                }
              }

              if (!fast) {
                return 'No active fasting session.';
              }
              return formatSuccess(
                {
                  id: fast.id,
                  user_id: fast.user_id,
                  start_time: fast.start_time,
                  end_time: fast.end_time,
                  fasting_status: isEatingWindow
                    ? 'EATING_WINDOW'
                    : fast.status,
                  fasting_type: fast.fasting_type,
                  created_at: fast.created_at,
                  ...(isAuto ? { is_auto_calculated: true } : {}),
                  ...(startMealName ? { start_meal_name: startMealName } : {}),
                  ...(isEatingWindow
                    ? {
                        is_eating_window: true,
                        eating_window_remaining_minutes:
                          eatingWindowRemainingMinutes,
                      }
                    : {}),
                },
                'Fasting Status'
              );
            }

            case 'get_biometrics_history': {
              const startDate = args.start_date || '1970-01-01';
              const endDate = args.end_date || '9999-12-31';
              const prefs = await preferenceService.getUserPreferences(
                actorUserIdFor(userId),
                userId
              );
              const [history, customMeasurements] = await Promise.all([
                getBiometricsHistoryRows(userId, startDate, endDate, prefs),
                measurementService.getCustomMeasurementEntriesByDateRange(
                  actorUserIdFor(userId),
                  userId,
                  startDate,
                  endDate
                ) as Promise<CustomMeasurementEntryRow[]>,
              ]);
              const weightUnit = prefs.default_weight_unit || 'kg';
              const metrics: readonly BiometricMetric[] =
                args.metrics ?? BIOMETRIC_METRICS;

              // Without include_custom only values the person entered are
              // listed, and none when specific metrics were asked for.
              // Entered values first, so the per-day cap below drops synced
              // ones before them; within each group the repository's order.
              const shownCustom = customMeasurements
                .filter(
                  (row) =>
                    args.include_custom ||
                    (!args.metrics && isLoggedByPerson(row))
                )
                .sort(
                  (a, b) =>
                    Number(!isLoggedByPerson(a)) - Number(!isLoggedByPerson(b))
                );
              const shownSet = new Set(shownCustom);
              const leftOutRows = customMeasurements.filter(
                (row) => !shownSet.has(row)
              );
              const leftOut = leftOutRows.length;

              type Day = Record<string, unknown> & { date: string };
              const days = new Map<string, Day>();
              const dayFor = (date: string): Day => {
                const existing = days.get(date);
                if (existing) return existing;
                const created: Day = { date };
                days.set(date, created);
                return created;
              };
              for (const row of history) {
                const values: Record<string, number> = {};
                for (const metric of metrics) {
                  const { column, storedKg } = BIOMETRIC_COLUMNS[metric];
                  const raw = row[column];
                  if (!isSet(raw) || raw === '') continue;
                  const value = Number(raw);
                  if (!Number.isFinite(value)) continue;
                  values[metric] = round2(
                    storedKg ? convertWeight(value, 'kg', weightUnit) : value
                  );
                }
                if (Object.keys(values).length === 0) continue;
                const day = dayFor(String(row.entry_date));
                Object.assign(day, values);
                const updatedAt = row.updated_at;
                if (updatedAt) {
                  const at = new Date(updatedAt as string | Date);
                  if (!Number.isNaN(at.getTime()))
                    day.updated_at = at.toISOString();
                }
              }
              const customChars = new Map<string, number>();
              const notShown = new Map<string, number>();
              for (const row of shownCustom) {
                const value = formatCustomValue(
                  row.value,
                  row.custom_categories
                );
                const unit =
                  value === RAW_SERIES_PLACEHOLDER || value === ''
                    ? ''
                    : customUnit(
                        row.custom_categories?.measurement_type
                      ).trim();
                const day = dayFor(String(row.entry_date));
                const entry = {
                  name: customLabel(row),
                  value,
                  ...(unit ? { unit } : {}),
                  ...(row.source?.trim() ? { source: row.source.trim() } : {}),
                  ...(truncateNote(row.notes)
                    ? { notes: truncateNote(row.notes) }
                    : {}),
                };
                // One day is one record for truncation, which cuts a record
                // that is too long mid-JSON. Keep a day's custom values well
                // under the limit and point to the per-metric history.
                const size = JSON.stringify(entry).length + 1;
                const used = customChars.get(day.date) ?? 0;
                if (used + size > CUSTOM_CHARS_PER_DAY) {
                  notShown.set(day.date, (notShown.get(day.date) ?? 0) + 1);
                  continue;
                }
                customChars.set(day.date, used + size);
                const list = (day.custom as Record<string, unknown>[]) ?? [];
                list.push(entry);
                day.custom = list;
              }
              for (const [date, count] of notShown) {
                const day = days.get(date)!;
                day.custom_not_shown = `${count} more custom value${count === 1 ? '' : 's'} this day; use get_custom_metrics_history with start_date and end_date ${date} for all of them, adding category_name for one metric if that is still too long.`;
              }

              const ordered = [...days.values()].sort((a, b) =>
                b.date.localeCompare(a.date)
              );
              const offset = args.offset ?? 0;
              const page = ordered.slice(offset, offset + (args.limit ?? 60));
              const nextOffset = offset + page.length;
              const hasMore = nextOffset < ordered.length;
              return formatJsonResult({
                start_date: startDate,
                end_date: endDate,
                weight_unit: weightUnit,
                measurement_unit: prefs.default_measurement_unit || 'cm',
                total_count: ordered.length,
                has_more: hasMore,
                next_offset: hasMore ? nextOffset : null,
                ...(leftOut > 0
                  ? {
                      custom_left_out: `${leftOut} ${
                        args.metrics ? '' : 'synced '
                      }custom metric value${leftOut === 1 ? '' : 's'} (${sourceList(leftOutRows)}) in this range left out. Pass include_custom: true, or use get_custom_metrics_history.`,
                    }
                  : {}),
                days: page,
              });
            }

            case 'get_oral_care_summary': {
              const endDate = args.end_date || todayInZone(tz);
              const startDate = args.start_date || addDays(endDate, -6);
              if (startDate > endDate) {
                return ERRORS.VALIDATION(
                  'start_date must not be after end_date.'
                );
              }
              const clampedStart =
                addDays(startDate, oralCareService.MAX_HISTORY_DAYS - 1) <
                endDate
                  ? addDays(endDate, -(oralCareService.MAX_HISTORY_DAYS - 1))
                  : startDate;
              const history = await oralCareService.getHistory(
                userId,
                actorUserIdFor(userId),
                clampedStart,
                endDate
              );
              return formatJsonResult({
                start_date: clampedStart,
                end_date: endDate,
                daily_brushing_goal: history.settings.daily_target,
                target_seconds_per_brush: history.settings.target_seconds,
                current_streak_days: history.streak,
                best_streak_days: history.best_streak,
                days: history.days,
              });
            }

            case 'log_blood_pressure': {
              const at = args.taken_at
                ? new Date(args.taken_at)
                : args.entry_date
                  ? instantForDay(args.entry_date, tz)
                  : new Date();
              if (Number.isNaN(at.getTime()) || isBloodPressureInFuture(at)) {
                return ERRORS.VALIDATION(
                  'The reading time must be a valid time that is not in the future.'
                );
              }
              if (args.diastolic_mmhg >= args.systolic_mmhg) {
                return ERRORS.VALIDATION(
                  'Systolic must be higher than diastolic.'
                );
              }
              const logged = await bloodPressureService.logBloodPressure(
                userId,
                actorUserIdFor(userId),
                tz,
                at,
                {
                  systolic_mmhg: args.systolic_mmhg,
                  diastolic_mmhg: args.diastolic_mmhg,
                  pulse_bpm: args.pulse_bpm,
                  arm: args.arm,
                  body_position: args.body_position,
                  note: args.notes || undefined,
                }
              );
              if (logged.status === 'duplicate') {
                return ERRORS.VALIDATION(
                  'A blood pressure reading already exists at this exact time.'
                );
              }
              const { reading } = logged;
              return formatConfirmation(
                `Blood pressure ${reading.systolic}/${reading.diastolic} mmHg logged for ${reading.date} at ${formatClock(reading.timestamp, tz)} (${reading.category}).`
              );
            }

            case 'get_blood_pressure_summary': {
              const endDate = args.end_date || todayInZone(tz);
              const startDate = args.start_date || addDays(endDate, -29);
              if (startDate > endDate) {
                return ERRORS.VALIDATION(
                  'start_date must not be after end_date.'
                );
              }
              const range = await bloodPressureService.getBloodPressureRange(
                userId,
                actorUserIdFor(userId),
                startDate,
                endDate,
                tz
              );
              return formatJsonResult({
                start_date: startDate,
                end_date: endDate,
                disclaimer:
                  'Information only, not a diagnosis. Categories follow the AHA/ACC adult thresholds.',
                reading_count: range.readings.length,
                average: range.summary.overall,
                morning_average: range.summary.morning,
                evening_average: range.summary.evening,
                highest: range.summary.highest,
                lowest: range.summary.lowest,
                home_average: range.home
                  ? {
                      ...range.home.average,
                      days_used: range.home.daysUsed,
                      at_or_above_135_85: range.home.atOrAboveHomeThreshold,
                    }
                  : null,
                readings: range.readings.map((r) => ({
                  date: r.date,
                  time: formatClock(r.timestamp, tz),
                  systolic: r.systolic,
                  diastolic: r.diastolic,
                  pulse: r.pulse,
                  category: r.category,
                  arm: r.arm,
                  body_position: r.bodyPosition,
                  note: r.note,
                  source: r.source,
                })),
              });
            }

            case 'list_immunizations': {
              if (
                args.start_date &&
                args.end_date &&
                args.start_date > args.end_date
              ) {
                return ERRORS.VALIDATION(
                  'start_date must not be after end_date.'
                );
              }
              const today = todayInZone(tz);
              const all = await listImmunizations(
                userId,
                {
                  startDate: args.start_date,
                  endDate: args.end_date,
                  // One more than is shown, to know the list was cut off.
                  limit: LIST_IMMUNIZATIONS_LIMIT + 1,
                },
                actorUserIdFor(userId)
              );
              const truncated = all.length > LIST_IMMUNIZATIONS_LIMIT;
              const records = all.slice(0, LIST_IMMUNIZATIONS_LIMIT);
              // A due date stops counting once a later dose of the vaccine is
              // on record, wherever that dose falls: it is judged from the
              // person's whole history, not just the filtered window. The row
              // and its next_due_on stay, with no status.
              const filtered = Boolean(args.start_date || args.end_date);
              // The latest day of each vaccine over the whole history (no row
              // cap); unfiltered, the newest-first list already holds it.
              const latestByName = filtered
                ? await latestImmunizationDays(userId, actorUserIdFor(userId))
                : new Map(
                    immunizationsWithOpenDueDates(all).map((r) => [
                      normalizeVaccineName(r.vaccine_name),
                      r.administered_on,
                    ])
                  );
              const isOpen = (r: {
                vaccine_name: string;
                administered_on: string;
              }) =>
                latestByName.get(normalizeVaccineName(r.vaccine_name)) ===
                r.administered_on;
              return formatJsonResult({
                count: records.length,
                ...(truncated
                  ? {
                      truncated: true,
                      note: `Only the newest ${LIST_IMMUNIZATIONS_LIMIT} are shown; narrow start_date and end_date to see older ones.`,
                    }
                  : {}),
                immunizations: records.map((record) => ({
                  vaccine: record.vaccine_name,
                  vaccine_code: record.vaccine_code,
                  given_on: record.administered_on,
                  dose_number: record.dose_number,
                  lot_number: record.lot_number,
                  administered_by: record.administered_by,
                  site: record.site,
                  next_due_on: record.next_due_on,
                  due_status: isOpen(record)
                    ? immunizationDueStatus(record.next_due_on, today)
                    : 'none',
                  notes: record.notes,
                })),
              });
            }

            case 'get_custom_metrics_history': {
              const history: CustomMeasurementEntryRow[] =
                await measurementService.getCustomMeasurementEntriesByDateRange(
                  actorUserIdFor(userId),
                  userId,
                  args.start_date || '1970-01-01',
                  args.end_date || '9999-12-31'
                );
              const requested = args.category_name?.trim();
              const wanted = requested?.toLowerCase();
              // Narrowest match first: the exact stored name, then the stored
              // name in any case, then the display name (one category's
              // display name can equal another's stored name).
              const storedName = (row: CustomMeasurementEntryRow) =>
                row.custom_categories?.name?.trim() ?? '';
              const exact = history.filter(
                (row) => storedName(row) === requested
              );
              const anyCase = history.filter(
                (row) => storedName(row).toLowerCase() === wanted
              );
              const byDisplay = history.filter(
                (row) =>
                  row.custom_categories?.display_name?.trim().toLowerCase() ===
                  wanted
              );
              const rows = !wanted
                ? history
                : exact.length > 0
                  ? exact
                  : anyCase.length > 0
                    ? anyCase
                    : byDisplay;
              // Several categories still match (shared display name, or stored
              // names differing only in case): ask for one rather than mixing
              // their values under one label.
              const storedNames = [...new Set(rows.map(storedName))];
              if (wanted && storedNames.length > 1) {
                return truncateIfNeeded(
                  `# Custom Metrics History\n\nSeveral metrics match "${requested}": ${storedNames.join(', ')}. Ask again with one of these names as category_name.`,
                  'Ask again with the stored name of one metric as category_name.'
                );
              }
              if (rows.length === 0) {
                return `# Custom Metrics History\n\nNo custom metrics found${
                  args.category_name ? ` for "${args.category_name}"` : ''
                } in this range.`;
              }

              // One compact line per value, newest day first, so truncation
              // drops the oldest days rather than the ones being asked about.
              // The repository returns oldest first; keep each day's own order.
              const byDay = new Map<string, string[]>();
              for (const row of rows) {
                const day = String(row.entry_date);
                const category = row.custom_categories;
                const label =
                  category?.display_name?.trim() ||
                  category?.name?.trim() ||
                  'Unknown';
                const value = formatCustomValue(row.value, category);
                const unit =
                  value === RAW_SERIES_PLACEHOLDER
                    ? ''
                    : customUnit(category?.measurement_type);
                const lines = byDay.get(day) ?? [];
                lines.push(`- ${label}: ${value}${unit}`);
                byDay.set(day, lines);
              }
              const body = [...byDay.entries()]
                .sort(([a], [b]) => b.localeCompare(a))
                .map(([day, lines]) => `## ${day}\n${lines.join('\n')}`)
                .join('\n\n');
              return truncateIfNeeded(
                `# Custom Metrics History\n\n${body}`,
                'Older days were left out. Pass start_date and end_date, or category_name, to narrow the history.',
                'full',
                true
              );
            }

            default: {
              const actionStr = String(
                (args as Record<string, unknown>).action || 'unknown'
              );
              return ERRORS.INVALID_ACTION(actionStr, VALID_ACTIONS);
            }
          }
        } catch (error) {
          log('error', '[Checkin Tool] Error:', error);
          if (
            error instanceof CustomCategoryExistsError ||
            (error instanceof Error && error.message.includes('not found'))
          ) {
            return ERRORS.VALIDATION(error.message);
          }
          return ERRORS.DB_ERROR(error);
        }
      },
    }),
  };
}
