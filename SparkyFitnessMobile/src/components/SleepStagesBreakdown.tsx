import React from 'react';
import { useTranslation } from 'react-i18next';
import { View, Text } from 'react-native';
import { useCSSVariable } from 'uniwind';
import type { TFunction } from 'i18next';
import { unstagedSleepSeconds } from '@workspace/shared';

import type { SleepEntry } from '../types/sleep';
import { formatSleepDuration } from '../utils/sleepDay';
import { localizeSleepStage } from '../utils/sleepLocalization';

interface StageDefinition {
  key: 'deep' | 'light' | 'rem' | 'asleep' | 'awake';
  /** Seconds in this stage; null when the source did not report it. */
  seconds: (entry: SleepEntry) => number | null;
  colorVariable: string;
}

/** Ordered deepest-first, which is how the stage breakdown is conventionally read. */
const STAGES: StageDefinition[] = [
  {
    key: 'deep',
    seconds: (entry) => entry.deep_sleep_seconds,
    colorVariable: '--color-cat-teal',
  },
  {
    key: 'light',
    seconds: (entry) => entry.light_sleep_seconds,
    colorVariable: '--color-cat-blue',
  },
  {
    key: 'rem',
    seconds: (entry) => entry.rem_sleep_seconds,
    colorVariable: '--color-cat-violet',
  },
  {
    key: 'asleep',
    seconds: unstagedSleepSeconds,
    colorVariable: '--color-cat-slate',
  },
  {
    key: 'awake',
    seconds: (entry) => entry.awake_sleep_seconds,
    colorVariable: '--color-cat-orange',
  },
];

interface StageShare {
  definition: StageDefinition;
  seconds: number;
  percent: number;
}

/**
 * Distributes 100% across the present stages using the largest-remainder method.
 *
 * Rounding each share independently lets the column read 33% / 33% / 33% — visibly wrong
 * next to a total. Largest-remainder hands the leftover points to whichever stages were
 * rounded down hardest, so the displayed percentages always sum to exactly 100.
 *
 * Percentages are computed over the *present* stages only. A source that reports no REM
 * should not have its deep and light shares deflated by a phantom zero.
 */
export const buildStageShares = (entry: SleepEntry): StageShare[] => {
  // A night a source never staged has 0 deep, light and REM; listing them
  // would read as "measured, none" (#4126), so only its unstaged sleep and
  // time awake are shown.
  const unstaged = unstagedSleepSeconds(entry);
  const measuredStages =
    (entry.deep_sleep_seconds ?? 0) +
    (entry.light_sleep_seconds ?? 0) +
    (entry.rem_sleep_seconds ?? 0);
  const onlyUnstaged = unstaged != null && measuredStages <= 0;
  const presentStages = STAGES.filter(
    (definition) =>
      !onlyUnstaged || definition.key === 'asleep' || definition.key === 'awake'
  )
    .map((definition) => ({
      definition,
      seconds: definition.seconds(entry),
    }))
    .filter(
      (stage): stage is { definition: StageDefinition; seconds: number } =>
        stage.seconds != null
    );

  if (presentStages.length === 0) return [];

  const totalSeconds = presentStages.reduce(
    (sum, stage) => sum + stage.seconds,
    0
  );

  // An all-zero day is real (a session recorded with stage columns but no time in any of
  // them). Report 0% rather than dividing by zero into NaN.
  if (totalSeconds <= 0) {
    return presentStages.map((stage) => ({ ...stage, percent: 0 }));
  }

  const exactShares = presentStages.map((stage) => ({
    ...stage,
    exactPercent: (stage.seconds / totalSeconds) * 100,
  }));

  const shares = exactShares.map((stage) => ({
    definition: stage.definition,
    seconds: stage.seconds,
    percent: Math.floor(stage.exactPercent),
  }));

  const remainderOrder = exactShares
    .map((stage, index) => ({ index, remainder: stage.exactPercent % 1 }))
    .sort((first, second) => second.remainder - first.remainder);

  let pointsToDistribute =
    100 - shares.reduce((sum, stage) => sum + stage.percent, 0);
  for (const { index } of remainderOrder) {
    if (pointsToDistribute <= 0) break;
    shares[index].percent += 1;
    pointsToDistribute -= 1;
  }

  return shares;
};

/** Total restless time, or 0. Not a share: it happens during the other stages. */
const restlessSeconds = (entry: SleepEntry): number =>
  (entry.restless_segments ?? []).reduce((sum, span) => {
    const ms = new Date(span.end).getTime() - new Date(span.t).getTime();
    return ms > 0 ? sum + ms / 1000 : sum;
  }, 0);

const formatPercent = (percent: number, t: TFunction): string =>
  t('sleep.percentValue', { defaultValue: '{{percent}}%', percent });

interface SleepStagesBreakdownProps {
  entry: SleepEntry;
}

/**
 * Deep / light / REM / awake totals for one session, with each stage's share of the whole.
 */
const SleepStagesBreakdown: React.FC<SleepStagesBreakdownProps> = ({
  entry,
}) => {
  const { t } = useTranslation();
  const stageColors = useCSSVariable(
    STAGES.map((stage) => stage.colorVariable)
  ) as string[];

  const restlessColor = useCSSVariable('--color-cat-amber') as string;

  const shares = buildStageShares(entry);
  const restless = restlessSeconds(entry);
  if (shares.length === 0) return null;

  return (
    <View
      testID="sleep-stages-breakdown"
      className="bg-surface rounded-xl p-4 mb-3 shadow-sm"
    >
      <Text className="text-base font-semibold text-text-primary mb-2">
        {t('sleep.stageBreakdown', { defaultValue: 'Stage Breakdown' })}
      </Text>

      {shares.map((share) => (
        <View
          key={share.definition.key}
          testID={`sleep-stage-${share.definition.key}`}
          className="flex-row items-center justify-between py-1.5"
        >
          <View className="flex-row items-center">
            <View
              className="w-2.5 h-2.5 rounded-full mr-2"
              style={{
                backgroundColor:
                  stageColors[
                    STAGES.findIndex(
                      (stage) => stage.key === share.definition.key
                    )
                  ],
              }}
            />
            <Text className="text-base text-text-primary">
              {localizeSleepStage(t, share.definition.key)}
            </Text>
          </View>

          <View className="flex-row items-center">
            <Text className="text-base text-text-secondary mr-3">
              {formatSleepDuration(share.seconds, t)}
            </Text>
            <Text className="text-base font-semibold text-text-primary w-12 text-right">
              {formatPercent(share.percent, t)}
            </Text>
          </View>
        </View>
      ))}

      {restless > 0 ? (
        <View
          testID="sleep-stage-restless"
          className="flex-row items-center justify-between py-1.5"
        >
          <View className="flex-row items-center">
            <View
              className="w-2.5 h-2.5 rounded-full mr-2"
              style={{ backgroundColor: restlessColor }}
            />
            <Text className="text-base text-text-primary">
              {localizeSleepStage(t, 'restless')}
            </Text>
          </View>
          <View className="flex-row items-center">
            <Text className="text-base text-text-secondary mr-3">
              {formatSleepDuration(restless, t)}
            </Text>
            {/* Keeps the time in line with the stages; it has no share. */}
            <View className="w-12" />
          </View>
        </View>
      ) : null}
    </View>
  );
};

export default SleepStagesBreakdown;
