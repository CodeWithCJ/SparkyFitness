import { median } from './baselineBand.ts';
import { recoveryHeartCore, recoveryV4Score } from './recoveryV4Score.ts';
import { addDays } from './timezone.ts';

export interface NativeRecoveryNight {
  date: string;
  source: string;
  hrv: number | null;
  rhr: number | null;
  sleepMinutes: number | null;
  mainNightCandidate?: boolean;
  wrist?: number | null;
  resp?: number | null;
  spo2?: number | null;
  daily?: { date: string; resp?: number; spo2?: number };
  mood?: number | null;
  energy?: number | null;
  focus?: number | null;
}

interface NightObservation {
  sleepMinutes: number;
  hrv: number | null;
  rhr: number | null;
  wrist: number | null;
}

export interface NativeRecoveryPoint {
  date: string;
  score: number | null;
  status: 'ok' | 'learning' | 'noData';
  core: number | null;
  sleepLoss: number | null;
  vitalLoss: number;
  feelingDelta: number;
  appleHealthNight?: NightObservation;
  referenceNights: number;
  source: string | null;
  missing: string[];
  measurements?: ReturnType<typeof recoveryNightMeasurements>;
}

const referenceLength = 60;
const minimumCardiacNights = 28;
const minimumVitalNights = 21;
const checkInFields = ['energy', 'mood', 'focus'] as const;
type CheckInField = (typeof checkInFields)[number];

const vitalRules = {
  wrist: { minimum: 0.2, direction: 1, flag: 1.5 },
  resp: { minimum: 0.6, direction: 1, flag: 1.5 },
  spo2: { minimum: 1, direction: -1, flag: 2 },
};
const vitalFields = ['wrist', 'resp', 'spo2'] as const;
type VitalField = (typeof vitalFields)[number];
type FallbackField = Exclude<VitalField, 'wrist'>;
type Range = { low: number; high: number };
type VitalReading = { value: number; fallbackDate?: string };

function bounded(value: number, max = 1): number {
  return Math.min(max, Math.max(0, value));
}

function within(
  value: number | null | undefined,
  minimum: number,
  maximum: number
): number | undefined {
  return value != null &&
    Number.isFinite(value) &&
    value >= minimum &&
    value <= maximum
    ? value
    : undefined;
}

function duration(night: NativeRecoveryNight): number {
  return within(night.sleepMinutes, 1, 1440) ?? 0;
}

function vitalValue(
  night: Pick<NativeRecoveryNight, VitalField> | undefined,
  field: VitalField
) {
  const value = night?.[field];
  if (field === 'wrist') return within(value, 20, 45);
  if (field === 'resp') return within(value, 1, 120);
  if (value != null && value > 0 && value <= 1)
    return within(value * 100, 2, 100);
  return within(value, 2, 100);
}

function dailyVital(night: NativeRecoveryNight | undefined, field: VitalField) {
  if (
    field === 'wrist' ||
    !night?.daily ||
    night.source.toLowerCase() !== 'healthkit' ||
    night.daily.date !== addDays(night.date, -1)
  ) {
    return undefined;
  }
  return vitalValue(night.daily, field);
}

function vitalReading(
  night: NativeRecoveryNight,
  field: VitalField
): VitalReading | undefined {
  const direct = vitalValue(night, field);
  if (direct !== undefined) return { value: direct };
  const backup = dailyVital(night, field);
  if (backup !== undefined)
    return { value: backup, fallbackDate: night.daily!.date };
}

function recoveryNightMeasurements(
  night: NativeRecoveryNight,
  ranges: Partial<Record<'hrv' | 'rhr' | VitalField, Range>>,
  vitals: Map<VitalField, { reading: VitalReading | undefined }>,
  sleepGoalMinutes: number | null
) {
  const dailyFallback: Partial<Record<FallbackField, { date: string }>> = {};
  for (const field of ['resp', 'spo2'] as const) {
    const date = vitals.get(field)?.reading?.fallbackDate;
    if (date) dailyFallback[field] = { date };
  }
  return {
    hrv: within(night.hrv, Number.MIN_VALUE, Infinity) ?? null,
    rhr: within(night.rhr, Number.MIN_VALUE, Infinity) ?? null,
    sleepMinutes: duration(night) || null,
    sleepGoalMinutes,
    wrist: vitalValue(night, 'wrist') ?? null,
    resp: vitals.get('resp')?.reading?.value ?? null,
    spo2: vitals.get('spo2')?.reading?.value ?? null,
    ranges,
    dailyFallback,
  };
}

function cardiacPair(night: NativeRecoveryNight | undefined) {
  const hrv = within(night?.hrv, Number.MIN_VALUE, Infinity);
  const rhr = within(night?.rhr, Number.MIN_VALUE, Infinity);
  return hrv === undefined || rhr === undefined
    ? []
    : [[Math.log(hrv), rhr] as const];
}

function average(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function robustReference(values: number[], minimum: number) {
  const center = median(values);
  const spread = Math.max(
    minimum,
    1.4826 * median(values.map((item) => Math.abs(item - center)))
  );
  return { center, spread };
}

function deviation(
  values: number[],
  value: number,
  minimum: number,
  direction = 1
) {
  const { center, spread } = robustReference(values, minimum);
  return (direction * (value - center)) / spread;
}

function referenceRange(
  { center, spread }: ReturnType<typeof robustReference>,
  multiplier: number,
  transform = (value: number) => value
): Range {
  return {
    low: transform(center - multiplier * spread),
    high: transform(center + multiplier * spread),
  };
}

function normalizedCheckIn(
  field: CheckInField,
  value: number | null | undefined
) {
  if (value == null || !Number.isInteger(value)) return undefined;
  if (field === 'mood') {
    if (value < 10 || value > 100) return undefined;
    if (value <= 35) return -1;
    return value > 55 && value <= 85 ? 1 : 0;
  }
  if (value < 1 || value > 5) return undefined;
  return (value - 3) / 2;
}

function feeling(
  night: NativeRecoveryNight,
  history: (NativeRecoveryNight | undefined)[],
  blocked: boolean
) {
  const values = checkInFields.map((field) => {
    const current = normalizedCheckIn(field, night[field]) ?? 0;
    if (current <= 0) return current;
    const base = history.flatMap((item) => {
      const value = normalizedCheckIn(field, item?.[field]);
      return value === undefined ? [] : [value];
    });
    const threshold = base.length
      ? Math.max(0, average(base) * Math.min(1, base.length / 14))
      : 0;
    return Math.max(0, current - threshold);
  });
  const guarded =
    blocked || values[0]! < 0
      ? values.map((value) => Math.min(0, value))
      : values;
  return Number(
    (3 * (0.6 * guarded[0]! + 0.2 * guarded[1]! + 0.2 * guarded[2]!)).toFixed(
      10
    )
  );
}

const datesBefore = (date: string, from: number, length: number) =>
  Array.from({ length }, (_, index) => addDays(date, -from - index));

function valuesBySource(nights: NativeRecoveryNight[]) {
  const sources = new Map<string, Map<string, NativeRecoveryNight>>();
  const mainNight = new Map<string, NativeRecoveryNight>();
  for (const night of nights) {
    const minutes = duration(night);
    if (!minutes || !night.source.trim()) continue;
    const source =
      sources.get(night.source) ?? new Map<string, NativeRecoveryNight>();
    sources.set(night.source, source);
    const previous = source.get(night.date);
    if (!previous || minutes > duration(previous))
      source.set(night.date, night);
  }
  for (const [source, nightsByDate] of sources) {
    for (const [date, night] of nightsByDate) {
      if (night.mainNightCandidate === false) continue;
      const previous = mainNight.get(date);
      if (
        !previous ||
        duration(night) > duration(previous) ||
        (duration(night) === duration(previous) && source < previous.source)
      ) {
        mainNight.set(date, night);
      }
    }
  }
  return { sources, mainNight };
}

function vitalDeviations(
  date: string,
  byDate: Map<string, NativeRecoveryNight>
) {
  const reference = datesBefore(date, 8, referenceLength);
  const night = byDate.get(date);
  return new Map(
    vitalFields.map((field) => {
      const reading = night ? vitalReading(night, field) : undefined;
      const base = reference.flatMap((day) => {
        const historical = byDate.get(day);
        const measured = reading?.fallbackDate
          ? dailyVital(historical, field)
          : vitalValue(historical, field);
        return measured === undefined ? [] : [measured];
      });
      const { minimum, direction, flag } = vitalRules[field];
      const distribution =
        base.length >= minimumVitalNights
          ? robustReference(base, minimum)
          : undefined;
      const range = distribution
        ? referenceRange(distribution, flag)
        : undefined;
      return [
        field,
        {
          reading,
          z:
            reading && distribution
              ? (direction * (reading.value - distribution.center)) /
                distribution.spread
              : undefined,
          range:
            range && field === 'spo2'
              ? { low: Math.max(0, range.low), high: Math.min(100, range.high) }
              : range,
        },
      ] as const;
    })
  );
}

/**
 * Historical V4 from stored sleep and manual check-ins. Night values must be
 * matched to the sleep window by the caller. The prior closed Apple Health day
 * can supply a weak proxy with a separate daily reference. This model does not reconstruct frozen decisions,
 * training or symptom guards, or the commissioning history of sleep targets.
 */
export function calculateNativeRecoveryV4(
  end: string,
  days: number,
  nights: NativeRecoveryNight[]
): NativeRecoveryPoint[] {
  const { sources, mainNight } = valuesBySource(nights);
  return datesBefore(end, 0, days)
    .reverse()
    .map((date): NativeRecoveryPoint => {
      const night = mainNight.get(date);
      const point: NativeRecoveryPoint = {
        date,
        score: null,
        status: 'noData',
        core: null,
        sleepLoss: null,
        vitalLoss: 0,
        feelingDelta: 0,
        referenceNights: 0,
        source: night?.source ?? null,
        missing: [],
      };
      const appleNight = [...sources.entries()]
        .filter(([source]) => source.toLowerCase() === 'healthkit')
        .map(([, byDate]) => byDate.get(date))
        .filter((entry) => entry !== undefined)
        .sort((a, b) => duration(b) - duration(a))[0];
      if (appleNight) {
        point.appleHealthNight = {
          sleepMinutes: duration(appleNight),
          hrv: within(appleNight.hrv, Number.MIN_VALUE, Infinity) ?? null,
          rhr: within(appleNight.rhr, Number.MIN_VALUE, Infinity) ?? null,
          wrist: vitalValue(appleNight, 'wrist') ?? null,
        };
      }
      if (!night) return { ...point, missing: ['sleep', 'hrv', 'rhr'] };

      const byDate = sources.get(night.source)!;
      const referenceDates = datesBefore(date, 8, referenceLength);
      const baseline = referenceDates.flatMap((day) =>
        cardiacPair(byDate.get(day))
      );
      const week = datesBefore(date, 1, 7).flatMap((day) =>
        cardiacPair(byDate.get(day))
      );
      const hrvBase = baseline.map(([hrv]) => hrv);
      const rhrBase = baseline.map(([, rhr]) => rhr);
      const vitalZ = vitalDeviations(date, byDate);
      const ranges: Partial<Record<'hrv' | 'rhr' | VitalField, Range>> = {};
      if (baseline.length >= minimumCardiacNights) {
        ranges.hrv = referenceRange(
          robustReference(hrvBase, 0.1),
          1.5,
          Math.exp
        );
        ranges.rhr = referenceRange(robustReference(rhrBase, 1.5), 1.5);
      }
      for (const [field, { range }] of vitalZ) {
        if (range) ranges[field] = range;
      }
      const sleep = referenceDates.flatMap((day) => {
        const older = byDate.get(day);
        return older ? [duration(older)] : [];
      });
      const minutes = duration(night);
      const goal =
        sleep.length >= minimumCardiacNights
          ? Math.max(420, median(sleep))
          : null;
      point.measurements = recoveryNightMeasurements(
        night,
        ranges,
        vitalZ,
        goal
      );
      const today = cardiacPair(night)[0];
      point.referenceNights = baseline.length;
      if (!today) {
        if (!within(night.hrv, Number.MIN_VALUE, Infinity))
          point.missing.push('hrv');
        if (!within(night.rhr, Number.MIN_VALUE, Infinity))
          point.missing.push('rhr');
        return point;
      }
      if (baseline.length < minimumCardiacNights || week.length < 4) {
        point.status = 'learning';
        if (baseline.length < minimumCardiacNights)
          point.missing.push('reference');
        if (week.length < 4) point.missing.push('recentNights');
        return point;
      }

      const hrvZ = deviation(hrvBase, today[0], 0.1);
      const rhrZ = deviation(rhrBase, today[1], 1.5, -1);
      const core = recoveryHeartCore(hrvZ, rhrZ);
      const trendLow =
        deviation(hrvBase, average(week.map(([hrv]) => hrv)), 0.1) <= -0.75 ||
        deviation(rhrBase, average(week.map(([, rhr]) => rhr)), 1.5, -1) <=
          -0.75;

      const sleepLoss =
        goal === null ? null : 12 * bounded((goal - minutes - 30) / 120);

      const previousDate = addDays(date, -1);
      const previousZ =
        mainNight.get(previousDate)?.source === night.source
          ? vitalDeviations(previousDate, byDate)
          : undefined;
      const isFlag = (field: VitalField, z: number | undefined) =>
        (z ?? -Infinity) >= vitalRules[field].flag;
      const flags = vitalFields.filter((field) =>
        isFlag(field, vitalZ.get(field)?.z)
      );
      const isDaily = (field: VitalField) =>
        Boolean(vitalZ.get(field)?.reading?.fallbackDate);
      const nightFlags = flags.filter((field) => !isDaily(field));
      const spo2Daily = isDaily('spo2');
      const repeat = nightFlags.filter(
        (field) =>
          !previousZ?.get(field)?.reading?.fallbackDate &&
          isFlag(field, previousZ?.get(field)?.z)
      );
      const confirmedSpo2 =
        flags.includes('spo2') &&
        (flags.some(
          (field) => field !== 'spo2' && isDaily(field) === spo2Daily
        ) ||
          (Boolean(previousZ?.get('spo2')?.reading?.fallbackDate) ===
            spo2Daily &&
            isFlag('spo2', previousZ?.get('spo2')?.z)));
      const alert = nightFlags.length >= 2 || repeat.length > 0;
      const weight = (field: VitalField) => (isDaily(field) ? 0.25 : 1);
      const z = (field: VitalField) => vitalZ.get(field)?.z ?? 0;
      const vitalLoss =
        4 * bounded((z('wrist') - 1) / 1.5) +
        4 * weight('resp') * bounded((z('resp') - 1) / 1.5) +
        (confirmedSpo2
          ? 2 * weight('spo2') * bounded((z('spo2') - 1.5) / 1.5)
          : 0);
      point.missing.push(
        ...vitalFields.filter((field) => vitalZ.get(field)?.z === undefined)
      );
      if (sleepLoss === null) point.missing.push('sleepGoal');
      if (
        !checkInFields.some(
          (field) => normalizedCheckIn(field, night[field]) !== undefined
        )
      ) {
        point.missing.push('checkIn');
      }
      const feelingDelta = feeling(
        night,
        datesBefore(date, 1, 42).map((day) => mainNight.get(day)),
        core < 40 ||
          sleepLoss === null ||
          sleepLoss >= 6 ||
          minutes < 360 ||
          alert ||
          vitalLoss >= 4 ||
          trendLow
      );

      const score = recoveryV4Score({
        hrvZ,
        rhrZ,
        sleepLoss,
        vitalLoss,
        feelingDelta,
      });
      return {
        ...point,
        score,
        status: score === null ? 'noData' : 'ok',
        core,
        sleepLoss,
        vitalLoss,
        feelingDelta,
      };
    });
}
