import React from 'react';
import { Pressable, Text, type StyleProp, type ViewStyle } from 'react-native';
import { useCSSVariable } from 'uniwind';
import { useTranslation } from 'react-i18next';
import Icon from './Icon';
import { carryDistanceUnitLabel } from '@workspace/shared';
import type {
  ExerciseDistanceUnit,
  ExerciseUnitKind,
  ExerciseWeightUnit,
} from '../utils/exerciseUnits';

interface UnitChipProps {
  kind: ExerciseUnitKind;
  /** The unit this exercise is shown in now. */
  weightUnit: ExerciseWeightUnit;
  distanceUnit: ExerciseDistanceUnit;
  /** A carry labels its distance in m or yd, and switches both kinds together. */
  carry?: boolean;
  /** True while this exercise differs from the account preference. */
  switched: boolean;
  onPress: () => void;
  /** Layout classes and style for the header cell the chip sits in. */
  className?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * A column-header unit that switches one exercise between kg and lb, or km and
 * mi, while logging (#4049). Muted like the plain header text until switched,
 * then accent-coloured with a swap glyph so a switched exercise stands out.
 */
function UnitChip({
  kind,
  weightUnit,
  distanceUnit,
  carry = false,
  switched,
  onPress,
  className,
  style,
}: UnitChipProps) {
  const { t } = useTranslation();
  const weightLabel = (unit: ExerciseWeightUnit) =>
    unit === 'kg'
      ? t('workout.kg', { defaultValue: 'kg' })
      : t('workout.lbs', { defaultValue: 'lbs' });
  const distanceLabel = (unit: ExerciseDistanceUnit) =>
    carry
      ? carryDistanceUnitLabel(unit)
      : unit === 'miles'
        ? t('workout.mi', { defaultValue: 'mi' })
        : t('workout.km', { defaultValue: 'km' });
  const label =
    kind === 'weight' ? weightLabel(weightUnit) : distanceLabel(distanceUnit);
  const otherLabel =
    kind === 'weight'
      ? weightLabel(weightUnit === 'kg' ? 'lbs' : 'kg')
      : distanceLabel(distanceUnit === 'km' ? 'miles' : 'km');
  const [textMuted, accentPrimary] = useCSSVariable([
    '--color-text-secondary',
    '--color-accent-primary',
  ]) as [string, string];
  const color = switched ? accentPrimary : textMuted;
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={
        kind === 'weight'
          ? t('workout.unitSwitch.a11yWeight', {
              defaultValue:
                'Weight unit: {{unit}}. Double-tap to use {{other}} for this exercise',
              unit: label,
              other: otherLabel,
            })
          : t('workout.unitSwitch.a11yDistance', {
              defaultValue:
                'Distance unit: {{unit}}. Double-tap to use {{other}} for this exercise',
              unit: label,
              other: otherLabel,
            })
      }
      accessibilityHint={
        switched
          ? t('workout.unitSwitch.switchedHint', {
              defaultValue: 'Shown in {{unit}} for this workout only',
              unit: label,
            })
          : undefined
      }
      className={`flex-row items-center justify-center gap-0.5 ${className ?? ''}`}
      style={style}
    >
      <Text
        className="text-xs font-bold uppercase"
        style={{ color }}
        numberOfLines={1}
      >
        {label}
      </Text>
      {switched ? (
        <Icon name="swap-horizontal" size={10} color={accentPrimary} />
      ) : null}
    </Pressable>
  );
}

export default React.memo(UnitChip);
