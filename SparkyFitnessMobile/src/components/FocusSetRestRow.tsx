import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { useCSSVariable } from 'uniwind';

import Icon from './Icon';
import { formatRestLabel } from './RestPeriodChip';
import {
  upcomingRestForSet,
  useActiveWorkoutStore,
} from '../stores/activeWorkoutStore';

interface Props {
  setId: string;
  setNumber: number;
  /** Opens the Rest period page (every set, Off). */
  onOpenRest?: () => void;
  /** Deletes the set; left out while its hold is running. */
  onDelete?: () => void;
}

/**
 * Under the set being done (#4825): the rest that follows it, changed in place
 * with -/+ 15 s, and a button that deletes the set. A rest that cannot run (a
 * drop set comes next, or it is the last set) has no controls.
 */
function FocusSetRestRow({ setId, setNumber, onOpenRest, onDelete }: Props) {
  const { t } = useTranslation();
  const [textPrimary, textSecondary] = useCSSVariable([
    '--color-text-primary',
    '--color-text-secondary',
  ]) as [string, string];
  const seconds = useActiveWorkoutStore(
    (s) => upcomingRestForSet(s, setId)?.seconds ?? null
  );
  const perRound = useActiveWorkoutStore(
    (s) => upcomingRestForSet(s, setId)?.perRound ?? false
  );
  if (seconds == null && onDelete == null) return null;

  const change = (delta: number) =>
    useActiveWorkoutStore
      .getState()
      .setUpcomingRest(setId, (seconds ?? 0) + delta);
  const label = perRound
    ? t('exerciseSetRest.roundRest', { defaultValue: 'Round Rest' })
    : t('exerciseSetRest.rest', { defaultValue: 'Rest' });
  const stepButton = (delta: 15 | -15) => {
    const disabled = delta < 0 && seconds === 0;
    return (
      <Pressable
        onPress={() => change(delta)}
        disabled={disabled}
        hitSlop={4}
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        accessibilityLabel={
          delta < 0
            ? t('exerciseSetRest.lessLabel', {
                defaultValue: 'Subtract 15 seconds',
              })
            : t('exerciseSetRest.moreLabel', {
                defaultValue: 'Add 15 seconds',
              })
        }
        className={`h-9 w-9 items-center justify-center rounded-full bg-control active:opacity-70 ${disabled ? 'opacity-40' : ''}`}
      >
        <Icon
          name={delta < 0 ? 'remove' : 'add'}
          size={16}
          color={textPrimary}
          weight="bold"
        />
      </Pressable>
    );
  };

  return (
    <View testID="focus-set-rest-row" className="flex-row items-center gap-2">
      {seconds != null && (
        <>
          <Icon name="timer" size={16} color={textSecondary} />
          <Text
            numberOfLines={1}
            className="shrink text-sm font-semibold text-text-secondary"
          >
            {label}
          </Text>
          {stepButton(-15)}
          <Pressable
            testID="focus-set-rest-value"
            onPress={onOpenRest}
            disabled={onOpenRest == null}
            accessibilityRole="button"
            accessibilityLabel={`${label}, ${formatRestLabel(seconds, t('restPeriod.off', { defaultValue: 'Off' }))}`}
            accessibilityHint={t('restPeriod.buttonHint', {
              defaultValue: 'Opens rest period selection',
            })}
            className="h-11 min-w-[48px] items-center justify-center active:opacity-70"
          >
            <Text
              className="text-[17px] font-bold text-text-primary"
              style={{ fontVariant: ['tabular-nums'] }}
            >
              {formatRestLabel(
                seconds,
                t('restPeriod.off', { defaultValue: 'Off' })
              )}
            </Text>
          </Pressable>
          {stepButton(15)}
        </>
      )}
      {onDelete != null && (
        <Pressable
          testID="focus-set-delete"
          onPress={onDelete}
          accessibilityRole="button"
          accessibilityLabel={t('activeWorkout.setRow.delete', {
            defaultValue: 'Delete set {{setNumber}}',
            setNumber,
          })}
          className="ml-auto h-11 w-11 items-center justify-center rounded-full active:opacity-70"
        >
          <Icon name="trash" size={18} color={textSecondary} />
        </Pressable>
      )}
    </View>
  );
}

export default FocusSetRestRow;
