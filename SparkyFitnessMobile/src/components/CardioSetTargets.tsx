import {
  TARGET_PACE_MAX,
  TARGET_RPE_MAX,
  TARGET_RPE_MIN,
  cardioPaceUnit,
  comparePlannedTargets,
  exerciseDistanceUnitLabel,
  fillMinutesSeconds,
  filledSeconds,
  formatCardioTarget,
  formatCardioTargetDifference,
  formatRaceTime,
  paceFromSecondsPerKm,
  paceToSecondsPerKm,
  type CardioTargetFormat,
  type CardioTargetMetric,
  type ExerciseDistanceUnit,
  type PlannedSetTargets,
} from '@workspace/shared';
import type { TFunction } from 'i18next';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Text,
  View,
  useWindowDimensions,
  type TextInputInstance,
} from 'react-native';
import { formatLocalizedNumber } from '../localization/i18n';
import type { ActiveSetPatch } from '../stores/activeWorkoutStore';
import { parseDecimalInput } from '../utils/numericInput';
import type { WorkoutCardSet } from '../utils/workoutSession';
import { SetCellInput } from './SetRowChrome';

/** A change to what a preset asks of a cardio set; pace in seconds per km. */
export interface CardioTargetPatch {
  targetPace?: number | null;
  targetRpe?: number | null;
}

interface CardioSetTargetsProps {
  set: WorkoutCardSet;
  mode: 'live' | 'view' | 'edit';
  /** The unit this exercise's distance is shown in. */
  distanceUnit: ExerciseDistanceUnit;
  /** Pace of an exercise measured in metres is per km or mile of this. */
  accountDistanceUnit: 'km' | 'miles';
  exerciseName: string;
  /** Set number to show, when the exercise has several sets. */
  setNumber?: number;
  /**
   * Shows an RPE field for a set with a planned RPE. The set table has its own
   * RPE column; the single-set cardio form does not.
   */
  onCommitField?: (setId: string, patch: ActiveSetPatch) => void;
  /** Preset form only: edits the targets themselves. */
  onCommitTargets?: (setId: string, patch: CardioTargetPatch) => void;
}

const formatNumber = (value: number, maximumFractionDigits: number) =>
  formatLocalizedNumber(value, { maximumFractionDigits });

function metricLabel(t: TFunction, metric: CardioTargetMetric): string {
  switch (metric) {
    case 'distance':
      return t('cardioTargets.distance', { defaultValue: 'Distance' });
    case 'duration':
      return t('cardioTargets.duration', { defaultValue: 'Time' });
    case 'pace':
      return t('cardioTargets.pace', { defaultValue: 'Pace' });
    case 'rpe':
      return t('cardioTargets.rpe', { defaultValue: 'RPE' });
  }
}

/** What a cardio set asks for on one line: `1.5 mi · 12:00 · 8:00 /mi · RPE 8`. */
export function cardioTargetsText(
  t: TFunction,
  planned: PlannedSetTargets | null,
  units: Pick<CardioTargetFormat, 'exerciseUnit' | 'accountUnit'>
): string {
  const format: CardioTargetFormat = { ...units, formatNumber };
  return comparePlannedTargets(planned, {})
    .map((row) => {
      const value = formatCardioTarget(row.metric, row.planned, format);
      return row.metric === 'rpe' ? `${metricLabel(t, 'rpe')} ${value}` : value;
    })
    .join(' · ');
}

/**
 * Typed RPE: undefined while it is not a value from min to 10, null when
 * empty. A target starts at 1; the effort felt can be 0 (rest).
 */
function parseRpe(
  text: string,
  min: number = TARGET_RPE_MIN
): number | null | undefined {
  if (text.trim() === '') return null;
  const value = parseDecimalInput(text);
  return value >= min && value <= TARGET_RPE_MAX ? value : undefined;
}

/**
 * A cardio set's targets (#4344): fields to set pace and RPE in a preset, one
 * line with the plan while working out, and planned next to actual afterwards.
 * Draws nothing for a set without a plan.
 */
export default function CardioSetTargets({
  set,
  mode,
  distanceUnit,
  accountDistanceUnit,
  exerciseName,
  setNumber,
  onCommitField,
  onCommitTargets,
}: CardioSetTargetsProps) {
  const { t } = useTranslation();
  const setId = String(set.id);
  const format: CardioTargetFormat = {
    exerciseUnit: distanceUnit,
    accountUnit: accountDistanceUnit,
    formatNumber,
  };

  if (onCommitTargets) {
    const paceUnit = cardioPaceUnit(distanceUnit, accountDistanceUnit);
    const unit = exerciseDistanceUnitLabel(paceUnit);
    const paceText =
      set.target_pace != null
        ? formatRaceTime(paceFromSecondsPerKm(set.target_pace, paceUnit))
        : '';
    return (
      <View className="px-1 pb-2 flex-row flex-wrap items-end gap-3">
        <TargetField
          // A new unit shows the pace in it, not the text typed in the old one.
          key={`pace-${unit}`}
          label={t('cardioTargets.targetPace', {
            defaultValue: 'Target pace (m:ss /{{unit}})',
            unit,
          })}
          accessibilityLabel={t('cardioTargets.targetPaceHint', {
            defaultValue:
              'Target pace in minutes and seconds per {{unit}} for {{name}}',
            unit,
            name: exerciseName,
          })}
          keyboardType="number-pad"
          value={paceText}
          clean={fillMinutesSeconds}
          onCommit={(text) => {
            const seconds = filledSeconds(text);
            // A pace of 0:00 is no pace; one over the limit is not taken, since
            // the server refuses it.
            const pace = seconds ? paceToSecondsPerKm(seconds, paceUnit) : null;
            if (pace === null || pace <= TARGET_PACE_MAX) {
              onCommitTargets(setId, { targetPace: pace });
            }
          }}
        />
        <TargetField
          label={t('cardioTargets.targetRpe', {
            defaultValue: 'Target RPE (1-10)',
          })}
          accessibilityLabel={t('cardioTargets.targetRpeHint', {
            defaultValue: 'Target RPE from 1 to 10 for {{name}}',
            name: exerciseName,
          })}
          keyboardType="decimal-pad"
          value={set.target_rpe != null ? String(set.target_rpe) : ''}
          onCommit={(text) => {
            const rpe = parseRpe(text);
            if (rpe !== undefined) onCommitTargets(setId, { targetRpe: rpe });
          }}
        />
      </View>
    );
  }

  // A preset being viewed shows its distance and time already.
  const planned: PlannedSetTargets | null =
    set.planned ??
    (set.target_pace != null || set.target_rpe != null
      ? {
          distance: null,
          duration: null,
          pace: set.target_pace ?? null,
          rpe: set.target_rpe ?? null,
        }
      : null);
  const rows = comparePlannedTargets(planned, set);
  if (rows.length === 0) return null;
  const prefix = setNumber != null ? `${setNumber}: ` : '';

  if (mode === 'view' && set.planned != null) {
    return (
      <View className="px-1 pb-2">
        <Text className="text-xs font-semibold text-text-muted">
          {prefix}
          {t('cardioTargets.plannedActual', {
            defaultValue: 'Planned → actual',
          })}
        </Text>
        {rows.map((row) => {
          const difference = formatCardioTargetDifference(row, format);
          const actual =
            row.actual === null
              ? t('cardioTargets.notLogged', { defaultValue: 'not logged' })
              : formatCardioTarget(row.metric, row.actual, format);
          return (
            <Text
              key={row.metric}
              className="text-xs text-text-secondary"
              style={{ fontVariant: ['tabular-nums'] }}
            >
              {`${metricLabel(t, row.metric)} ${formatCardioTarget(row.metric, row.planned, format)} → ${actual}${difference !== null ? ` (${difference})` : ''}`}
            </Text>
          );
        })}
      </View>
    );
  }

  const targets = cardioTargetsText(t, planned, format);
  return (
    <View className="px-1 pb-2">
      <Text
        className="text-xs text-text-secondary"
        style={{ fontVariant: ['tabular-nums'] }}
      >
        {prefix}
        {t('cardioTargets.target', {
          defaultValue: 'Target: {{targets}}',
          targets,
        })}
      </Text>
      {mode !== 'view' && onCommitField && planned?.rpe != null && (
        <View className="mt-2 flex-row">
          <TargetField
            label={t('cardioTargets.actualRpe', {
              defaultValue: 'Your RPE (1-10)',
            })}
            accessibilityLabel={t('cardioTargets.actualRpeHint', {
              defaultValue: 'Your RPE from 1 to 10 for {{name}}',
              name: exerciseName,
            })}
            keyboardType="decimal-pad"
            value={set.rpe != null ? String(set.rpe) : ''}
            onCommit={(text) => {
              const rpe = parseRpe(text, 0);
              if (rpe !== undefined) onCommitField(setId, { rpe });
            }}
          />
        </View>
      )}
    </View>
  );
}

function TargetField({
  label,
  accessibilityLabel,
  keyboardType,
  value,
  clean = (text) => text,
  onCommit,
}: {
  label: string;
  accessibilityLabel: string;
  keyboardType: 'number-pad' | 'decimal-pad';
  /** The stored value as text. */
  value: string;
  /** Reshapes the text while it is typed. */
  clean?: (typed: string) => string;
  onCommit: (text: string) => void;
}) {
  const inputRef = useRef<TextInputInstance>(null);
  const { fontScale } = useWindowDimensions();
  // The typed text while the field has the keyboard, else the stored value.
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <View
      className="grow shrink items-center"
      style={{ flexBasis: 88 * fontScale }}
    >
      <Text className="text-center text-xs font-semibold uppercase text-text-muted mb-1">
        {label}
      </Text>
      <SetCellInput
        inputRef={inputRef}
        value={draft ?? value}
        onChangeText={(typed) => {
          const text = clean(typed);
          setDraft(text);
          // On every keystroke, so a Save that reads the form at once has it.
          onCommit(text);
        }}
        onFocus={() => setDraft(value)}
        onBlur={() => setDraft(null)}
        keyboardType={keyboardType}
        accessibilityLabel={accessibilityLabel}
        className={fontScale > 1.15 ? 'w-full' : 'w-16 max-w-full'}
      />
    </View>
  );
}
