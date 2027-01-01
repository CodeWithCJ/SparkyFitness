import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { HEART_RATE_ZONE_COLORS } from '@workspace/shared';
import { useCSSVariable } from 'uniwind';

import { useWorkoutTableWidth } from '../hooks/useWorkoutTableWidth';
import FocusEffortSlider from './FocusEffortSlider';
import { useEnergyUnit } from '../hooks/useEnergyUnit';
import { useHeartRateZoneColor } from '../hooks/useHeartRateZoneColor';
import { formatLocalizedNumber } from '../localization';
import { energyUnitLabel, formatEnergyNumber } from '../utils/energyUnit';
import { weightFromKg } from '../utils/unitConversions';
import {
  formatDuration,
  type WorkoutHeartRateSummary,
} from '../utils/workoutSession';

export interface PresetChangesOffer {
  /** Lines on what differs from the preset. */
  changes: string[];
  onUpdate: () => void;
  onKeep: () => void;
  updating: boolean;
}

/** What the slider shows before the workout is rated. */
const FIRST_EFFORT = 1;

interface Props {
  sessionName: string;
  completedSetCount: number;
  totalSetCount: number;
  durationMinutes: number;
  volumeKg: number;
  weightUnit: 'kg' | 'lbs';
  caloriesKcal: number | null;
  heartRate: WorkoutHeartRateSummary | null;
  /** The workout's effort, 1 to 10, or null when not rated. */
  effort: number | null;
  onRateEffort: (rating: number) => void;
  presetOffer: PresetChangesOffer | null;
}

function Tile({
  value,
  label,
  color,
  width,
  fitValue,
}: {
  value: string;
  label: string;
  color?: string;
  width: string;
  fitValue: boolean;
}) {
  return (
    <View
      className={`${width} items-center justify-between rounded-[14px] bg-raised px-1 py-2.5`}
    >
      <Text
        numberOfLines={fitValue ? 1 : undefined}
        adjustsFontSizeToFit={fitValue}
        className="text-center text-[22px] font-bold text-text-primary"
        style={{ fontVariant: ['tabular-nums'], ...(color ? { color } : null) }}
      >
        {value}
      </Text>
      <Text className="text-center text-[11px] font-bold uppercase tracking-wide text-text-secondary">
        {label}
      </Text>
    </View>
  );
}

/**
 * The focus view's workout summary (Phone-Summary board): a Nice work heading,
 * time / volume / kcal / average heart rate tiles (the heart rate in its zone
 * colour, with the zone legend), the How hard rating, and the "You changed
 * this workout" Update / Keep original card.
 */
function FocusWorkoutSummary({
  sessionName,
  completedSetCount,
  totalSetCount,
  durationMinutes,
  volumeKg,
  weightUnit,
  caloriesKcal,
  heartRate,
  effort,
  onRateEffort,
  presetOffer,
}: Props) {
  const { t } = useTranslation();
  const energyUnit = useEnergyUnit();
  const { effectiveWidth, fontScale, onLayout } = useWorkoutTableWidth();
  const fourColumns = effectiveWidth >= (fontScale <= 1.15 ? 250 : 400);
  const tileLayout = {
    width: fourColumns
      ? 'w-[22%] grow'
      : effectiveWidth >= 200
        ? 'w-[48%]'
        : 'w-full',
    // Fit long values such as "12,450 lbs" on phones without undoing large text.
    fitValue: fourColumns && fontScale <= 1.15,
  };
  const avgBpm = heartRate != null ? Math.round(heartRate.avgBpm) : null;
  const zoneColor = useHeartRateZoneColor(avgBpm);
  const [heartRateColor] = useCSSVariable(['--color-heart-rate']) as string[];
  // The slider moves freely while dragging; the rating is saved on release.
  // An unrated workout shows the easiest end (the face and its word), which
  // is only saved once the person lets go of the slider.
  const [draftEffort, setDraftEffort] = useState<number | null>(effort);
  const [seenEffort, setSeenEffort] = useState(effort);
  if (seenEffort !== effort) {
    setSeenEffort(effort);
    setDraftEffort(effort);
  }

  const volumeText =
    volumeKg <= 0
      ? '—'
      : weightUnit === 'kg' && volumeKg >= 1000
        ? `${formatLocalizedNumber(volumeKg / 1000, { maximumFractionDigits: 1 })} t`
        : `${formatLocalizedNumber(Math.round(weightFromKg(volumeKg, weightUnit)))} ${weightUnit}`;

  return (
    <View className="gap-3.5">
      <View className="items-center">
        <View className="max-w-full rounded-full bg-raised px-5 py-2.5">
          <Text className="text-center text-[17px] font-bold text-text-primary">
            {sessionName}
          </Text>
        </View>
      </View>
      <View>
        <Text
          accessibilityRole="header"
          className="text-[28px] font-extrabold text-text-primary"
        >
          {t('workoutComplete.focus.niceWork', { defaultValue: 'Nice work' })}
        </Text>
        <Text className="text-[16px] text-text-secondary">
          {t('workoutComplete.focus.setsDone', {
            defaultValue: '{{done}} of {{total}} sets done',
            done: completedSetCount,
            total: totalSetCount,
          })}
        </Text>
      </View>

      <View
        testID="focus-summary-grid"
        onLayout={onLayout}
        className="flex-row flex-wrap justify-between gap-2"
      >
        <Tile
          {...tileLayout}
          label={t('workoutComplete.focus.time', { defaultValue: 'Time' })}
          value={durationMinutes > 0 ? formatDuration(durationMinutes) : '—'}
        />
        <Tile
          {...tileLayout}
          label={t('workoutComplete.stats.volume', { defaultValue: 'Volume' })}
          value={volumeText}
        />
        <Tile
          {...tileLayout}
          label={energyUnitLabel(energyUnit, t).toUpperCase()}
          value={
            caloriesKcal != null && caloriesKcal > 0
              ? formatEnergyNumber(caloriesKcal, energyUnit)
              : '—'
          }
        />
        <Tile
          {...tileLayout}
          label={t('workoutComplete.focus.avgBpm', { defaultValue: 'Avg bpm' })}
          value={avgBpm != null ? formatLocalizedNumber(avgBpm) : '—'}
          color={avgBpm != null ? (zoneColor ?? heartRateColor) : undefined}
        />
      </View>
      {avgBpm != null && (
        <View
          className="flex-row items-center gap-2 px-1"
          testID="focus-summary-zone-legend"
        >
          <View className="flex-row gap-1.5" accessible={false}>
            {HEART_RATE_ZONE_COLORS.map((color) => (
              <View
                key={color}
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: color }}
              />
            ))}
          </View>
          <Text className="flex-1 text-[12px] text-text-secondary">
            {t('workoutComplete.focus.zoneLegend', {
              defaultValue: 'Heart rate takes its zone colour (Zone 1–5)',
            })}
          </Text>
        </View>
      )}

      <View className="gap-2.5 rounded-3xl bg-surface p-4">
        <Text className="text-[13px] font-extrabold uppercase tracking-wider text-text-secondary">
          {t('workoutComplete.focus.howHard', { defaultValue: 'How hard' })}
        </Text>
        <FocusEffortSlider
          metric="rpe"
          value={draftEffort ?? FIRST_EFFORT}
          onChange={setDraftEffort}
          onCommit={onRateEffort}
          valueTestID="focus-summary-effort"
          sliderTestID="focus-summary-effort-slider"
        />
      </View>

      {presetOffer != null && (
        <View
          className="gap-3 rounded-3xl bg-surface p-4"
          testID="focus-summary-preset-card"
        >
          <Text className="text-[19px] font-extrabold text-text-primary">
            {t('workoutComplete.focus.changedTitle', {
              defaultValue: 'You changed this workout',
            })}
          </Text>
          {presetOffer.changes.length > 0 && (
            <Text className="text-[15px] text-text-secondary">
              {presetOffer.changes.join(' ')}
            </Text>
          )}
          <View className="flex-row flex-wrap gap-3">
            <Pressable
              testID="focus-summary-update-preset"
              onPress={presetOffer.onUpdate}
              disabled={presetOffer.updating}
              accessibilityRole="button"
              className={`min-h-12 grow shrink basis-auto items-center justify-center rounded-full px-3 py-2 bg-accent-fill active:opacity-80 ${presetOffer.updating ? 'opacity-60' : ''}`}
            >
              <Text className="text-center text-[17px] font-bold text-white">
                {t('workoutComplete.actions.update', {
                  defaultValue: 'Update',
                })}
              </Text>
            </Pressable>
            <Pressable
              testID="focus-summary-keep-preset"
              onPress={presetOffer.onKeep}
              disabled={presetOffer.updating}
              accessibilityRole="button"
              className="min-h-12 grow shrink basis-auto items-center justify-center rounded-full px-3 py-2 bg-raised active:opacity-70"
            >
              <Text className="text-center text-[17px] font-bold text-text-primary">
                {t('workoutComplete.focus.keepOriginal', {
                  defaultValue: 'Keep original',
                })}
              </Text>
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

export default React.memo(FocusWorkoutSummary);
