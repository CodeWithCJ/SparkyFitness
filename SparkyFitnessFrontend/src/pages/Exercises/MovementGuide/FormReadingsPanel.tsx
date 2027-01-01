import { useTranslation } from 'react-i18next';
import type {
  FormExercise,
  FormReading,
  FormReadingId,
  FormReadingsSnapshot,
  FormRepResult,
} from '@workspace/shared';

interface Props {
  exercise: FormExercise;
  readings: FormReadingsSnapshot;
  reps: readonly FormRepResult[];
  /** The person's unit for lengths. */
  unit: string;
  checkLabel: (id: FormRepResult['off'][number]) => string;
}

const NONE = '–';

/** Numbers read from the picture while a set is watched. All are estimates. */
export default function FormReadingsPanel({
  exercise,
  readings,
  reps,
  unit,
  checkLabel,
}: Props) {
  const { t, i18n } = useTranslation();
  const number = (value: number, digits: number) =>
    new Intl.NumberFormat(i18n?.language, {
      maximumFractionDigits: digits,
    }).format(value);
  const length = (cm: number | null) => {
    if (cm === null) return NONE;
    return unit === 'inches'
      ? `${number(cm / 2.54, 1)} in`
      : `${number(cm, 1)} cm`;
  };
  const seconds = (ms: number | null | undefined) =>
    ms ? `${number(ms / 1000, 1)} s` : NONE;
  const pace = (speed: number | null | undefined) =>
    speed === null || speed === undefined ? NONE : `${number(speed, 2)} m/s`;

  const speed = readings.speed;
  const moving =
    speed === null || Math.abs(speed) < 0.08
      ? t('repCounting.readings.still', 'Still')
      : speed > 0
        ? t('repCounting.readings.rising', 'Rising')
        : t('repCounting.readings.lowering', 'Lowering');

  const labels: Record<FormReadingId, string> = {
    tilt: t('repCounting.readings.tilt', 'Hand level'),
    hips: t('repCounting.readings.hips', 'Hips off centre'),
    shoulders: t('repCounting.readings.shoulders', 'Shoulder level'),
    knees: t('repCounting.readings.knees', 'Knees against feet width'),
    lean: t('repCounting.readings.lean', 'Body lean'),
    reach: t('repCounting.readings.reach', 'Hands from the ankles'),
  };
  const sideName = (side: 'left' | 'right') =>
    side === 'left'
      ? t('repCounting.readings.left', 'left')
      : t('repCounting.readings.right', 'right');
  const shown = (reading: FormReading) => {
    if (reading.value === null) return NONE;
    if (reading.id === 'lean') return `${number(reading.value, 0)}°`;
    if (reading.id === 'knees') {
      const sign = reading.value > 0 ? '+' : '';
      return `${sign}${length(reading.value)}`;
    }
    const value = length(reading.value);
    if (!reading.side || reading.value < 1) return value;
    return reading.id === 'hips'
      ? `${value} ${sideName(reading.side)}`
      : t('repCounting.readings.higher', '{{value}}, {{side}} higher', {
          value,
          side: sideName(reading.side),
        });
  };

  const last = reps.at(-1);
  const stats = readings.previous ?? readings.current;
  const repStats: [string, string][] = last
    ? [
        [
          t('repCounting.readings.atBottom', 'At the bottom'),
          seconds(stats.bottomMs),
        ],
        [t('repCounting.readings.liftTime', 'Lift time'), seconds(last.liftMs)],
        [
          t('repCounting.readings.lowerTime', 'Lowering time'),
          seconds(last.lowerMs),
        ],
        [
          t('repCounting.readings.peak', 'Peak speed up'),
          pace(stats.peakSpeed),
        ],
        [
          t('repCounting.readings.average', 'Average speed up'),
          pace(stats.averageSpeed),
        ],
        [
          t('repCounting.readings.versusFirst', 'Speed against rep 1'),
          last.speedVsFirst === null
            ? NONE
            : `${number(last.speedVsFirst * 100, 0)}%`,
        ],
      ]
    : [];

  return (
    <div className="space-y-3">
      <div className="flex items-end justify-between gap-2">
        <div>
          <div className="text-3xl font-bold tabular-nums">
            {speed === null ? NONE : number(Math.abs(speed), 2)}
            <span className="text-sm font-semibold"> m/s</span>
          </div>
          <div className="text-muted-foreground">{moving}</div>
        </div>
        <div className="text-right">
          <div className="text-lg font-semibold tabular-nums">
            {length(readings.heightCm)}
          </div>
          <div className="text-muted-foreground">
            {exercise === 'deadlift'
              ? t('repCounting.readings.handsHeight', 'Hands above feet')
              : t('repCounting.readings.hipsHeight', 'Hips above feet')}
          </div>
        </div>
      </div>

      <ol>
        {readings.readings.map((reading, index) => (
          <li
            key={reading.id}
            className="flex items-center gap-2 border-t py-1"
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary font-bold text-primary-foreground">
              {index + 1}
            </span>
            <span className="flex-1 text-muted-foreground">
              {labels[reading.id]}
            </span>
            <span className="font-semibold tabular-nums">{shown(reading)}</span>
          </li>
        ))}
      </ol>

      {last && (
        <div>
          <div className="pb-1 font-semibold">
            {t('repCounting.readings.repNumbers', 'Rep {{rep}}', {
              rep: last.rep,
            })}
          </div>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {repStats.map(([label, value]) => (
              <div key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="text-sm font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {reps.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {reps.map((rep) => (
            <span
              key={rep.rep}
              title={rep.off.map(checkLabel).join(', ')}
              className={`rounded border px-2 py-0.5 font-semibold ${
                rep.off.length > 0
                  ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                  : 'text-emerald-600 dark:text-emerald-300'
              }`}
            >
              {rep.rep} {rep.off.length > 0 ? '!' : '✓'}
            </span>
          ))}
        </div>
      )}
      {last && last.off.length > 0 && (
        <p className="text-amber-700 dark:text-amber-300">
          {last.off.map(checkLabel).join(', ')}
        </p>
      )}
      <p className="text-muted-foreground">
        {t(
          'repCounting.readings.estimates',
          'Estimates from the camera, not measurements.'
        )}
      </p>
    </div>
  );
}
