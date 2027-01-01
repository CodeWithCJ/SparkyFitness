import { memo } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type {
  FormExercise,
  FormReading,
  FormReadingId,
  FormReadingsSnapshot,
  FormRepResult,
} from '@workspace/shared';
import { getFormCheckLabel } from '../../utils/formFeedbackCopy';
import { formatLocalizedNumber } from '../../localization/i18n';

interface Props {
  exercise: FormExercise;
  readings: FormReadingsSnapshot;
  reps: readonly FormRepResult[];
  /** The person's unit for lengths. */
  unit: 'cm' | 'inches';
}

const NONE = '–';

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View className="w-1/2 pb-2">
      <Text className="text-text-secondary text-xs">{label}</Text>
      <Text className="text-text-primary text-base font-semibold">{value}</Text>
    </View>
  );
}

/** Numbers read from the picture while a set is watched. All are estimates. */
function FormReadingsPanel({ exercise, readings, reps, unit }: Props) {
  const { t } = useTranslation();
  const number = (value: number, digits: number) =>
    formatLocalizedNumber(Number(value.toFixed(digits)));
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
      ? t('repCounting.readings.still', { defaultValue: 'Still' })
      : speed > 0
        ? t('repCounting.readings.rising', { defaultValue: 'Rising' })
        : t('repCounting.readings.lowering', { defaultValue: 'Lowering' });

  const labels: Record<FormReadingId, string> = {
    tilt: t('repCounting.readings.tilt', { defaultValue: 'Hand level' }),
    hips: t('repCounting.readings.hips', { defaultValue: 'Hips off centre' }),
    shoulders: t('repCounting.readings.shoulders', {
      defaultValue: 'Shoulder level',
    }),
    knees: t('repCounting.readings.knees', {
      defaultValue: 'Knees against feet width',
    }),
    lean: t('repCounting.readings.lean', { defaultValue: 'Body lean' }),
    reach: t('repCounting.readings.reach', {
      defaultValue: 'Hands from the ankles',
    }),
  };
  const sideName = (side: 'left' | 'right') =>
    side === 'left'
      ? t('repCounting.readings.left', { defaultValue: 'left' })
      : t('repCounting.readings.right', { defaultValue: 'right' });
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
      : t('repCounting.readings.higher', {
          defaultValue: '{{value}}, {{side}} higher',
          value,
          side: sideName(reading.side),
        });
  };

  const last = reps.at(-1);
  const stats = readings.previous ?? readings.current;

  return (
    <View className="gap-3">
      <View className="flex-row items-end justify-between">
        <View>
          <Text className="text-text-primary text-4xl font-bold">
            {speed === null ? NONE : number(Math.abs(speed), 2)}
            <Text className="text-base font-semibold"> m/s</Text>
          </Text>
          <Text className="text-text-secondary text-xs">{moving}</Text>
        </View>
        <View className="items-end">
          <Text className="text-text-primary text-xl font-semibold">
            {length(readings.heightCm)}
          </Text>
          <Text className="text-text-secondary text-xs">
            {exercise === 'deadlift'
              ? t('repCounting.readings.handsHeight', {
                  defaultValue: 'Hands above feet',
                })
              : t('repCounting.readings.hipsHeight', {
                  defaultValue: 'Hips above feet',
                })}
          </Text>
        </View>
      </View>

      <View>
        {readings.readings.map((reading, index) => (
          <View
            key={reading.id}
            className="flex-row items-center gap-2 py-1 border-t border-border"
          >
            <View className="w-5 h-5 rounded-full bg-accent-fill items-center justify-center">
              <Text className="text-on-accent text-xs font-bold">
                {formatLocalizedNumber(index + 1)}
              </Text>
            </View>
            <Text className="text-text-secondary text-sm flex-1">
              {labels[reading.id]}
            </Text>
            <Text className="text-text-primary text-sm font-semibold">
              {shown(reading)}
            </Text>
          </View>
        ))}
      </View>

      {last && (
        <View>
          <Text className="text-text-primary text-sm font-semibold pb-1">
            {t('repCounting.readings.repNumbers', {
              defaultValue: 'Rep {{rep}}',
              rep: formatLocalizedNumber(last.rep),
            })}
          </Text>
          <View className="flex-row flex-wrap">
            <Stat
              label={t('repCounting.readings.atBottom', {
                defaultValue: 'At the bottom',
              })}
              value={seconds(stats.bottomMs)}
            />
            <Stat
              label={t('repCounting.readings.liftTime', {
                defaultValue: 'Lift time',
              })}
              value={seconds(last.liftMs)}
            />
            <Stat
              label={t('repCounting.readings.lowerTime', {
                defaultValue: 'Lowering time',
              })}
              value={seconds(last.lowerMs)}
            />
            <Stat
              label={t('repCounting.readings.peak', {
                defaultValue: 'Peak speed up',
              })}
              value={pace(stats.peakSpeed)}
            />
            <Stat
              label={t('repCounting.readings.average', {
                defaultValue: 'Average speed up',
              })}
              value={pace(stats.averageSpeed)}
            />
            <Stat
              label={t('repCounting.readings.versusFirst', {
                defaultValue: 'Speed against rep 1',
              })}
              value={
                last.speedVsFirst === null
                  ? NONE
                  : `${number(last.speedVsFirst * 100, 0)}%`
              }
            />
          </View>
        </View>
      )}

      {reps.length > 0 && (
        <View className="flex-row flex-wrap gap-1.5">
          {reps.map((rep) => (
            <View
              key={rep.rep}
              className={`rounded-lg px-2.5 py-1 border border-border ${
                rep.off.length > 0 ? 'bg-bg-warning' : 'bg-background'
              }`}
            >
              <Text
                className={`text-xs font-semibold ${
                  rep.off.length > 0 ? 'text-text-warning' : 'text-text-success'
                }`}
              >
                {formatLocalizedNumber(rep.rep)}{' '}
                {rep.off.length > 0 ? '!' : '✓'}
              </Text>
            </View>
          ))}
        </View>
      )}
      {last && last.off.length > 0 && (
        <Text className="text-text-warning text-xs">
          {last.off.map((id) => getFormCheckLabel(id, t)).join(', ')}
        </Text>
      )}
      <Text className="text-text-secondary text-xs">
        {t('repCounting.readings.estimates', {
          defaultValue: 'Estimates from the camera, not measurements.',
        })}
      </Text>
    </View>
  );
}

export default memo(FormReadingsPanel);
