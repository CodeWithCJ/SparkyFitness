import { isHormonalBc } from '../cycle/constants.ts';
/**
 * One builder per card. Each takes canonical data (kg, km, kcal) and the
 * person's choices, and returns only what may be shown: a detail that is off
 * never reaches the model, so neither the picture nor the text can carry it.
 * A value that is missing is left out, never shown as zero.
 */
import {
  resolveExerciseModality,
  type ExerciseModality,
} from '../constants/exercise.ts';
import { trimRouteEnds } from '../social/routeTrim.ts';
import { isWarmupSetType } from '../utils/dropSetCalculator.ts';
import { setVolumeKg } from '../utils/exerciseLoad.ts';
import { addDays, compareDays } from '../utils/timezone.ts';
import { shareFormat, type ShareFormat, type ShareUnits } from './format.ts';
import type { ShareCardModel, ShareStat, AnyShareFieldId } from './types.ts';
import type { ShareCardWords } from './words.ts';

export interface ShareContext {
  on: Partial<Record<AnyShareFieldId, boolean>>;
  units: ShareUnits;
  words: ShareCardWords;
}

const has = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const stats = (...list: (ShareStat | false | undefined | '' | null)[]) =>
  list.filter((s): s is ShareStat => !!s && !!s.value);

const stat = (label: string, value: string | false | null | undefined) =>
  value ? { label, value } : null;

const daysBetween = (from: string, to: string) => {
  const ms = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
};

export interface ShareSetInput {
  weight?: number | null;
  reps?: number | null;
  set_type?: string | null;
  is_pr?: boolean | null;
  side?: 'left' | 'right' | null;
  /** Seconds. */
  duration?: number | null;
  /** Km. */
  distance?: number | null;
}

export interface StrengthShareInput {
  name: string;
  date: string;
  durationMinutes?: number | null;
  calories?: number | null;
  avgHeartRate?: number | null;
  notes?: string | null;
  /** The lifter's body weight that day, for bodyweight exercises. */
  bodyWeightKg?: number | null;
  exercises: {
    name: string;
    modality?: string | null;
    category?: string | null;
    loadConvention?: string | null;
    bodyweightPercentage?: number | null;
    sets: ShareSetInput[];
  }[];
}

/**
 * Whether one diary entry shares as a lifting card rather than a cardio card.
 * Weighted holds and carries are lifting even with no reps.
 */
export function isStrengthShareEntry(entry: {
  modality?: string | null;
  category?: string | null;
  distance?: number | string | null;
  sets?: ShareSetInput[] | null;
}): boolean {
  const modality: ExerciseModality = resolveExerciseModality(
    entry.modality,
    entry.category
  );
  const sets = entry.sets ?? [];
  if (modality === 'duration_distance') return false;
  if (modality === 'weight_duration' || modality === 'weight_distance') {
    return sets.some((s) => s.weight || s.reps || s.duration || s.distance);
  }
  return !(Number(entry.distance) > 0) && sets.some((s) => s.reps);
}

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;

export function buildStrengthCard(
  input: StrengthShareInput,
  { on, units, words }: ShareContext
): ShareCardModel {
  const format = shareFormat(units);
  let volume = 0;
  let records = 0;
  const rows = input.exercises.map((exercise) => {
    const sets = exercise.sets.filter(
      (s) => !isWarmupSetType(s.set_type ?? '')
    );
    const modality = resolveExerciseModality(
      exercise.modality,
      exercise.category
    );
    for (const set of sets) {
      volume += setVolumeKg(
        set,
        modality,
        input.bodyWeightKg,
        exercise.loadConvention,
        exercise.bodyweightPercentage
      );
      if (set.is_pr) records += 1;
    }
    const top = [...sets].sort(
      (a, b) =>
        Number(b.weight ?? 0) - Number(a.weight ?? 0) ||
        Number(b.reps ?? 0) - Number(a.reps ?? 0) ||
        Number(b.duration ?? 0) - Number(a.duration ?? 0) ||
        Number(b.distance ?? 0) - Number(a.distance ?? 0)
    )[0];
    // A negative weight is assistance on a bodyweight exercise.
    const load = Number(top?.weight) ? format.weight(Number(top!.weight)) : '';
    // Older timed holds stored their seconds in reps.
    const timedInReps = modality === 'duration' && top?.duration == null;
    const seconds = Number(timedInReps ? top?.reps : top?.duration);
    const reps =
      modality !== 'duration' && has(Number(top?.reps))
        ? format.number(Number(top!.reps))
        : '';
    const best = [
      [reps, load].filter(Boolean).join(' @ '),
      has(seconds) ? clock(seconds) : '',
      has(Number(top?.distance))
        ? format.setDistance(Number(top!.distance))
        : '',
    ]
      .filter(Boolean)
      .join(' · ');
    return {
      label: exercise.name,
      value: [words.setsCount(sets.length), best].filter(Boolean).join(' · '),
    };
  });
  return {
    title: input.name,
    subtitle: input.date,
    stats: stats(
      has(input.durationMinutes) &&
        stat(words.time, words.minutes(Math.round(input.durationMinutes))),
      on.volume && volume > 0 && stat(words.volume, format.weight(volume, 0)),
      on.records && records > 0 && stat(words.records, format.number(records)),
      on.calories &&
        has(input.calories) &&
        stat(words.calories, format.energy(input.calories)),
      on.heartRate &&
        has(input.avgHeartRate) &&
        stat(words.heartRate, format.number(input.avgHeartRate))
    ),
    rows: on.sets ? rows : [],
    note: on.notes ? (input.notes ?? undefined) : undefined,
  };
}

export interface CardioShareInput {
  name: string;
  date: string;
  durationMinutes?: number | null;
  distanceKm?: number | null;
  elevationGainM?: number | null;
  avgHeartRate?: number | null;
  calories?: number | null;
  route?: { lat?: number | null; lon?: number | null }[];
}

export function shareRoute(
  points: CardioShareInput['route'],
  trim: boolean
): { lat: number; lon: number }[] {
  const located = (points ?? []).filter(
    (p): p is { lat: number; lon: number } =>
      typeof p.lat === 'number' && typeof p.lon === 'number'
  );
  return trim ? trimRouteEnds(located) : located;
}

export function buildCardioCard(
  input: CardioShareInput,
  { on, units, words }: ShareContext
): ShareCardModel {
  const format = shareFormat(units);
  const km = input.distanceKm;
  const minutes = input.durationMinutes;
  return {
    title: input.name,
    subtitle: input.date,
    hero: has(km) ? { value: format.distance(km) } : undefined,
    stats: stats(
      has(minutes) && stat(words.time, words.minutes(Math.round(minutes))),
      on.pace &&
        has(km) &&
        has(minutes) &&
        stat(words.pace, format.pace(km, minutes)),
      on.elevation &&
        has(input.elevationGainM) &&
        stat(words.climb, format.elevation(input.elevationGainM)),
      on.heartRate &&
        has(input.avgHeartRate) &&
        stat(words.heartRate, format.number(input.avgHeartRate)),
      on.calories &&
        has(input.calories) &&
        stat(words.calories, format.energy(input.calories))
    ),
    route: on.route ? shareRoute(input.route, !!on.trimRoute) : [],
  };
}

export interface RecordShareInput {
  exerciseName: string;
  date: string;
  weightKg?: number | null;
  reps?: number | null;
  previous?: { weightKg: number; reps: number } | null;
  oneRepMaxKg?: number | null;
  bodyWeightKg?: number | null;
}

export function buildRecordCard(
  input: RecordShareInput,
  { on, units, words }: ShareContext
): ShareCardModel {
  const format = shareFormat(units);
  const lift = (
    weightKg: number | null | undefined,
    reps: number | null | undefined
  ) =>
    [
      has(weightKg) ? format.weight(weightKg) : '',
      has(reps) ? format.number(reps) : '',
    ]
      .filter(Boolean)
      .join(' × ');
  return {
    title: words.recordTitle,
    subtitle: input.date,
    hero: {
      value: lift(input.weightKg, input.reps),
      label: input.exerciseName,
    },
    stats: stats(
      on.previous &&
        input.previous &&
        stat(
          words.previousBest,
          lift(input.previous.weightKg, input.previous.reps)
        ),
      on.oneRepMax &&
        has(input.oneRepMaxKg) &&
        stat(words.oneRepMax, format.weight(input.oneRepMaxKg)),
      on.bodyWeightRatio &&
        has(input.weightKg) &&
        has(input.bodyWeightKg) &&
        stat(
          words.bodyWeightRatio,
          `${format.number(input.weightKg / input.bodyWeightKg, 2)}×`
        )
    ),
  };
}

export interface MealShareInput {
  name: string;
  subtitle: string;
  calories?: number | null;
  protein?: number | null;
  carbs?: number | null;
  fat?: number | null;
  items?: { name: string; amount: string }[];
}

export function buildMealCard(
  input: MealShareInput,
  { on, units, words }: ShareContext
): ShareCardModel {
  const format = shareFormat(units);
  return {
    title: input.name,
    subtitle: input.subtitle,
    hero:
      on.calories && has(input.calories)
        ? { value: format.energy(input.calories) }
        : undefined,
    stats: on.macros
      ? stats(
          has(input.protein) &&
            stat(words.protein, format.grams(input.protein)),
          has(input.carbs) && stat(words.carbs, format.grams(input.carbs)),
          has(input.fat) && stat(words.fat, format.grams(input.fat))
        )
      : [],
    rows: on.items
      ? (input.items ?? []).map((i) => ({ label: i.name, value: i.amount }))
      : [],
  };
}

export interface DayShareInput {
  date: string;
  steps?: number | null;
  exerciseMinutes?: number | null;
  calories?: number | null;
  protein?: number | null;
  carbs?: number | null;
  fat?: number | null;
  recovery?: number | null;
  sleep?: number | null;
  strain?: number | null;
}

export function buildDayCard(
  input: DayShareInput,
  { on, units, words }: ShareContext
): ShareCardModel {
  const format = shareFormat(units);
  const score = (label: string, value: number | null | undefined) =>
    on.scores && has(value) && stat(label, format.number(value));
  return {
    title: words.dayTitle,
    subtitle: input.date,
    hero:
      on.calories && has(input.calories)
        ? { value: format.energy(input.calories), label: words.calories }
        : undefined,
    stats: stats(
      on.steps &&
        has(input.steps) &&
        stat(words.steps, format.number(input.steps)),
      on.exercise &&
        has(input.exerciseMinutes) &&
        stat(words.exercise, words.minutes(Math.round(input.exerciseMinutes))),
      on.macros &&
        has(input.protein) &&
        stat(words.protein, format.grams(input.protein)),
      on.macros &&
        has(input.carbs) &&
        stat(words.carbs, format.grams(input.carbs)),
      on.macros && has(input.fat) && stat(words.fat, format.grams(input.fat)),
      score(words.recovery, input.recovery),
      score(words.sleep, input.sleep),
      score(words.strain, input.strain)
    ),
  };
}

export interface WeekShareInput {
  subtitle: string;
  /** Exercise minutes for each of the seven days, oldest first. */
  dailyExerciseMinutes: number[];
  workouts?: number | null;
  steps?: number | null;
  avgProtein?: number | null;
  weightChangeKg?: number | null;
}

export function buildWeekCard(
  input: WeekShareInput,
  { on, units, words }: ShareContext
): ShareCardModel {
  const format = shareFormat(units);
  return {
    title: words.weekTitle,
    subtitle: input.subtitle,
    bars:
      on.chart && input.dailyExerciseMinutes.some((v) => v > 0)
        ? input.dailyExerciseMinutes
        : [],
    stats: stats(
      on.workouts &&
        has(input.workouts) &&
        stat(words.workouts, format.number(input.workouts)),
      on.steps &&
        has(input.steps) &&
        stat(words.steps, format.number(input.steps)),
      on.protein &&
        has(input.avgProtein) &&
        stat(words.avgProtein, format.grams(input.avgProtein)),
      on.weightChange &&
        typeof input.weightChangeKg === 'number' &&
        stat(words.weightChange, format.weightChange(input.weightChangeKg))
    ),
  };
}

export interface StreakShareInput {
  date: string;
  current: number;
  longest?: number | null;
}

export function buildStreakCard(
  input: StreakShareInput,
  { on, units, words }: ShareContext
): ShareCardModel {
  const format = shareFormat(units);
  return {
    title: words.streakTitle,
    subtitle: input.date,
    hero: { value: format.number(input.current), label: words.daysInARow },
    dots: on.calendar ? input.current : 0,
    stats: stats(
      on.best &&
        has(input.longest) &&
        stat(words.bestStreak, format.number(input.longest))
    ),
  };
}

export interface AwardShareInput {
  date: string;
  /** The badge or the level, in the person's language. */
  name: string;
  /** What it was for, or its tier. */
  detail?: string | null;
  level?: number | null;
  totalXp?: number | null;
  streakWeeks?: number | null;
}

export function buildAwardCard(
  input: AwardShareInput,
  { on, units, words }: ShareContext
): ShareCardModel {
  const format = shareFormat(units);
  return {
    title: words.awardTitle,
    subtitle: on.date ? input.date : undefined,
    hero: { value: input.name, label: input.detail ?? undefined },
    stats: stats(
      on.level &&
        has(input.level) &&
        stat(words.level, format.number(input.level)),
      on.activeWeeks &&
        has(input.streakWeeks) &&
        stat(words.activeWeeks, format.number(input.streakWeeks)),
      on.xp &&
        has(input.totalXp) &&
        stat(words.xp, format.number(input.totalXp))
    ),
  };
}

export type CycleSharePhase =
  'menstrual' | 'follicular' | 'fertile' | 'ovulation' | 'luteal';

export interface CycleShareInput {
  cycleLength?: number | null;
  periodLength?: number | null;
  cycleDay?: number | null;
  phase?: CycleSharePhase | null;
  /** Already written as a date. */
  nextPeriod?: string | null;
  /** The person's discreet mode: no word on the card names a period. */
  discreet?: boolean;
}

/** Cycle length, day and next date only: never symptoms, tests or pregnancy. */
export function buildCycleCard(
  input: CycleShareInput,
  { on, units, words }: ShareContext
): ShareCardModel {
  const format = shareFormat(units);
  const phaseNames: Record<CycleSharePhase, string> = {
    menstrual: words.phaseMenstrual,
    follicular: words.phaseFollicular,
    fertile: words.phaseFertile,
    ovulation: words.phaseOvulation,
    luteal: words.phaseLuteal,
  };
  const dayLabel = input.discreet ? words.discreetCycleDay : words.cycleDay;
  // The graphic follows its own switch; the day and the period arc follow
  // theirs, so nothing switched off can be read off the ring.
  // Its arc and marker are drawn to scale, so it gives the cycle length away.
  const ring =
    on.ring && on.cycleLength && has(input.cycleLength) && has(input.cycleDay)
      ? {
          length: input.cycleLength,
          today: on.cycleDay
            ? {
                day: input.cycleDay,
                text: format.number(input.cycleDay),
                label: dayLabel,
              }
            : undefined,
          periodDays: on.periodLength ? input.periodLength : null,
        }
      : undefined;
  return {
    title: input.discreet ? words.discreetTitle : words.cycleTitle,
    ring,
    stats: stats(
      // A phase name can give away what discreet mode keeps quiet.
      on.phase &&
        !input.discreet &&
        input.phase &&
        stat(words.phase, phaseNames[input.phase]),
      on.cycleLength &&
        has(input.cycleLength) &&
        stat(
          input.discreet ? words.discreetAvgCycle : words.avgCycle,
          words.days(input.cycleLength)
        ),
      on.periodLength &&
        has(input.periodLength) &&
        stat(
          input.discreet ? words.discreetAvgPeriod : words.avgPeriod,
          words.days(input.periodLength)
        ),
      // The ring already shows the day.
      !ring &&
        on.cycleDay &&
        has(input.cycleDay) &&
        stat(dayLabel, format.number(input.cycleDay)),
      on.nextPeriod &&
        input.nextPeriod &&
        stat(
          input.discreet ? words.discreetNextPeriod : words.nextPeriod,
          input.nextPeriod
        )
    ),
  };
}

/** What of a cycle overview may go on a card: nothing guessed or out of date. */
export function cycleShareValues(overview: {
  settings?: {
    avg_cycle_length_override?: number | null;
    avg_period_length_override?: number | null;
    discreet_mode?: boolean | null;
    mode?: string | null;
    birth_control_method?: string | null;
    show_fertile_window?: boolean | null;
  } | null;
  phase: string;
  cycleDay: number | null;
  stats: {
    avgCycleLength: number;
    avgPeriodLength: number;
    sampleSize: number;
  };
  prediction: { cycles: { periodStart: string }[] };
  late: { isLate: boolean };
}) {
  const { settings, stats: measured } = overview;
  const known = measured.sampleSize > 0;
  const predicts = !['pregnant', 'postpartum', 'menopause'].includes(
    settings?.mode ?? 'standard'
  );
  const cycleLength =
    settings?.avg_cycle_length_override ??
    (known ? measured.avgCycleLength : null);
  // The same rule as the screen: no fertile window where it is not shown.
  const noFertility =
    isHormonalBc(settings?.birth_control_method) ||
    settings?.show_fertile_window === false;
  let phase: CycleSharePhase | null =
    predicts && overview.phase !== 'unknown'
      ? (overview.phase as CycleSharePhase)
      : null;
  if (noFertility && (phase === 'fertile' || phase === 'ovulation')) {
    phase =
      (overview.cycleDay ?? 0) <= Math.floor(measured.avgCycleLength / 2)
        ? 'follicular'
        : 'luteal';
  }
  return {
    phase,
    cycleLength,
    periodLength:
      settings?.avg_period_length_override ??
      (known ? measured.avgPeriodLength : null),
    cycleDay: predicts ? overview.cycleDay : null,
    // A date that has passed is not an estimate any more.
    nextPeriodStart:
      predicts && !overview.late.isLate
        ? (overview.prediction.cycles[0]?.periodStart ?? null)
        : null,
    discreet: !!settings?.discreet_mode,
  };
}

export const PROGRESS_PERIODS = ['all', '90', '30'] as const;
export type ProgressPeriod = (typeof PROGRESS_PERIODS)[number];

export interface ProgressShareInput {
  /** Weigh-ins in any order, kg. */
  weights: { date: string; weightKg: number }[];
  today: string;
  period: ProgressPeriod;
  formatDay: (day: string) => string;
  medication?: {
    name: string;
    dose?: string | null;
    startDate?: string | null;
  } | null;
  streakDays?: number | null;
}

/** The weigh-ins a progress card covers, oldest first. */
export function progressSamples(
  weights: ProgressShareInput['weights'],
  today: string,
  period: ProgressPeriod
) {
  const from = period === 'all' ? null : addDays(today, 1 - Number(period));
  return weights
    .filter(
      (w) =>
        has(w.weightKg) &&
        compareDays(w.date, today) <= 0 &&
        (from === null || compareDays(w.date, from) >= 0)
    )
    .sort((a, b) => compareDays(a.date, b.date));
}

export function buildProgressCard(
  input: ProgressShareInput,
  { on, units, words }: ShareContext
): ShareCardModel {
  const format = shareFormat(units);
  const samples = progressSamples(input.weights, input.today, input.period);
  const first = samples[0];
  const last = samples[samples.length - 1];
  const medication = input.medication;
  // The week number counts from the medication start only when it is shown,
  // so the title gives nothing away about a medication that is off.
  const since =
    (on.medication && medication?.startDate) || first?.date || input.today;
  const week = Math.floor(Math.max(0, daysBetween(since, input.today)) / 7) + 1;
  const change =
    first && last && samples.length > 1
      ? on.percent
        ? format.percentChange(first.weightKg, last.weightKg)
        : format.weightChange(last.weightKg - first.weightKg)
      : '';
  return {
    title: first ? words.weekNumber(week) : words.progressTitle,
    subtitle: first
      ? `${input.formatDay(first.date)} – ${input.formatDay(input.today)}`
      : input.formatDay(input.today),
    hero: change ? { value: change, label: words.sinceStart } : undefined,
    line: on.trend ? samples.map((s) => s.weightKg) : [],
    stats: stats(
      on.weight &&
        last &&
        stat(words.currentWeight, format.weight(last.weightKg)),
      on.streak &&
        has(input.streakDays) &&
        stat(words.daysLogged, format.number(input.streakDays)),
      on.medication && medication && stat(words.medication, medication.name),
      on.dose && medication?.dose && stat(words.dose, medication.dose)
    ),
  };
}

export interface PhotosShareInput {
  before: { date: string; href: string; weightKg?: number | null };
  after: { date: string; href: string; weightKg?: number | null };
  formatDay: (day: string) => string;
}

export function buildPhotosCard(
  input: PhotosShareInput,
  { on, units, words }: ShareContext
): ShareCardModel {
  const format = shareFormat(units);
  const { before, after } = input;
  const weeks = Math.max(
    1,
    Math.round(Math.abs(daysBetween(before.date, after.date)) / 7)
  );
  const caption = (photo: PhotosShareInput['before']) =>
    [
      on.dates ? input.formatDay(photo.date) : '',
      on.weights && has(photo.weightKg) ? format.weight(photo.weightKg) : '',
    ]
      .filter(Boolean)
      .join(' · ');
  return {
    title: words.photosTitle(weeks),
    images: [before, after].map((photo) => ({
      href: photo.href,
      caption: caption(photo) || undefined,
    })),
    stats: stats(
      on.weightChange &&
        has(before.weightKg) &&
        has(after.weightKg) &&
        stat(
          words.weightChange,
          format.weightChange(after.weightKg - before.weightKg)
        )
    ),
  };
}

export interface YearShareInput {
  year: number;
  workouts?: number | null;
  volumeKg?: number | null;
  distanceKm?: number | null;
  steps?: number | null;
  topExercise?: string | null;
}

export function buildYearCard(
  input: YearShareInput,
  { on, units, words }: ShareContext
): ShareCardModel {
  const format: ShareFormat = shareFormat(units);
  return {
    title: words.yearTitle(input.year),
    subtitle: words.yearSubtitle,
    hero: has(input.workouts)
      ? { value: format.number(input.workouts), label: words.workouts }
      : undefined,
    stats: stats(
      on.volume &&
        has(input.volumeKg) &&
        stat(words.lifted, format.weight(input.volumeKg, 0)),
      on.distance &&
        has(input.distanceKm) &&
        stat(words.covered, format.distance(input.distanceKm)),
      on.steps &&
        has(input.steps) &&
        stat(words.steps, format.number(input.steps)),
      on.topExercise &&
        !!input.topExercise &&
        stat(words.topExercise, input.topExercise)
    ),
  };
}
