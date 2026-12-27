import Papa from 'papaparse';
import type {
  CsvDelimiterChoice,
  CsvQuoteChar,
  DecimalFormatChoice,
} from './csvFormat.ts';
import { readNumberCell, type DecimalFormat } from './csvValue.ts';

export type WorkoutAppId =
  | 'hevy'
  | 'fitnotes_android'
  | 'fitnotes_ios'
  | 'strong'
  | 'stronglifts'
  | 'fitbod'
  | 'jefit'
  | 'liftosaur';

export interface WorkoutAppParsedSet {
  set_number: number;
  set_type?: string;
  reps?: number;
  weight?: number;
  duration_min?: number;
  notes?: string;
}

export interface WorkoutAppParsedEntry {
  sessionKey?: string;
  entry_date: string;
  exercise_name: string;
  preset_name?: string;
  entry_notes?: string;
  exercise_category?: string;
  distance?: number;
  workout_effort?: number;
  sets: WorkoutAppParsedSet[];
}

export interface WorkoutAppImportOptions {
  targetWeightUnit: 'kg' | 'lbs';
  targetDistanceUnit: 'km' | 'miles';
  /** Unit assumed when the export column has no explicit unit (e.g. Strong, JEFIT). */
  fallbackWeightUnit?: 'kg' | 'lbs';
  /** Unit assumed when distance has no explicit unit (e.g. Strong). */
  fallbackDistanceUnit?: 'km' | 'miles';
  delimiter?: CsvDelimiterChoice;
  decimal?: DecimalFormatChoice;
  dateFormat?: string;
  quoteChar?: CsvQuoteChar;
}

export interface WorkoutAppImportParseResult {
  detectedApp: WorkoutAppId | null;
  entries: WorkoutAppParsedEntry[];
  exerciseNames: string[];
  totalSets: number;
  skippedRows: number;
  weightUnitDetected: 'kg' | 'lbs' | 'mixed' | 'unknown';
}

const LB_PER_KG = 2.20462262185;
const KM_PER_MILE = 1.609344;

const normalizeHeader = (h: string): string =>
  String(h ?? '')
    .replace(/^\uFEFF/, '')
    .toLowerCase()
    .replace(/#/g, ' no ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const parseNum = (
  raw: string | undefined | null,
  decimal: DecimalFormat = 'us'
): number | undefined => {
  if (raw == null) return undefined;
  const trimmed = String(raw).trim();
  if (!trimmed) return undefined;
  const cell = readNumberCell(trimmed, decimal);
  return cell.ok ? cell.value : undefined;
};

const convertWeight = (
  value: number | undefined,
  fromUnit: 'kg' | 'lbs',
  toUnit: 'kg' | 'lbs'
): number | undefined => {
  if (value === undefined || !Number.isFinite(value)) return undefined;
  if (fromUnit === toUnit) return Math.round(value * 100) / 100;
  const converted = fromUnit === 'kg' ? value * LB_PER_KG : value / LB_PER_KG;
  return Math.round(converted * 100) / 100;
};

const convertDistance = (
  value: number | undefined,
  fromUnit: 'km' | 'miles' | 'm',
  toUnit: 'km' | 'miles'
): number | undefined => {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  const km =
    fromUnit === 'km'
      ? value
      : fromUnit === 'm'
        ? value / 1000
        : value * KM_PER_MILE;
  const out = toUnit === 'km' ? km : km / KM_PER_MILE;
  return Math.round(out * 1000) / 1000;
};

/** Parse "HH:MM:SS", "MM:SS", or numeric seconds into minutes. */
const parseDurationMinutes = (
  raw: string | undefined | null
): number | undefined => {
  if (!raw) return undefined;
  const s = String(raw).trim();
  if (!s) return undefined;
  if (s.includes(':')) {
    const parts = s.split(':').map((p) => Number(p.trim()));
    if (parts.some((p) => !Number.isFinite(p))) return undefined;
    if (parts.length === 3) {
      const [h = 0, m = 0, sec = 0] = parts;
      const mins = h * 60 + m + sec / 60;
      return mins > 0 ? Math.round(mins * 100) / 100 : undefined;
    }
    if (parts.length === 2) {
      const [m = 0, sec = 0] = parts;
      const mins = m + sec / 60;
      return mins > 0 ? Math.round(mins * 100) / 100 : undefined;
    }
  }
  const secs = parseNum(s);
  if (secs === undefined || secs <= 0) return undefined;
  return Math.round((secs / 60) * 100) / 100;
};

const MONTH_ALIASES: Record<string, number> = {
  jan: 1,
  janv: 1,
  ene: 1,
  feb: 2,
  fev: 2,
  fevr: 2,
  mar: 3,
  mars: 3,
  apr: 4,
  avr: 4,
  abr: 4,
  may: 5,
  mai: 5,
  jun: 6,
  juin: 6,
  jul: 7,
  juil: 7,
  aug: 8,
  aout: 8,
  ago: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
  dic: 12,
  dez: 12,
};

/** Extract YYYY-MM-DD from ISO, YYYY-MM-DD, DD/MM/YYYY, MM/DD/YYYY, or Hevy localized dates. */
const parseCalendarDay = (
  raw: string | undefined | null,
  dateFormatHint?: string
): string | null => {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s) return null;

  // ISO or YYYY-MM-DD / YYYY/MM/DD prefix
  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s]|$)/);
  if (isoMatch) {
    const [, y = '', mRaw = '', dRaw = ''] = isoMatch;
    const m = mRaw.padStart(2, '0');
    const d = dRaw.padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  // DD/MM/YYYY or MM/DD/YYYY (respecting user dateFormatHint when ambiguous)
  const slashOrDash = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[T\s]|$)/);
  if (slashOrDash) {
    const p1 = Number(slashOrDash[1]);
    const p2 = Number(slashOrDash[2]);
    const y = slashOrDash[3] ?? '';
    const preferDmy = dateFormatHint?.toLowerCase().startsWith('dd') ?? p1 > 12;
    let day: number;
    let mon: number;
    if (p1 > 12 && p2 <= 12) {
      day = p1;
      mon = p2;
    } else if (p2 > 12 && p1 <= 12) {
      mon = p1;
      day = p2;
    } else if (preferDmy) {
      day = p1;
      mon = p2;
    } else {
      mon = p1;
      day = p2;
    }
    if (mon >= 1 && mon <= 12 && day >= 1 && day <= 31) {
      return `${y}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // Hevy / localized "3 févr. 2026, 18:00" or "03 Feb 2026, 18:00"
  const stripped = s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const dmyWord = stripped.match(/(\d{1,2})\s+([a-z]+)\.?\s+(\d{4})/);
  if (dmyWord) {
    const day = Number(dmyWord[1]);
    const monWord = dmyWord[2] ?? '';
    const mon =
      MONTH_ALIASES[monWord.slice(0, 4)] ?? MONTH_ALIASES[monWord.slice(0, 3)];
    const year = dmyWord[3] ?? '';
    if (mon && day >= 1 && day <= 31) {
      return `${year}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  const mdyWord = stripped.match(/([a-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})/);
  if (mdyWord) {
    const monWord = mdyWord[1] ?? '';
    const mon =
      MONTH_ALIASES[monWord.slice(0, 4)] ?? MONTH_ALIASES[monWord.slice(0, 3)];
    const day = Number(mdyWord[2]);
    const year = mdyWord[3] ?? '';
    if (mon && day >= 1 && day <= 31) {
      return `${year}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  const parsed = Date.parse(s);
  if (Number.isFinite(parsed)) {
    const dt = new Date(parsed);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return null;
};

export function detectWorkoutAppFromHeaders(
  rawHeaders: string[]
): WorkoutAppId | null {
  const set = new Set(rawHeaders.map(normalizeHeader));
  const hasAll = (req: string[]) => req.every((h) => set.has(h));

  if (
    hasAll(['title', 'start time', 'exercise title', 'set index', 'set type'])
  ) {
    return 'hevy';
  }
  if (
    hasAll(['workout datetime', 'exercise', 'is warmup set', 'completed reps'])
  ) {
    return 'liftosaur';
  }
  if (
    hasAll(['date', 'exercise', 'category', 'weight kg', 'weight lbs', 'reps'])
  ) {
    return 'fitnotes_ios';
  }
  if (
    hasAll(['date', 'exercise', 'category', 'weight', 'weight unit', 'reps'])
  ) {
    return 'fitnotes_android';
  }
  if (hasAll(['date', 'workout name', 'exercise name', 'set order'])) {
    return 'strong';
  }
  if (
    (set.has('date') || set.has('date yyyy mm dd')) &&
    set.has('exercise') &&
    (set.has('set 1 reps') ||
      set.has('set 1 kg') ||
      set.has('set 1 lb') ||
      set.has('set 1 lbs'))
  ) {
    return 'stronglifts';
  }
  if (
    hasAll(['date', 'exercise']) &&
    (set.has('weight kg') || set.has('iswarmup') || set.has('duration s'))
  ) {
    return 'fitbod';
  }
  if (
    (set.has('date') || set.has('starttime')) &&
    (set.has('exercisename') || set.has('exercise')) &&
    set.has('logs')
  ) {
    return 'jefit';
  }
  return null;
}

function normalizeSetType(raw: string | undefined | null): string | undefined {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (!s || s === 'normal' || s === 'working') return 'working';
  if (s === 'w' || s === 'warmup' || s === 'warm-up' || s === 'warm up') {
    return 'warmup';
  }
  if (s === 'd' || s === 'drop' || s === 'dropset' || s === 'drop set') {
    return 'drop_set';
  }
  if (s === 'f' || s === 'failure' || s === 'to failure') {
    return 'failure';
  }
  return 'working';
}

function buildCsvMatrix(
  csvText: string,
  delimiterChoice: CsvDelimiterChoice = 'auto',
  quoteChar: CsvQuoteChar = '"'
): string[][] {
  const clean = csvText.replace(/^\uFEFF/, '');
  let delimiter: string;
  if (delimiterChoice !== 'auto') {
    delimiter = delimiterChoice;
  } else {
    const firstLine = clean.split(/\r?\n/, 1)[0] ?? '';
    const semiCount = (firstLine.match(/;/g) ?? []).length;
    const commaCount = (firstLine.match(/,/g) ?? []).length;
    delimiter = semiCount > commaCount ? ';' : ',';
  }
  const parsed = Papa.parse<string[]>(clean, {
    delimiter,
    quoteChar,
    skipEmptyLines: true,
  });
  return parsed.data;
}

function groupRowsIntoEntries(
  items: Array<{
    sessionKey: string;
    entry_date: string;
    exercise_name: string;
    preset_name?: string;
    entry_notes?: string;
    exercise_category?: string;
    distance?: number;
    workout_effort?: number;
    set: WorkoutAppParsedSet;
  }>
): WorkoutAppParsedEntry[] {
  const groups = new Map<string, WorkoutAppParsedEntry>();
  for (const item of items) {
    const key = `${item.sessionKey}::${item.exercise_name.toLowerCase()}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        sessionKey: item.sessionKey,
        entry_date: item.entry_date,
        exercise_name: item.exercise_name,
        ...(item.preset_name ? { preset_name: item.preset_name } : {}),
        ...(item.entry_notes ? { entry_notes: item.entry_notes } : {}),
        ...(item.exercise_category
          ? { exercise_category: item.exercise_category }
          : {}),
        ...(item.distance !== undefined ? { distance: item.distance } : {}),
        ...(item.workout_effort !== undefined
          ? { workout_effort: item.workout_effort }
          : {}),
        sets: [],
      };
      groups.set(key, group);
    } else {
      if (item.distance !== undefined) {
        group.distance =
          Math.round(((group.distance ?? 0) + item.distance) * 1000) / 1000;
      }
      if (!group.entry_notes && item.entry_notes) {
        group.entry_notes = item.entry_notes;
      }
    }
    group.sets.push({
      ...item.set,
      set_number: group.sets.length + 1,
    });
  }
  return Array.from(groups.values());
}

export function parseWorkoutAppCsv(
  csvText: string,
  options: WorkoutAppImportOptions
): WorkoutAppImportParseResult {
  const matrix = buildCsvMatrix(
    csvText,
    options.delimiter ?? 'auto',
    options.quoteChar ?? '"'
  );
  const decimal: DecimalFormat = options.decimal === 'eu' ? 'eu' : 'us';
  const num = (raw: string | undefined | null) => parseNum(raw, decimal);
  const calDay = (raw: string | undefined | null) =>
    parseCalendarDay(raw, options.dateFormat);
  if (matrix.length < 2) {
    return {
      detectedApp: null,
      entries: [],
      exerciseNames: [],
      totalSets: 0,
      skippedRows: 0,
      weightUnitDetected: 'unknown',
    };
  }

  const rawHeaders = matrix[0] ?? [];
  const detectedApp = detectWorkoutAppFromHeaders(rawHeaders);
  if (!detectedApp) {
    return {
      detectedApp: null,
      entries: [],
      exerciseNames: [],
      totalSets: 0,
      skippedRows: 0,
      weightUnitDetected: 'unknown',
    };
  }

  const colIndex = new Map<string, number>();
  rawHeaders.forEach((h, idx) => {
    const n = normalizeHeader(h);
    if (!colIndex.has(n)) colIndex.set(n, idx);
  });
  const get = (row: string[], ...names: string[]): string => {
    for (const name of names) {
      const idx = colIndex.get(name);
      if (idx !== undefined && row[idx] !== undefined) {
        return String(row[idx]).trim();
      }
    }
    return '';
  };

  const unitsSeen = new Set<'kg' | 'lbs'>();
  const collected: Parameters<typeof groupRowsIntoEntries>[0] = [];
  let skippedRows = 0;
  const fallbackWeight = options.fallbackWeightUnit ?? options.targetWeightUnit;
  const fallbackDist =
    options.fallbackDistanceUnit ?? options.targetDistanceUnit;

  for (const row of matrix.slice(1)) {
    if (!row || row.every((c) => !String(c ?? '').trim())) continue;

    if (detectedApp === 'hevy') {
      const day = calDay(get(row, 'start time'));
      const exercise = get(row, 'exercise title');
      if (!day || !exercise) {
        skippedRows++;
        continue;
      }
      const wKg = num(get(row, 'weight kg'));
      const wLbs = num(get(row, 'weight lbs'));
      const srcUnit: 'kg' | 'lbs' = wKg !== undefined ? 'kg' : 'lbs';
      const rawWeight = wKg ?? wLbs;
      if (rawWeight !== undefined) unitsSeen.add(srcUnit);
      const distKm = num(get(row, 'distance km'));
      const distMi = num(get(row, 'distance miles'));
      const rpe = num(get(row, 'rpe'));
      collected.push({
        sessionKey: `${day}|${get(row, 'start time')}|${get(row, 'title')}`,
        entry_date: day,
        exercise_name: exercise,
        preset_name: get(row, 'title') || undefined,
        entry_notes: get(row, 'description') || undefined,
        distance:
          distKm !== undefined
            ? convertDistance(distKm, 'km', options.targetDistanceUnit)
            : distMi !== undefined
              ? convertDistance(distMi, 'miles', options.targetDistanceUnit)
              : undefined,
        workout_effort:
          rpe !== undefined
            ? Math.min(10, Math.max(1, Math.round(rpe)))
            : undefined,
        set: {
          set_number: 1,
          set_type: normalizeSetType(get(row, 'set type')),
          reps: num(get(row, 'reps')),
          weight: convertWeight(rawWeight, srcUnit, options.targetWeightUnit),
          duration_min: parseDurationMinutes(get(row, 'duration seconds')),
          notes: get(row, 'exercise notes') || undefined,
        },
      });
    } else if (detectedApp === 'fitnotes_android') {
      const day = calDay(get(row, 'date'));
      const exercise = get(row, 'exercise');
      if (!day || !exercise) {
        skippedRows++;
        continue;
      }
      const rawUnit = get(row, 'weight unit').toLowerCase();
      const srcUnit: 'kg' | 'lbs' = rawUnit.startsWith('lb') ? 'lbs' : 'kg';
      const rawWeight = num(get(row, 'weight'));
      if (rawWeight !== undefined) unitsSeen.add(srcUnit);
      const rawDist = num(get(row, 'distance'));
      const distUnitRaw = get(row, 'distance unit').toLowerCase();
      const distUnit: 'km' | 'miles' | 'm' = distUnitRaw.startsWith('mi')
        ? 'miles'
        : distUnitRaw === 'm' || distUnitRaw.startsWith('meter')
          ? 'm'
          : 'km';
      collected.push({
        sessionKey: day,
        entry_date: day,
        exercise_name: exercise,
        exercise_category: get(row, 'category') || undefined,
        distance: convertDistance(
          rawDist,
          distUnit,
          options.targetDistanceUnit
        ),
        set: {
          set_number: 1,
          set_type: 'working',
          reps: num(get(row, 'reps')),
          weight: convertWeight(rawWeight, srcUnit, options.targetWeightUnit),
          duration_min: parseDurationMinutes(get(row, 'time')),
          notes: get(row, 'comment') || undefined,
        },
      });
    } else if (detectedApp === 'fitnotes_ios') {
      const day = calDay(get(row, 'date'));
      const exercise = get(row, 'exercise');
      if (!day || !exercise) {
        skippedRows++;
        continue;
      }
      const wKg = num(get(row, 'weight kg'));
      const wLbs = num(get(row, 'weight lbs'));
      const srcUnit: 'kg' | 'lbs' = wKg !== undefined ? 'kg' : 'lbs';
      const rawWeight = wKg ?? wLbs;
      if (rawWeight !== undefined) unitsSeen.add(srcUnit);
      const rawDist = num(get(row, 'distance'));
      const distUnitRaw = get(row, 'distance unit').toLowerCase();
      const distUnit: 'km' | 'miles' | 'm' = distUnitRaw.startsWith('mi')
        ? 'miles'
        : distUnitRaw === 'm'
          ? 'm'
          : 'km';
      collected.push({
        sessionKey: day,
        entry_date: day,
        exercise_name: exercise,
        exercise_category: get(row, 'category') || undefined,
        distance: convertDistance(
          rawDist,
          distUnit,
          options.targetDistanceUnit
        ),
        set: {
          set_number: 1,
          set_type: normalizeSetType(get(row, 'kind')),
          reps: num(get(row, 'reps')),
          weight: convertWeight(rawWeight, srcUnit, options.targetWeightUnit),
          duration_min: parseDurationMinutes(get(row, 'time')),
          notes: get(row, 'notes') || undefined,
        },
      });
    } else if (detectedApp === 'strong') {
      const setOrder = get(row, 'set order').toLowerCase();
      if (setOrder === 'rest timer' || setOrder === 'note') {
        continue;
      }
      const day = calDay(get(row, 'date'));
      const exercise = get(row, 'exercise name');
      if (!day || !exercise) {
        skippedRows++;
        continue;
      }
      const rawWeight = num(get(row, 'weight'));
      if (rawWeight !== undefined) unitsSeen.add(fallbackWeight);
      const rawDist = num(get(row, 'distance'));
      const rpe = num(get(row, 'rpe'));
      collected.push({
        sessionKey: `${day}|${get(row, 'date')}|${get(row, 'workout name')}`,
        entry_date: day,
        exercise_name: exercise,
        preset_name: get(row, 'workout name') || undefined,
        entry_notes: get(row, 'workout notes') || undefined,
        distance: convertDistance(
          rawDist,
          fallbackDist,
          options.targetDistanceUnit
        ),
        workout_effort:
          rpe !== undefined
            ? Math.min(10, Math.max(1, Math.round(rpe)))
            : undefined,
        set: {
          set_number: 1,
          set_type: normalizeSetType(setOrder),
          reps: num(get(row, 'reps')),
          weight: convertWeight(
            rawWeight,
            fallbackWeight,
            options.targetWeightUnit
          ),
          duration_min: parseDurationMinutes(get(row, 'seconds')),
          notes: get(row, 'notes') || undefined,
        },
      });
    } else if (detectedApp === 'stronglifts') {
      const day = calDay(get(row, 'date', 'date yyyy mm dd'));
      const exercise = get(row, 'exercise');
      if (!day || !exercise) {
        skippedRows++;
        continue;
      }
      const workoutLabel = get(row, 'workout name', 'workout');
      for (let s = 1; s <= 10; s++) {
        const reps = num(get(row, `set ${s} reps`));
        const wKg = num(get(row, `set ${s} kg`));
        const wLbs = num(get(row, `set ${s} lb`, `set ${s} lbs`));
        if (
          (reps === undefined || reps <= 0) &&
          wKg === undefined &&
          wLbs === undefined
        ) {
          continue;
        }
        const srcUnit: 'kg' | 'lbs' = wKg !== undefined ? 'kg' : 'lbs';
        const rawWeight = wKg ?? wLbs;
        if (rawWeight !== undefined) unitsSeen.add(srcUnit);
        collected.push({
          sessionKey: `${day}|${workoutLabel}`,
          entry_date: day,
          exercise_name: exercise,
          preset_name: workoutLabel || undefined,
          set: {
            set_number: 1,
            set_type: 'working',
            reps,
            weight: convertWeight(rawWeight, srcUnit, options.targetWeightUnit),
          },
        });
      }
    } else if (detectedApp === 'fitbod') {
      const day = calDay(get(row, 'date'));
      const exercise = get(row, 'exercise');
      if (!day || !exercise) {
        skippedRows++;
        continue;
      }
      const wKg = num(get(row, 'weight kg', 'weight'));
      if (wKg !== undefined) unitsSeen.add('kg');
      const distM = num(get(row, 'distance m'));
      const isWarmup = get(row, 'iswarmup').toLowerCase() === 'true';
      collected.push({
        sessionKey: day,
        entry_date: day,
        exercise_name: exercise,
        distance: convertDistance(distM, 'm', options.targetDistanceUnit),
        set: {
          set_number: 1,
          set_type: isWarmup ? 'warmup' : 'working',
          reps: num(get(row, 'reps')),
          weight: convertWeight(wKg, 'kg', options.targetWeightUnit),
          duration_min: parseDurationMinutes(get(row, 'duration s')),
          notes: get(row, 'note') || undefined,
        },
      });
    } else if (detectedApp === 'jefit') {
      const day = calDay(get(row, 'date', 'starttime'));
      const exercise = get(row, 'exercisename', 'exercise');
      const logs = get(row, 'logs');
      if (!day || !exercise || !logs) {
        skippedRows++;
        continue;
      }
      for (const token of logs.split(',')) {
        const part = token.trim();
        if (!part) continue;
        const [wRaw, rRaw] = part.split('x');
        const rawWeight = num(wRaw);
        const reps = num(rRaw);
        if (rawWeight !== undefined) unitsSeen.add(fallbackWeight);
        collected.push({
          sessionKey: day,
          entry_date: day,
          exercise_name: exercise,
          set: {
            set_number: 1,
            set_type: 'working',
            reps,
            weight: convertWeight(
              rawWeight,
              fallbackWeight,
              options.targetWeightUnit
            ),
          },
        });
      }
    } else if (detectedApp === 'liftosaur') {
      const day = calDay(get(row, 'workout datetime'));
      const exercise = get(row, 'exercise');
      if (!day || !exercise) {
        skippedRows++;
        continue;
      }
      const reps = num(get(row, 'completed reps'));
      const secs = num(get(row, 'completed set time seconds'));
      if (
        (reps === undefined || reps <= 0) &&
        (secs === undefined || secs <= 0)
      ) {
        continue;
      }
      const rawWeight = num(get(row, 'completed weight value'));
      const rawUnit = get(row, 'completed weight unit').toLowerCase();
      const srcUnit: 'kg' | 'lbs' =
        rawUnit === 'lb' || rawUnit === 'lbs' ? 'lbs' : 'kg';
      if (rawWeight !== undefined) unitsSeen.add(srcUnit);
      const program = get(row, 'program');
      const dayName = get(row, 'day name');
      const presetName =
        [program, dayName].filter(Boolean).join(' · ') || undefined;
      collected.push({
        sessionKey: `${get(row, 'workout datetime')}|${presetName ?? ''}`,
        entry_date: day,
        exercise_name: exercise,
        preset_name: presetName,
        set: {
          set_number: 1,
          set_type: get(row, 'is warmup set') === '1' ? 'warmup' : 'working',
          reps: secs && secs > 0 && !(reps && reps > 1) ? undefined : reps,
          weight: convertWeight(rawWeight, srcUnit, options.targetWeightUnit),
          duration_min:
            secs && secs > 0 ? Math.round((secs / 60) * 100) / 100 : undefined,
          notes: get(row, 'notes') || undefined,
        },
      });
    }
  }

  const entries = groupRowsIntoEntries(collected);
  const exerciseNames = Array.from(
    new Set(entries.map((e) => e.exercise_name))
  );
  const totalSets = entries.reduce((sum, e) => sum + e.sets.length, 0);
  const weightUnitDetected: 'kg' | 'lbs' | 'mixed' | 'unknown' =
    unitsSeen.size === 0
      ? 'unknown'
      : unitsSeen.size === 1
        ? (Array.from(unitsSeen)[0] ?? 'unknown')
        : 'mixed';

  return {
    detectedApp,
    entries,
    exerciseNames,
    totalSets,
    skippedRows,
    weightUnitDetected,
  };
}
