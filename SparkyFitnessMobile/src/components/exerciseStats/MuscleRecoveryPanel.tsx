import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Pressable, Text, View } from 'react-native';
import {
  isCanonicalMuscle,
  type BodyFigure,
  type CanonicalMuscle,
  type MuscleRecoveryCorrections,
  type MuscleRecoveryLabel,
  type MuscleRecoveryResponse,
} from '@workspace/shared';
import { localizeExerciseTaxonomyValue } from '../../localization/exerciseTaxonomy';
import type { MuscleRecoveryRow } from '../../utils/exerciseStats';
import BottomSheetPicker, { type PickerOption } from '../BottomSheetPicker';
import MuscleFigure from './MuscleFigure';

const RECOVERY_COLORS: Record<MuscleRecoveryLabel, string> = {
  fresh: '#22c55e',
  recovering: '#eab308',
  tired: '#e11d48',
};

const LABELS: readonly MuscleRecoveryLabel[] = ['fresh', 'recovering', 'tired'];

const labelText = (t: TFunction, label: MuscleRecoveryLabel | null) => {
  switch (label) {
    case 'fresh':
      return t('exerciseStatistics.recovery.fresh', { defaultValue: 'Fresh' });
    case 'recovering':
      return t('exerciseStatistics.recovery.recovering', {
        defaultValue: 'Recovering',
      });
    case 'tired':
      return t('exerciseStatistics.recovery.tired', { defaultValue: 'Tired' });
    default:
      return t('exerciseStatistics.recovery.unknown', {
        defaultValue: 'Unknown',
      });
  }
};

const lastTrainedText = (t: TFunction, row: MuscleRecoveryRow) => {
  if (row.daysAgo === null) return row.lastDate;
  if (row.daysAgo <= 0) {
    return t('exerciseStatistics.recovery.today', { defaultValue: 'Today' });
  }
  if (row.daysAgo === 1) {
    return t('exerciseStatistics.recovery.yesterday', {
      defaultValue: 'Yesterday',
    });
  }
  return t('exerciseStatistics.recovery.daysAgo', {
    count: row.daysAgo,
    defaultValue: '{{count}} days ago',
    defaultValue_one: '{{count}} day ago',
    defaultValue_other: '{{count}} days ago',
  });
};

const Dot: React.FC<{ label: MuscleRecoveryLabel | null }> = ({ label }) => (
  <View
    className="w-2.5 h-2.5 rounded-full mr-1.5 bg-progress-track"
    style={label ? { backgroundColor: RECOVERY_COLORS[label] } : undefined}
  />
);

type Choice = MuscleRecoveryLabel | 'estimate';

/** Sets a muscle's label for today, or goes back to the estimate. */
const RecoveryLabelPicker: React.FC<{
  muscle: string;
  label: MuscleRecoveryLabel | null;
  corrected: boolean;
  onCorrect: (label: MuscleRecoveryLabel | null) => void;
}> = ({ muscle, label, corrected, onCorrect }) => {
  const { t } = useTranslation();
  const options: PickerOption<Choice>[] = [
    {
      label: t('exerciseStatistics.recovery.useEstimate', {
        defaultValue: 'Use the estimate',
      }),
      value: 'estimate',
    },
    ...LABELS.map((value) => ({ label: labelText(t, value), value })),
  ];
  return (
    <BottomSheetPicker<Choice>
      value={corrected && label ? label : 'estimate'}
      options={options}
      title={t('exerciseStatistics.recovery.correctTitle', {
        defaultValue: '{{muscle}}: how rested today?',
        muscle,
      })}
      onSelect={(choice) => onCorrect(choice === 'estimate' ? null : choice)}
      renderTrigger={({ onPress }) => (
        <Pressable
          onPress={onPress}
          accessibilityRole="button"
          accessibilityLabel={`${muscle} · ${labelText(t, label)}`}
          accessibilityHint={t('exerciseStatistics.recovery.correctHint', {
            defaultValue: 'Changes the label for today',
          })}
          hitSlop={8}
          className="flex-row items-center active:opacity-70"
        >
          <Dot label={label} />
          <Text className="text-text-primary text-sm underline">
            {labelText(t, label)}
          </Text>
        </Pressable>
      )}
    />
  );
};

interface MuscleRecoveryPanelProps {
  rows: readonly MuscleRecoveryRow[];
  /** Today's labels; without them only the last trained days are listed. */
  recovery: MuscleRecoveryResponse | undefined;
  /** The labels set by hand for today; already part of `recovery`. */
  corrections: MuscleRecoveryCorrections;
  onCorrect: (
    muscle: CanonicalMuscle,
    label: MuscleRecoveryLabel | null
  ) => void;
  figure: BodyFigure;
}

/** Recovery labels on the body figure, then every muscle with its last trained day. */
const MuscleRecoveryPanel: React.FC<MuscleRecoveryPanelProps> = ({
  rows,
  recovery,
  corrections,
  onCorrect,
  figure,
}) => {
  const { t } = useTranslation();
  const [picked, setPicked] = useState<string | null>(null);
  const colorByMuscle = useMemo(
    () =>
      Object.fromEntries(
        (recovery?.muscles ?? []).map((row) => [
          row.muscle,
          RECOVERY_COLORS[row.label],
        ])
      ),
    [recovery]
  );
  const muscleName = (muscle: string) =>
    localizeExerciseTaxonomyValue(t, 'muscle', muscle);
  const labelPicker = (muscle: string, label: MuscleRecoveryLabel | null) =>
    isCanonicalMuscle(muscle) ? (
      <RecoveryLabelPicker
        muscle={muscleName(muscle)}
        label={label}
        corrected={corrections[muscle] !== undefined}
        onCorrect={(next) => onCorrect(muscle, next)}
      />
    ) : (
      <View className="flex-row items-center">
        <Dot label={label} />
        <Text className="text-text-primary text-sm">{labelText(t, label)}</Text>
      </View>
    );
  const pickedLabel =
    recovery?.muscles.find((row) => row.muscle === picked)?.label ?? null;
  const notCounted = recovery?.unknown_exercises ?? [];

  return (
    <>
      {recovery ? (
        <View className="items-center py-3">
          <Text className="text-text-secondary text-xs mb-3 self-start">
            {t('exerciseStatistics.recovery.subtitle', {
              defaultValue:
                'An estimate for right now from the last 7 days of lifting and running',
            })}
          </Text>
          <MuscleFigure
            figure={figure}
            colorByMuscle={colorByMuscle}
            selectedKey={picked}
            onSelect={(key) =>
              setPicked((current) => (current === key ? null : key))
            }
            accessibilityLabel={t('exerciseStatistics.recovery.a11y', {
              defaultValue:
                'Body figure tinted by recovery. The same labels are listed below.',
            })}
          />
          {picked ? (
            <View
              accessibilityLiveRegion="polite"
              className="mt-3 flex-row items-center gap-2 rounded-full border border-border-subtle bg-raised px-3 py-1.5"
            >
              <Text className="text-sm text-text-primary">
                {muscleName(picked)}
              </Text>
              {labelPicker(picked, pickedLabel)}
            </View>
          ) : null}
          <View className="flex-row items-center mt-3 gap-4">
            {LABELS.map((label) => (
              <View key={label} className="flex-row items-center">
                <Dot label={label} />
                <Text className="text-xs text-text-muted">
                  {labelText(t, label)}
                </Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}
      {rows.map((row, index) => (
        <View
          key={row.muscle}
          testID={`recovery-row-${row.muscle}`}
          className={`flex-row justify-between items-center py-2.5 ${
            index === rows.length - 1 ? '' : 'border-b border-border-subtle'
          }`}
        >
          <Text className="text-text-primary text-sm">
            {muscleName(row.muscle)}
          </Text>
          <View className="items-end">
            {recovery ? labelPicker(row.muscle, row.label) : null}
            <Text
              className={`text-text-secondary ${recovery ? 'text-xs' : 'text-sm'}`}
            >
              {isCanonicalMuscle(row.muscle) && corrections[row.muscle] ? (
                <Text>
                  {t('exerciseStatistics.recovery.setByYou', {
                    defaultValue: 'Set by you for today',
                  })}
                  {' · '}
                </Text>
              ) : null}
              {row.cause ? (
                <Text>
                  {row.cause === 'running'
                    ? t('exerciseStatistics.recovery.fromRunning', {
                        defaultValue: 'From running',
                      })
                    : t('exerciseStatistics.recovery.fromLifting', {
                        defaultValue: 'From lifting',
                      })}
                  {' · '}
                </Text>
              ) : null}
              <Text>{lastTrainedText(t, row)}</Text>
            </Text>
          </View>
        </View>
      ))}
      {notCounted.length > 0 ? (
        <View className="mt-3">
          <Text className="text-text-primary text-sm font-semibold">
            {t('exerciseStatistics.recovery.notCounted', {
              defaultValue: 'Not counted',
            })}
          </Text>
          <Text className="text-text-secondary text-xs mt-0.5">
            {t('exerciseStatistics.recovery.notCountedHint', {
              defaultValue:
                'These exercises have no known muscle. Set their muscles in the exercise library to count them.',
            })}
          </Text>
          {notCounted.map((name) => (
            <View key={name} className="flex-row justify-between py-1.5">
              <Text className="text-text-primary text-sm flex-1 mr-3">
                {name}
              </Text>
              <Text className="text-text-secondary text-sm">
                {labelText(t, null)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </>
  );
};

export default MuscleRecoveryPanel;
