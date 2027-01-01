import { memo } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  STILL_JOINT_SPEED,
  type JointReadingId,
  type JointReadingsSnapshot,
  type RepJoint,
} from '@workspace/shared';
import { formatLocalizedNumber } from '../../localization/i18n';

const NONE = '–';
/** A unit symbol, the same in every language. */
const PACE_UNIT = '°/s';

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View className="w-1/2 pb-2">
      <Text className="text-text-secondary text-xs">{label}</Text>
      <Text className="text-text-primary text-base font-semibold">{value}</Text>
    </View>
  );
}

/** Joint angles and speeds read from the picture. All are estimates. */
function JointReadingsPanel({
  joint,
  readings,
}: {
  joint: RepJoint;
  readings: JointReadingsSnapshot;
}) {
  const { t } = useTranslation();
  const number = (value: number, digits = 0) =>
    formatLocalizedNumber(Number(value.toFixed(digits)));
  const degrees = (value: number | null) =>
    value === null ? NONE : `${number(value)}°`;
  const pace = (value: number | null) =>
    value === null ? NONE : `${number(value)}${PACE_UNIT}`;
  const seconds = (ms: number) => (ms ? `${number(ms / 1000, 1)} s` : NONE);

  const main: Record<RepJoint, [string, string, string]> = {
    elbow: [
      t('repCounting.jointReadings.leftElbow', {
        defaultValue: 'Left elbow bend',
      }),
      t('repCounting.jointReadings.rightElbow', {
        defaultValue: 'Right elbow bend',
      }),
      t('repCounting.jointReadings.elbow', { defaultValue: 'Elbow bend' }),
    ],
    shoulder: [
      t('repCounting.jointReadings.leftShoulder', {
        defaultValue: 'Left arm raise',
      }),
      t('repCounting.jointReadings.rightShoulder', {
        defaultValue: 'Right arm raise',
      }),
      t('repCounting.jointReadings.shoulder', { defaultValue: 'Arm raise' }),
    ],
    knee: [
      t('repCounting.jointReadings.leftKnee', {
        defaultValue: 'Left knee bend',
      }),
      t('repCounting.jointReadings.rightKnee', {
        defaultValue: 'Right knee bend',
      }),
      t('repCounting.jointReadings.knee', { defaultValue: 'Knee bend' }),
    ],
    hip: [
      t('repCounting.jointReadings.leftHip', { defaultValue: 'Left hip bend' }),
      t('repCounting.jointReadings.rightHip', {
        defaultValue: 'Right hip bend',
      }),
      t('repCounting.jointReadings.hip', { defaultValue: 'Hip bend' }),
    ],
  };
  const [left, right, single] = main[joint];
  const labels: Record<JointReadingId, string> = {
    leftJoint: left,
    rightJoint: right,
    joint: single,
    upperArm: t('repCounting.jointReadings.upperArm', {
      defaultValue: 'Upper arm from body',
    }),
    elbowBend: t('repCounting.jointReadings.elbow', {
      defaultValue: 'Elbow bend',
    }),
    hipBend: t('repCounting.jointReadings.hip', { defaultValue: 'Hip bend' }),
    kneeBend: t('repCounting.jointReadings.knee', {
      defaultValue: 'Knee bend',
    }),
    lean: t('repCounting.readings.lean', { defaultValue: 'Body lean' }),
  };

  // At the shoulder the arm goes up and down; elsewhere the limb bends.
  const raising = joint === 'shoulder';
  const speed = readings.speed;
  const moving =
    speed === null || Math.abs(speed) < STILL_JOINT_SPEED
      ? t('repCounting.readings.still', { defaultValue: 'Still' })
      : speed > 0
        ? raising
          ? t('repCounting.jointReadings.raising', { defaultValue: 'Raising' })
          : t('repCounting.jointReadings.bending', { defaultValue: 'Bending' })
        : raising
          ? t('repCounting.readings.lowering', { defaultValue: 'Lowering' })
          : t('repCounting.jointReadings.straightening', {
              defaultValue: 'Straightening',
            });
  const last = readings.reps.at(-1);

  return (
    <View className="gap-3">
      <View className="flex-row items-end justify-between">
        <View>
          <Text className="text-text-primary text-4xl font-bold">
            {speed === null ? NONE : number(Math.abs(speed))}
            <Text className="text-base font-semibold">{PACE_UNIT}</Text>
          </Text>
          <Text className="text-text-secondary text-xs">{moving}</Text>
        </View>
        <View className="items-end">
          <Text className="text-text-primary text-xl font-semibold">
            {degrees(readings.bend === null ? null : Math.round(readings.bend))}
          </Text>
          <Text className="text-text-secondary text-xs">{single}</Text>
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
              {degrees(reading.value)}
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
              label={t('repCounting.jointReadings.range', {
                defaultValue: 'Range moved',
              })}
              value={degrees(last.range)}
            />
            <Stat
              label={t('repCounting.jointReadings.heldTime', {
                defaultValue: 'Time held',
              })}
              value={seconds(last.heldMs)}
            />
            <Stat
              label={
                raising
                  ? t('repCounting.jointReadings.raisingTime', {
                      defaultValue: 'Raising time',
                    })
                  : t('repCounting.jointReadings.bendingTime', {
                      defaultValue: 'Bending time',
                    })
              }
              value={seconds(last.bendingMs)}
            />
            <Stat
              label={
                raising
                  ? t('repCounting.readings.lowerTime', {
                      defaultValue: 'Lowering time',
                    })
                  : t('repCounting.jointReadings.straighteningTime', {
                      defaultValue: 'Straightening time',
                    })
              }
              value={seconds(last.straighteningMs)}
            />
            <Stat
              label={t('repCounting.jointReadings.peak', {
                defaultValue: 'Peak speed',
              })}
              value={pace(last.peakSpeed)}
            />
            <Stat
              label={t('repCounting.readings.versusFirst', {
                defaultValue: 'Speed against rep 1',
              })}
              value={
                last.speedVsFirst === null
                  ? NONE
                  : `${number(last.speedVsFirst * 100)}%`
              }
            />
          </View>
        </View>
      )}
      <Text className="text-text-secondary text-xs">
        {t('repCounting.readings.estimates', {
          defaultValue: 'Estimates from the camera, not measurements.',
        })}
      </Text>
    </View>
  );
}

export default memo(JointReadingsPanel);
