import Papa from 'papaparse';
import {
  GOOGLE_TAKEOUT_SOURCE,
  instantToDay,
  isGoogleFitSleepActivityType,
  resolveGoogleFitActivity,
  type GoogleTakeoutCategory,
  type GoogleTakeoutCategoryCounts,
  type GoogleTakeoutFilePayload,
} from '@workspace/shared';
import {
  parseXml,
  findDescendantsByLocalName,
  findFirstChildByLocalName,
  findChildrenByLocalName,
  getElementText,
  type XmlNode,
  type XmlElementBudget,
} from '../utils/xmlParser.js';

const textOf = (node: XmlNode | undefined): string =>
  node ? getElementText(node) : '';

export interface NormalizedTakeoutHealthRecord {
  category: GoogleTakeoutCategory;
  date: string;
  payload: Record<string, unknown>;
  origin?: 'json' | 'tcx' | 'csv';
}

const MAX_SESSIONS_PER_FILE = 10_000;
const MAX_TOTAL_RECORDS = 25_000;

function stripNullBytes(value: string): string {
  return value.replace(/\0/g, '');
}

function makeWorkoutSourceId(
  day: string,
  activityType: string,
  timestamp: string
): string {
  const parsedMs = Date.parse(timestamp);
  const canonicalTs = Number.isFinite(parsedMs)
    ? new Date(parsedMs).toISOString()
    : timestamp;
  return `takeout:${day}:${activityType}:${canonicalTs}`.slice(0, 255);
}

interface CanonicalSleepStageEvent {
  stage_type: 'awake' | 'light' | 'deep' | 'rem' | 'asleep';
  start_time: string;
  end_time: string;
  duration_in_seconds: number;
}

function toCanonicalSleepStage(
  stageCode: number,
  startIso: string,
  endIso: string
): CanonicalSleepStageEvent {
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  const durationSec =
    Number.isFinite(startMs) && Number.isFinite(endMs)
      ? Math.max(0, Math.round((endMs - startMs) / 1000))
      : 0;
  const stage_type: CanonicalSleepStageEvent['stage_type'] =
    stageCode === 1 || stageCode === 3
      ? 'awake'
      : stageCode === 4
        ? 'light'
        : stageCode === 5
          ? 'deep'
          : stageCode === 6
            ? 'rem'
            : 'asleep';
  return {
    stage_type,
    start_time: startIso,
    end_time: endIso,
    duration_in_seconds: durationSec,
  };
}

export interface ParsedGoogleTakeoutPackage {
  detectedFormat: 'google_fit' | 'google_health' | 'mixed' | 'unknown';
  filesRecognized: number;
  filesIgnored: number;
  minDate: string | null;
  maxDate: string | null;
  counts: GoogleTakeoutCategoryCounts;
  warnings: string[];
  records: NormalizedTakeoutHealthRecord[];
}

interface RawDataPoint {
  startTimeNanos?: string | number;
  endTimeNanos?: string | number;
  dataTypeName?: string;
  originDataSourceId?: string;
  fitValue?: Array<{
    value?: { fpVal?: number; intVal?: number };
    fpVal?: number;
    intVal?: number;
    mapVal?: Array<{
      key?: string;
      value?: { fpVal?: number; intVal?: number };
      fpVal?: number;
      intVal?: number;
    }>;
  }>;
  value?: Array<{
    value?: { fpVal?: number; intVal?: number };
    fpVal?: number;
    intVal?: number;
    mapVal?: Array<{
      key?: string;
      value?: { fpVal?: number; intVal?: number };
      fpVal?: number;
      intVal?: number;
    }>;
  }>;
}

interface RawSession {
  startTimeMillis?: string | number;
  endTimeMillis?: string | number;
  name?: string;
  description?: string;
  activityType?: number;
}

interface SingleSessionJson {
  fitnessActivity?: string;
  startTime?: string;
  endTime?: string;
  duration?: string;
  aggregate?: Array<{
    metricName?: string;
    floatValue?: number;
    intValue?: number;
  }>;
}

function nanosToIso(nanosRaw: string | number | undefined): string | null {
  if (nanosRaw === undefined || nanosRaw === null || nanosRaw === '') {
    return null;
  }
  const ns = Number(nanosRaw);
  if (!Number.isFinite(ns) || ns <= 0) return null;
  const d = new Date(ns / 1_000_000);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function millisToIso(msRaw: string | number | undefined): string | null {
  if (msRaw === undefined || msRaw === null || msRaw === '') return null;
  const ms = Number(msRaw);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function extractPointNumbers(point: RawDataPoint): {
  fpVal?: number;
  intVal?: number;
  map: Record<string, number>;
} {
  const arr = point.fitValue ?? point.value ?? [];
  const map: Record<string, number> = {};
  let fpVal: number | undefined;
  let intVal: number | undefined;

  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    if (Array.isArray(item.mapVal) && item.mapVal.length > 0) {
      for (const mv of item.mapVal) {
        const key = mv.key?.trim();
        const v = mv.value?.fpVal ?? mv.fpVal ?? mv.value?.intVal ?? mv.intVal;
        if (key && typeof v === 'number' && Number.isFinite(v)) {
          map[key] = v;
        }
      }
    } else {
      const fp = item.value?.fpVal ?? item.fpVal;
      const iv = item.value?.intVal ?? item.intVal;
      if (
        fpVal === undefined &&
        typeof fp === 'number' &&
        Number.isFinite(fp)
      ) {
        fpVal = fp;
      }
      if (
        intVal === undefined &&
        typeof iv === 'number' &&
        Number.isFinite(iv)
      ) {
        intVal = iv;
      }
    }
  }

  return { fpVal, intVal, map };
}

function emptyCounts(): GoogleTakeoutCategoryCounts {
  return {
    steps: 0,
    measurements: 0,
    sleep: 0,
    workouts: 0,
    heart_rate: 0,
    hydration: 0,
    calories: 0,
  };
}

function parseCsvRows(text: string): Record<string, string>[] {
  const clean = text.replace(/^\uFEFF/, '');
  const parsed = Papa.parse<Record<string, string>>(clean, {
    header: true,
    skipEmptyLines: true,
  });
  return parsed.data ?? [];
}

function googleSleepStageCode(val: number): number | null {
  // Google Fit sleep.segment: 1=Awake, 2=Sleep, 3=Out-of-bed, 4=Light, 5=Deep, 6=REM
  // Health Connect / SparkyFitness stages: 1=Awake, 2=Sleeping, 3=OutOfBed, 4=Light, 5=Deep, 6=REM
  if ([1, 2, 3, 4, 5, 6].includes(val)) return val;
  return null;
}

// Takeout translates the daily activity headers to the account language. Units
// stay readable in most languages, but the step column has none, so its name
// has to be known.
const DAILY_STEP_HEADERS = ['Step count', 'Schrittzahl'];
const DAILY_CALORIE_HEADERS = ['Calories (kcal)', 'Kalorien (kcal)'];
const DAILY_WEIGHT_HEADERS = [
  'Average weight (kg)',
  'Durchschnittsgewicht (kg)',
];
const DAILY_KNOWN_HEADERS = [
  ...DAILY_STEP_HEADERS,
  ...DAILY_WEIGHT_HEADERS,
  'Move Minutes count',
  'Anzahl der Aktivitätsminuten',
];
const MAX_HEADER_CHARS_IN_WARNING = 200;

function describeHeaders(headers: string[]): string {
  const row = headers.join(',');
  return row.length > MAX_HEADER_CHARS_IN_WARNING
    ? `${row.slice(0, MAX_HEADER_CHARS_IN_WARNING)}…`
    : row;
}

function findDailyActivityColumns(headers: string[]) {
  const named = (names: string[]) =>
    headers.find((h) => names.includes(h.trim()));
  const withUnit = (unit: string) =>
    headers.find((h) => h.trim().endsWith(unit));
  return {
    steps: named(DAILY_STEP_HEADERS),
    calories: named(DAILY_CALORIE_HEADERS) ?? withUnit('(kcal)'),
    // Average weight is exported before the maximum and minimum.
    weight: named(DAILY_WEIGHT_HEADERS) ?? withUnit('(kg)'),
  };
}

export interface GoogleTakeoutParseFilter {
  categories?: Set<GoogleTakeoutCategory>;
  startDate?: string;
  endDate?: string;
}

export function parseGoogleTakeoutFiles(
  files: GoogleTakeoutFilePayload[],
  userTimezone: string,
  filter?: GoogleTakeoutParseFilter
): ParsedGoogleTakeoutPackage & { truncated: boolean } {
  const warnings: string[] = [];
  const records: NormalizedTakeoutHealthRecord[] = [];

  let sawFit = false;
  let sawGoogleHealth = false;
  let filesRecognized = 0;
  let filesIgnored = 0;
  // One warning per header row, since an archive can hold thousands of files
  // with the same one.
  const warnedCsvHeaders = new Set<string>();
  const warnOncePerHeaderRow = (headerNames: string[], message: string) => {
    const key = JSON.stringify(headerNames);
    if (warnedCsvHeaders.has(key)) return;
    warnedCsvHeaders.add(key);
    warnings.push(`${message} Header row: ${describeHeaders(headerNames)}`);
  };

  // Aggregators so raw + derived don't double-count daily totals
  const rawStepsByDay = new Map<string, number>();
  const derivedStepsByDay = new Map<string, number>();
  const csvStepsByDay = new Map<string, number>();
  const rawActiveCaloriesByDay = new Map<string, number>();
  const derivedActiveCaloriesByDay = new Map<string, number>();
  const csvCaloriesByDay = new Map<string, number>();
  const rawHydrationMlByDay = new Map<string, number>();
  const derivedHydrationMlByDay = new Map<string, number>();

  const latestWeightByDay = new Map<
    string,
    { ts: number; kg: number; iso: string }
  >();
  const latestBodyFatByDay = new Map<
    string,
    { ts: number; pct: number; iso: string }
  >();
  const latestHeightByDay = new Map<
    string,
    { ts: number; cm: number; iso: string }
  >();
  const latestBmrByDay = new Map<
    string,
    { ts: number; kcal: number; iso: string }
  >();
  const hrValuesByDay = new Map<
    string,
    { sum: number; count: number; min: number; iso: string }
  >();

  const sleepSegments: Array<{
    startMs: number;
    endMs: number;
    stage: number;
  }> = [];

  // Google Health sleep join tables
  const ghSleepRows: Record<string, string>[] = [];
  const ghSleepStagesBySleepId = new Map<string, CanonicalSleepStageEvent[]>();
  const ghSleepScoreBySleepId = new Map<string, number>();

  const xmlBudget: XmlElementBudget = { remaining: 2_000_000 };

  for (const file of files) {
    const normPath = file.path.replace(/\\/g, '/');
    const baseName = normPath.split('/').pop() ?? normPath;
    const lowerBase = baseName.toLowerCase();

    if (lowerBase.endsWith('.json')) {
      let parsedJson: {
        'Data Points'?: RawDataPoint[];
        sessions?: RawSession[];
      } & SingleSessionJson;
      try {
        parsedJson = JSON.parse(file.content) as {
          'Data Points'?: RawDataPoint[];
          sessions?: RawSession[];
        } & SingleSessionJson;
      } catch {
        filesIgnored++;
        warnings.push(`Skipped unreadable JSON file: ${baseName}`);
        continue;
      }

      if (
        !parsedJson ||
        typeof parsedJson !== 'object' ||
        Array.isArray(parsedJson)
      ) {
        filesIgnored++;
        warnings.push(`Skipped unsupported JSON shape: ${baseName}`);
        continue;
      }

      if (Array.isArray(parsedJson['Data Points'])) {
        sawFit = true;
        filesRecognized++;
        const isDerivedFile = lowerBase.startsWith('derived_');

        for (const pt of parsedJson['Data Points']) {
          if (!pt || typeof pt !== 'object') continue;
          const startIso = nanosToIso(pt.startTimeNanos);
          const endIso = nanosToIso(pt.endTimeNanos) ?? startIso;
          if (!startIso || !endIso) continue;

          const startMs = Date.parse(startIso);
          const endMs = Date.parse(endIso);
          const day = instantToDay(startIso, userTimezone);
          const dataType = (pt.dataTypeName ?? '').replace(
            /^com\.google\./,
            ''
          );
          const isDerived =
            pt.originDataSourceId?.startsWith('derived:') ?? isDerivedFile;
          const { fpVal, intVal, map } = extractPointNumbers(pt);

          if (dataType === 'step_count.delta') {
            const steps = intVal ?? fpVal ?? map.steps;
            if (typeof steps === 'number' && steps > 0) {
              const target = isDerived ? derivedStepsByDay : rawStepsByDay;
              target.set(day, (target.get(day) ?? 0) + steps);
            }
          } else if (dataType === 'calories.expended') {
            const kcal = fpVal ?? intVal ?? map.calories;
            if (typeof kcal === 'number' && kcal > 0) {
              const target = isDerived
                ? derivedActiveCaloriesByDay
                : rawActiveCaloriesByDay;
              target.set(day, (target.get(day) ?? 0) + kcal);
            }
          } else if (dataType === 'calories.bmr') {
            const kcal = fpVal ?? intVal;
            if (typeof kcal === 'number' && kcal > 0) {
              const prev = latestBmrByDay.get(day);
              if (!prev || startMs >= prev.ts) {
                latestBmrByDay.set(day, { ts: startMs, kcal, iso: startIso });
              }
            }
          } else if (dataType === 'weight') {
            const kg = fpVal ?? intVal ?? map.weight;
            if (typeof kg === 'number' && kg > 0 && kg < 500) {
              const prev = latestWeightByDay.get(day);
              if (!prev || startMs >= prev.ts) {
                latestWeightByDay.set(day, { ts: startMs, kg, iso: startIso });
              }
            }
          } else if (dataType === 'body.fat.percentage') {
            const pct = fpVal ?? intVal ?? map.percentage;
            if (typeof pct === 'number' && pct > 0 && pct <= 100) {
              const prev = latestBodyFatByDay.get(day);
              if (!prev || startMs >= prev.ts) {
                latestBodyFatByDay.set(day, {
                  ts: startMs,
                  pct,
                  iso: startIso,
                });
              }
            }
          } else if (dataType === 'height') {
            const meters = fpVal ?? intVal;
            if (typeof meters === 'number' && meters > 0 && meters < 3) {
              const cm = Math.round(meters * 1000) / 10;
              const prev = latestHeightByDay.get(day);
              if (!prev || startMs >= prev.ts) {
                latestHeightByDay.set(day, { ts: startMs, cm, iso: startIso });
              }
            }
          } else if (dataType === 'hydration') {
            const liters = fpVal ?? intVal ?? map.volume;
            if (typeof liters === 'number' && liters > 0) {
              const ml = liters * 1000;
              const target = isDerived
                ? derivedHydrationMlByDay
                : rawHydrationMlByDay;
              target.set(day, (target.get(day) ?? 0) + ml);
            }
          } else if (dataType === 'heart_rate.bpm') {
            const bpm = fpVal ?? intVal ?? map.bpm;
            if (typeof bpm === 'number' && bpm > 20 && bpm < 250) {
              const existing = hrValuesByDay.get(day);
              if (!existing) {
                hrValuesByDay.set(day, {
                  sum: bpm,
                  count: 1,
                  min: bpm,
                  iso: startIso,
                });
              } else {
                existing.sum += bpm;
                existing.count += 1;
                if (bpm < existing.min) existing.min = bpm;
              }
            }
          } else if (dataType === 'sleep.segment') {
            const stageVal = intVal ?? fpVal;
            const stage =
              typeof stageVal === 'number'
                ? googleSleepStageCode(Math.trunc(stageVal))
                : null;
            if (stage !== null && endMs > startMs) {
              sleepSegments.push({ startMs, endMs, stage });
            }
          } else if (dataType === 'blood_pressure') {
            const sys = map.blood_pressure_systolic;
            const dia = map.blood_pressure_diastolic;
            if (typeof sys === 'number' && sys > 0) {
              records.push({
                category: 'heart_rate',
                date: day,
                payload: {
                  type: 'blood_pressure_systolic',
                  value: Math.round(sys),
                  unit: 'mmHg',
                  date: day,
                  timestamp: startIso,
                  source: GOOGLE_TAKEOUT_SOURCE,
                },
              });
            }
            if (typeof dia === 'number' && dia > 0) {
              records.push({
                category: 'heart_rate',
                date: day,
                payload: {
                  type: 'blood_pressure_diastolic',
                  value: Math.round(dia),
                  unit: 'mmHg',
                  date: day,
                  timestamp: startIso,
                  source: GOOGLE_TAKEOUT_SOURCE,
                },
              });
            }
          } else if (dataType === 'body.temperature') {
            const celsius = fpVal ?? intVal ?? map.body_temperature;
            if (typeof celsius === 'number' && celsius > 25 && celsius < 45) {
              records.push({
                category: 'heart_rate',
                date: day,
                payload: {
                  type: 'skin_temperature',
                  value: Math.round(celsius * 100) / 100,
                  unit: 'C',
                  date: day,
                  timestamp: startIso,
                  source: GOOGLE_TAKEOUT_SOURCE,
                },
              });
            }
          }
        }
        continue;
      }

      if (Array.isArray(parsedJson.sessions)) {
        sawFit = true;
        filesRecognized++;
        if (parsedJson.sessions.length > MAX_SESSIONS_PER_FILE) {
          warnings.push(
            `Skipped workouts in ${baseName}: ${parsedJson.sessions.length} sessions exceeds the per-file limit`
          );
          continue;
        }
        for (const sess of parsedJson.sessions) {
          if (!sess || typeof sess !== 'object') continue;
          const startIso = millisToIso(sess.startTimeMillis);
          const endIso = millisToIso(sess.endTimeMillis);
          if (!startIso || !endIso) continue;
          const durationSec = Math.max(
            0,
            Math.round((Date.parse(endIso) - Date.parse(startIso)) / 1000)
          );
          if (durationSec <= 0) continue;
          if (isGoogleFitSleepActivityType(sess.activityType)) continue; // Sleeping handled by sleep.segment

          const spec = resolveGoogleFitActivity(sess.activityType, sess.name);
          const day = instantToDay(startIso, userTimezone);
          const cleanActivity = stripNullBytes(sess.name?.trim() || spec.name);
          const cleanNotes = sess.description?.trim()
            ? stripNullBytes(sess.description.trim())
            : undefined;
          records.push({
            category: 'workouts',
            date: day,
            origin: 'json',
            payload: {
              type: 'Workout',
              activityType: cleanActivity,
              duration: durationSec,
              date: day,
              timestamp: startIso,
              source: GOOGLE_TAKEOUT_SOURCE,
              source_id: makeWorkoutSourceId(day, cleanActivity, startIso),
              ...(cleanNotes ? { notes: cleanNotes } : {}),
            },
          });
        }
        continue;
      }

      // Single-session JSON format in Takeout/Fit/All sessions/*.json
      if (
        typeof parsedJson.fitnessActivity === 'string' &&
        typeof parsedJson.startTime === 'string' &&
        typeof parsedJson.endTime === 'string'
      ) {
        sawFit = true;
        filesRecognized++;
        const startMs = Date.parse(parsedJson.startTime);
        const endMs = Date.parse(parsedJson.endTime);
        let durationSec =
          Number.isFinite(startMs) && Number.isFinite(endMs)
            ? Math.max(0, Math.round((endMs - startMs) / 1000))
            : 0;
        if (durationSec <= 0 && typeof parsedJson.duration === 'string') {
          const m = parsedJson.duration.match(/^(\d+(?:\.\d+)?)s$/i);
          if (m) durationSec = Math.round(Number(m[1]));
        }
        const act = stripNullBytes(parsedJson.fitnessActivity.trim());
        if (
          durationSec > 0 &&
          act.toLowerCase() !== 'sleep' &&
          act.toLowerCase() !== 'sleeping'
        ) {
          const day = instantToDay(parsedJson.startTime, userTimezone);
          let caloriesBurned: number | undefined;
          let distanceKm: number | undefined;
          for (const agg of parsedJson.aggregate ?? []) {
            if (
              agg.metricName === 'com.google.calories.expended' &&
              typeof agg.floatValue === 'number'
            ) {
              caloriesBurned = Math.round(agg.floatValue);
            }
            if (
              agg.metricName === 'com.google.distance.delta' &&
              typeof agg.floatValue === 'number'
            ) {
              distanceKm = Math.round((agg.floatValue / 1000) * 1000) / 1000;
            }
          }
          const prettyName =
            act.charAt(0).toUpperCase() + act.slice(1).replace(/_/g, ' ');
          records.push({
            category: 'workouts',
            date: day,
            origin: 'json',
            payload: {
              type: 'Workout',
              activityType: prettyName,
              duration: durationSec,
              ...(caloriesBurned ? { caloriesBurned } : {}),
              ...(distanceKm ? { distance: distanceKm } : {}),
              date: day,
              timestamp: parsedJson.startTime,
              source: GOOGLE_TAKEOUT_SOURCE,
              source_id: makeWorkoutSourceId(
                day,
                prettyName,
                parsedJson.startTime
              ),
            },
          });
        }
        continue;
      }

      filesIgnored++;
    } else if (lowerBase.endsWith('.tcx') || lowerBase.endsWith('.xml')) {
      try {
        const root = parseXml(file.content, xmlBudget);
        const activities = findDescendantsByLocalName(root, 'Activity');
        if (activities.length === 0) {
          filesIgnored++;
          continue;
        }
        sawFit = true;
        filesRecognized++;
        const sport = activities[0]?.attributes.Sport || 'Workout';
        let totalSeconds = 0;
        let totalMeters = 0;
        let totalCalories = 0;
        let firstTime: string | null = null;
        let hrSum = 0;
        let hrCount = 0;

        for (const act of activities) {
          const laps = findChildrenByLocalName(act, 'Lap');
          for (const lap of laps) {
            const lapTime = lap.attributes.StartTime;
            if (!firstTime && lapTime) firstTime = lapTime;
            const tSec = Number(
              textOf(findFirstChildByLocalName(lap, 'TotalTimeSeconds'))
            );
            const distM = Number(
              textOf(findFirstChildByLocalName(lap, 'DistanceMeters'))
            );
            const cal = Number(
              textOf(findFirstChildByLocalName(lap, 'Calories'))
            );
            if (Number.isFinite(tSec) && tSec > 0) totalSeconds += tSec;
            if (Number.isFinite(distM) && distM > 0) totalMeters += distM;
            if (Number.isFinite(cal) && cal > 0) totalCalories += cal;

            const trackpoints = findDescendantsByLocalName(lap, 'Trackpoint');
            for (const tp of trackpoints) {
              const tpTime = textOf(findFirstChildByLocalName(tp, 'Time'));
              if (!firstTime && tpTime) firstTime = tpTime;
              const hrNode = findFirstChildByLocalName(tp, 'HeartRateBpm');
              const hrVal = hrNode
                ? Number(textOf(findFirstChildByLocalName(hrNode, 'Value')))
                : NaN;
              if (Number.isFinite(hrVal) && hrVal > 20 && hrVal < 250) {
                hrSum += hrVal;
                hrCount++;
              }
            }
          }
        }

        if (firstTime && totalSeconds > 0) {
          const day = instantToDay(firstTime, userTimezone);
          const cleanSport = stripNullBytes(sport);
          records.push({
            category: 'workouts',
            date: day,
            origin: 'tcx',
            payload: {
              type: 'Workout',
              activityType: cleanSport,
              duration: Math.round(totalSeconds),
              ...(totalMeters > 0
                ? { distance: Math.round((totalMeters / 1000) * 1000) / 1000 }
                : {}),
              ...(totalCalories > 0
                ? { caloriesBurned: Math.round(totalCalories) }
                : {}),
              ...(hrCount > 0
                ? { avg_heart_rate: Math.round(hrSum / hrCount) }
                : {}),
              date: day,
              timestamp: firstTime,
              source: GOOGLE_TAKEOUT_SOURCE,
              source_id: makeWorkoutSourceId(day, cleanSport, firstTime),
            },
          });
        }
      } catch {
        filesIgnored++;
        warnings.push(`Skipped unreadable TCX file: ${baseName}`);
      }
    } else if (lowerBase.endsWith('.csv')) {
      const rows = parseCsvRows(file.content);
      if (rows.length === 0) {
        filesIgnored++;
        continue;
      }
      const headerNames = Object.keys(rows[0]);
      const headers = new Set(headerNames.map((h) => h.trim()));
      const fileDay =
        baseName.match(/^(\d{4}-\d{2}-\d{2})\.csv$/i)?.[1] ?? null;
      const dailyColumns = findDailyActivityColumns(headerNames);

      // Google Health: UserSleeps_*.csv
      if (headers.has('sleep_id') && headers.has('sleep_start')) {
        sawGoogleHealth = true;
        filesRecognized++;
        ghSleepRows.push(...rows);
      } else if (
        headers.has('sleep_id') &&
        headers.has('sleep_stage_type') &&
        headers.has('sleep_stage_start')
      ) {
        sawGoogleHealth = true;
        filesRecognized++;
        for (const r of rows) {
          const sid = r.sleep_id?.trim();
          const st = r.sleep_stage_start?.trim();
          const et = r.sleep_stage_end?.trim();
          const stageName = (r.sleep_stage_type ?? '').trim().toUpperCase();
          const stageCode =
            stageName === 'AWAKE'
              ? 1
              : stageName === 'LIGHT'
                ? 4
                : stageName === 'DEEP'
                  ? 5
                  : stageName === 'REM'
                    ? 6
                    : 2;
          if (sid && st && et) {
            const list = ghSleepStagesBySleepId.get(sid) ?? [];
            list.push(toCanonicalSleepStage(stageCode, st, et));
            ghSleepStagesBySleepId.set(sid, list);
          }
        }
      } else if (headers.has('sleep_id') && headers.has('overall_score')) {
        sawGoogleHealth = true;
        filesRecognized++;
        for (const r of rows) {
          const sid = r.sleep_id?.trim();
          const score = Number(r.overall_score);
          if (sid && Number.isFinite(score) && score >= 0) {
            ghSleepScoreBySleepId.set(sid, score);
          }
        }
      } else if (
        headers.has('exercise_id') &&
        headers.has('exercise_start') &&
        headers.has('activity_name')
      ) {
        sawGoogleHealth = true;
        filesRecognized++;
        for (const r of rows) {
          const st = r.exercise_start?.trim();
          const et = r.exercise_end?.trim();
          if (!st || !et) continue;
          const durSec = Math.max(
            0,
            Math.round((Date.parse(et) - Date.parse(st)) / 1000)
          );
          if (durSec <= 0) continue;
          const day = instantToDay(st, userTimezone);
          const cal = Number(
            r.tracker_total_calories || r.manually_logged_total_calories
          );
          const distMm = Number(
            r.tracker_total_distance_mm || r.manually_logged_total_distance_mm
          );
          const cleanAct = stripNullBytes(r.activity_name?.trim() || 'Workout');
          records.push({
            category: 'workouts',
            date: day,
            origin: 'csv',
            payload: {
              type: 'Workout',
              activityType: cleanAct,
              duration: durSec,
              ...(Number.isFinite(cal) && cal > 0
                ? { caloriesBurned: Math.round(cal) }
                : {}),
              ...(Number.isFinite(distMm) && distMm > 0
                ? { distance: Math.round((distMm / 1_000_000) * 1000) / 1000 }
                : {}),
              date: day,
              timestamp: st,
              source: GOOGLE_TAKEOUT_SOURCE,
              source_id: makeWorkoutSourceId(day, cleanAct, st),
            },
          });
        }
      } else if (headers.has('timestamp') && headers.has('beats per minute')) {
        // Google Health: Physical Activity_GoogleData/Heart Rate/heart_rate_*.csv
        sawGoogleHealth = true;
        filesRecognized++;
        for (const r of rows) {
          const ts = r.timestamp?.trim();
          const bpm = Number(r['beats per minute']);
          if (!ts || !Number.isFinite(bpm) || bpm <= 20 || bpm >= 250) continue;
          const day = instantToDay(ts, userTimezone);
          const existing = hrValuesByDay.get(day);
          if (!existing) {
            hrValuesByDay.set(day, { sum: bpm, count: 1, min: bpm, iso: ts });
          } else {
            existing.sum += bpm;
            existing.count += 1;
            if (bpm < existing.min) existing.min = bpm;
          }
        }
      } else if (headers.has('timestamp') && headers.has('steps')) {
        // Google Health: Physical Activity_GoogleData/Steps/steps_*.csv
        sawGoogleHealth = true;
        filesRecognized++;
        for (const r of rows) {
          const ts = r.timestamp?.trim();
          const steps = Number(r.steps);
          if (!ts || !Number.isFinite(steps) || steps <= 0) continue;
          const day = instantToDay(ts, userTimezone);
          csvStepsByDay.set(day, (csvStepsByDay.get(day) ?? 0) + steps);
        }
      } else if (
        headers.has('Step count') ||
        headers.has('Move Minutes count') ||
        headers.has('Average weight (kg)') ||
        (fileDay &&
          (dailyColumns.steps || dailyColumns.calories || dailyColumns.weight))
      ) {
        // Google Fit: Daily activity metrics/*.csv
        sawFit = true;
        filesRecognized++;
        if (!DAILY_KNOWN_HEADERS.some((h) => headers.has(h))) {
          warnOncePerHeaderRow(
            headerNames,
            `Steps were not imported from ${baseName} because its step column was not recognized.`
          );
        }
        for (const r of rows) {
          const day =
            fileDay ??
            (r.Date?.trim().slice(0, 10) ||
              (r['Start time']
                ? instantToDay(r['Start time'], userTimezone)
                : null));
          if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
          const steps = Number(dailyColumns.steps && r[dailyColumns.steps]);
          if (Number.isFinite(steps) && steps > 0) {
            csvStepsByDay.set(day, (csvStepsByDay.get(day) ?? 0) + steps);
          }
          const kcal = Number(
            dailyColumns.calories && r[dailyColumns.calories]
          );
          if (Number.isFinite(kcal) && kcal > 0) {
            csvCaloriesByDay.set(day, (csvCaloriesByDay.get(day) ?? 0) + kcal);
          }
          const weightKg = Number(
            dailyColumns.weight && r[dailyColumns.weight]
          );
          if (
            Number.isFinite(weightKg) &&
            weightKg > 0 &&
            weightKg < 500 &&
            !latestWeightByDay.has(day)
          ) {
            latestWeightByDay.set(day, {
              ts: Date.parse(`${day}T12:00:00Z`),
              kg: weightKg,
              iso: `${day}T12:00:00Z`,
            });
          }
        }
      } else {
        filesIgnored++;
        warnOncePerHeaderRow(
          headerNames,
          `Skipped CSV with an unrecognized format: ${baseName}.`
        );
      }
    } else {
      filesIgnored++;
    }
  }

  // Materialize daily steps (prefer raw JSON > derived JSON > CSV)
  const allStepDays = new Set([
    ...rawStepsByDay.keys(),
    ...derivedStepsByDay.keys(),
    ...csvStepsByDay.keys(),
  ]);
  for (const day of allStepDays) {
    const steps =
      rawStepsByDay.get(day) ??
      derivedStepsByDay.get(day) ??
      csvStepsByDay.get(day) ??
      0;
    if (steps > 0) {
      records.push({
        category: 'steps',
        date: day,
        payload: {
          type: 'steps',
          value: Math.round(steps),
          unit: 'count',
          date: day,
          timestamp: `${day}T12:00:00Z`,
          source: GOOGLE_TAKEOUT_SOURCE,
        },
      });
    }
  }

  // Materialize total daily calories (Google Fit expended / Daily Activity Metrics include BMR)
  const allCalDays = new Set([
    ...rawActiveCaloriesByDay.keys(),
    ...derivedActiveCaloriesByDay.keys(),
    ...csvCaloriesByDay.keys(),
  ]);
  for (const day of allCalDays) {
    const kcal =
      rawActiveCaloriesByDay.get(day) ??
      derivedActiveCaloriesByDay.get(day) ??
      csvCaloriesByDay.get(day) ??
      0;
    if (kcal > 0) {
      records.push({
        category: 'calories',
        date: day,
        payload: {
          type: 'total_calories',
          value: Math.round(kcal),
          unit: 'kcal',
          date: day,
          timestamp: `${day}T12:00:00Z`,
          source: GOOGLE_TAKEOUT_SOURCE,
        },
      });
    }
  }

  // Materialize hydration
  const allWaterDays = new Set([
    ...rawHydrationMlByDay.keys(),
    ...derivedHydrationMlByDay.keys(),
  ]);
  for (const day of allWaterDays) {
    const ml =
      rawHydrationMlByDay.get(day) ?? derivedHydrationMlByDay.get(day) ?? 0;
    if (ml > 0) {
      records.push({
        category: 'hydration',
        date: day,
        payload: {
          type: 'water',
          value: Math.round(ml),
          unit: 'ml',
          date: day,
          timestamp: `${day}T12:00:00Z`,
          source: GOOGLE_TAKEOUT_SOURCE,
        },
      });
    }
  }

  // Materialize measurements (weight, body fat, height, bmr)
  for (const [day, v] of latestWeightByDay) {
    records.push({
      category: 'measurements',
      date: day,
      payload: {
        type: 'weight',
        value: Math.round(v.kg * 100) / 100,
        unit: 'kg',
        date: day,
        timestamp: v.iso,
        source: GOOGLE_TAKEOUT_SOURCE,
      },
    });
  }
  for (const [day, v] of latestBodyFatByDay) {
    records.push({
      category: 'measurements',
      date: day,
      payload: {
        type: 'body_fat',
        value: Math.round(v.pct * 10) / 10,
        unit: '%',
        date: day,
        timestamp: v.iso,
        source: GOOGLE_TAKEOUT_SOURCE,
      },
    });
  }
  for (const [day, v] of latestHeightByDay) {
    records.push({
      category: 'measurements',
      date: day,
      payload: {
        type: 'height',
        value: v.cm,
        unit: 'cm',
        date: day,
        timestamp: v.iso,
        source: GOOGLE_TAKEOUT_SOURCE,
      },
    });
  }
  for (const [day, v] of latestBmrByDay) {
    records.push({
      category: 'measurements',
      date: day,
      payload: {
        type: 'bmr',
        value: Math.round(v.kcal),
        unit: 'kcal',
        date: day,
        timestamp: v.iso,
        source: GOOGLE_TAKEOUT_SOURCE,
      },
    });
  }

  // Materialize daily resting/min heart rate
  for (const [day, hr] of hrValuesByDay) {
    records.push({
      category: 'heart_rate',
      date: day,
      payload: {
        type: 'resting_heart_rate',
        value: Math.round(hr.min),
        unit: 'bpm',
        date: day,
        timestamp: hr.iso,
        source: GOOGLE_TAKEOUT_SOURCE,
      },
    });
  }

  // Cluster Google Fit sleep segments into sessions (gap > 4h starts a new session)
  if (sleepSegments.length > 0) {
    sleepSegments.sort((a, b) => a.startMs - b.startMs);
    const GAP_MS = 4 * 60 * 60 * 1000;
    let current: typeof sleepSegments = [];
    const flushSleep = () => {
      if (current.length === 0) return;
      const startMs = current[0].startMs;
      const endMs = Math.max(...current.map((s) => s.endMs));
      const totalSec = Math.round((endMs - startMs) / 1000);
      let deep = 0;
      let light = 0;
      let rem = 0;
      let awake = 0;
      let asleep = 0;
      const stageEvents: CanonicalSleepStageEvent[] = [];
      for (const s of current) {
        const dur = Math.max(0, Math.round((s.endMs - s.startMs) / 1000));
        if (s.stage === 1) awake += dur;
        else {
          asleep += dur;
          if (s.stage === 4) light += dur;
          else if (s.stage === 5) deep += dur;
          else if (s.stage === 6) rem += dur;
        }
        stageEvents.push(
          toCanonicalSleepStage(
            s.stage,
            new Date(s.startMs).toISOString(),
            new Date(s.endMs).toISOString()
          )
        );
      }
      if (asleep > 0 || totalSec >= 1800) {
        const bedtime = new Date(startMs).toISOString();
        const wakeTime = new Date(endMs).toISOString();
        const day = instantToDay(wakeTime, userTimezone);
        records.push({
          category: 'sleep',
          date: day,
          payload: {
            type: 'SleepSession',
            date: day,
            timestamp: bedtime,
            bedtime,
            wake_time: wakeTime,
            duration_in_seconds: totalSec,
            time_asleep_in_seconds: asleep || totalSec,
            deep_sleep_seconds: deep,
            light_sleep_seconds: light,
            rem_sleep_seconds: rem,
            awake_sleep_seconds: awake,
            stage_events: stageEvents,
            source: GOOGLE_TAKEOUT_SOURCE,
          },
        });
      }
      current = [];
    };

    for (const seg of sleepSegments) {
      if (
        current.length > 0 &&
        seg.startMs - current[current.length - 1].endMs > GAP_MS
      ) {
        flushSleep();
      }
      current.push(seg);
    }
    flushSleep();
  }

  // Materialize Google Health sleeps
  for (const r of ghSleepRows) {
    const sid = r.sleep_id?.trim();
    const st = r.sleep_start?.trim();
    const et = r.sleep_end?.trim();
    if (!st || !et) continue;
    const durMin = Number(r.minutes_in_sleep_period);
    const asleepMin = Number(r.minutes_asleep);
    const durationSec = Number.isFinite(durMin)
      ? Math.round(durMin * 60)
      : Math.max(0, Math.round((Date.parse(et) - Date.parse(st)) / 1000));
    const asleepSec = Number.isFinite(asleepMin)
      ? Math.round(asleepMin * 60)
      : durationSec;
    const stages = sid ? (ghSleepStagesBySleepId.get(sid) ?? []) : [];
    const score = sid ? ghSleepScoreBySleepId.get(sid) : undefined;
    const day = instantToDay(et, userTimezone);
    records.push({
      category: 'sleep',
      date: day,
      payload: {
        type: 'SleepSession',
        date: day,
        timestamp: st,
        bedtime: st,
        wake_time: et,
        duration_in_seconds: durationSec,
        time_asleep_in_seconds: asleepSec,
        ...(score !== undefined ? { sleep_score: score } : {}),
        stage_events: stages,
        source: GOOGLE_TAKEOUT_SOURCE,
      },
    });
  }

  // Deduplicate workouts that represent the same session across Activities/*.tcx and All sessions/*.json
  const dedupedRecords: NormalizedTakeoutHealthRecord[] = [];
  type SeenWorkout = {
    ts: number;
    dur: number;
    origin?: string;
    sourceId?: string;
  };
  const seenWorkouts = new Map<string, SeenWorkout[]>();
  const dedupStartWindowMs = 2 * 60 * 1000;
  const isDuplicateWorkout = (
    rec: NormalizedTakeoutHealthRecord,
    seenList: SeenWorkout[],
    ts: number,
    dur: number,
    sourceId: string | undefined
  ): boolean =>
    seenList.some((w) => {
      if (sourceId && w.sourceId === sourceId) return true;
      if (
        !rec.origin ||
        !w.origin ||
        rec.origin === w.origin ||
        !Number.isFinite(ts) ||
        !Number.isFinite(w.ts) ||
        Math.abs(ts - w.ts) > dedupStartWindowMs
      ) {
        return false;
      }
      // Require overlapping intervals and matching duration so distinct nearby sessions stay separate
      const endMs = ts + dur * 1000;
      const wEndMs = w.ts + w.dur * 1000;
      if (ts >= wEndMs || w.ts >= endMs) return false;
      const maxDur = Math.max(dur, w.dur);
      const durTol = Math.max(60, Math.round(maxDur * 0.1));
      return Math.abs(dur - w.dur) <= durTol;
    });

  // Sort workout records deterministically by timestamp, then source_id, so dedup is order-independent
  const orderedRecords = [
    ...records.filter((r) => r.category !== 'workouts'),
    ...records
      .filter((r) => r.category === 'workouts')
      .sort((a, b) => {
        const ta = String(a.payload.timestamp ?? '');
        const tb = String(b.payload.timestamp ?? '');
        if (ta !== tb) return ta < tb ? -1 : 1;
        const sa = String(a.payload.source_id ?? '');
        const sb = String(b.payload.source_id ?? '');
        return sa < sb ? -1 : sa > sb ? 1 : 0;
      }),
  ];

  let truncatedForCap = false;
  for (const rec of orderedRecords) {
    if (filter?.categories && !filter.categories.has(rec.category)) {
      continue;
    }
    if (filter?.startDate && rec.date < filter.startDate) {
      continue;
    }
    if (filter?.endDate && rec.date > filter.endDate) {
      continue;
    }
    if (rec.category !== 'workouts') {
      if (dedupedRecords.length >= MAX_TOTAL_RECORDS) {
        truncatedForCap = true;
        break;
      }
      dedupedRecords.push(rec);
      continue;
    }
    const activity = String(rec.payload.activityType ?? '').toLowerCase();
    const ts = Date.parse(String(rec.payload.timestamp ?? ''));
    const dur = Number(rec.payload.duration ?? 0);
    const sourceId =
      typeof rec.payload.source_id === 'string'
        ? rec.payload.source_id
        : undefined;
    const bucketKey = `${rec.date}\0${activity}`;
    const seenList = seenWorkouts.get(bucketKey) ?? [];
    const duplicate = isDuplicateWorkout(rec, seenList, ts, dur, sourceId);
    if (duplicate) continue;
    if (dedupedRecords.length >= MAX_TOTAL_RECORDS) {
      truncatedForCap = true;
      break;
    }
    seenList.push({ ts, dur, origin: rec.origin, sourceId });
    seenWorkouts.set(bucketKey, seenList);
    dedupedRecords.push(rec);
  }
  if (truncatedForCap) {
    warnings.push(
      `Import truncated to ${MAX_TOTAL_RECORDS} normalized records per request.`
    );
  }

  const counts = emptyCounts();
  let minDate: string | null = null;
  let maxDate: string | null = null;
  for (const rec of dedupedRecords) {
    counts[rec.category] += 1;
    if (!minDate || rec.date < minDate) minDate = rec.date;
    if (!maxDate || rec.date > maxDate) maxDate = rec.date;
  }

  const detectedFormat =
    sawFit && sawGoogleHealth
      ? 'mixed'
      : sawFit
        ? 'google_fit'
        : sawGoogleHealth
          ? 'google_health'
          : 'unknown';

  return {
    detectedFormat,
    filesRecognized,
    filesIgnored,
    minDate,
    maxDate,
    counts,
    warnings,
    records: dedupedRecords,
    truncated: truncatedForCap,
  };
}
