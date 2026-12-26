import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Text, TouchableOpacity, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { useCSSVariable } from 'uniwind';
import {
  isLoggedWorkoutSource,
  linkedCopies,
  sessionEntries,
  sourceDisplayName,
  type ExerciseSessionResponse,
  type LinkedCopy,
  type LinkedCopyPart,
  type LinkedWorkout,
} from '@workspace/shared';
import Icon from './Icon';
import LinkSyncedWorkoutSheet, {
  type LinkSyncedWorkoutSheetRef,
} from './LinkSyncedWorkoutSheet';
import { useClearCalorieLink } from '../hooks/useCalorieLink';
import { formatLocalizedNumber } from '../localization/i18n';
import { distanceFromKm } from '../utils/unitConversions';
import { formatDuration } from '../utils/workoutSession';

interface LinkedWorkoutBarProps {
  linked: LinkedWorkout;
  entryDate: string;
  /** The merged workout's row. */
  children: React.ReactNode;
  distanceUnit: 'km' | 'miles';
  /** Opens one of the two stored copies on its own. */
  onOpenSource: (source: ExerciseSessionResponse) => void;
}

/**
 * One card for a merged workout, with the entries it is made of listed
 * underneath and what each one provides.
 */
const LinkedWorkoutBar = ({
  linked,
  entryDate,
  children,
  distanceUnit,
  onOpenSource,
}: LinkedWorkoutBarProps) => {
  const { t } = useTranslation();
  const [accentPrimary] = useCSSVariable(['--color-accent-primary']) as [
    string,
  ];
  const [expanded, setExpanded] = useState(false);
  const sheetRef = useRef<LinkSyncedWorkoutSheetRef>(null);
  // The logged copy is the side the link is edited from.
  const entryId = sessionEntries(linked.sources[0])[0]?.id ?? '';
  const clearLink = useClearCalorieLink(entryId, entryDate);

  const parts: Record<LinkedCopyPart, string> = {
    sets: t('calorieLink.partSets', { defaultValue: 'Sets' }),
    exercises: t('calorieLink.partExercises', { defaultValue: 'Exercises' }),
    time: t('calorieLink.partTime', { defaultValue: 'Time' }),
    distance: t('calorieLink.partDistance', { defaultValue: 'Distance' }),
    heart_rate: t('calorieLink.partHeartRate', { defaultValue: 'Heart rate' }),
    calories: t('calorieLink.partCalories', { defaultValue: 'Calories' }),
  };

  const summary = ({ source, recorded }: LinkedCopy) =>
    [
      recorded.sets > 0 && isLoggedWorkoutSource(source.source)
        ? t('calorieLink.setCount', {
            count: recorded.sets,
            defaultValue: '{{count}} sets',
          })
        : null,
      recorded.duration_minutes > 0
        ? formatDuration(recorded.duration_minutes)
        : null,
      recorded.distance
        ? `${formatLocalizedNumber(
            distanceFromKm(recorded.distance, distanceUnit),
            { maximumFractionDigits: 2 }
          )} ${distanceUnit === 'miles' ? 'mi' : 'km'}`
        : null,
      recorded.calories > 0
        ? t('calorieLink.kcal', {
            value: Math.round(recorded.calories),
            defaultValue: '{{value}} kcal',
          })
        : null,
      recorded.avg_heart_rate
        ? t('calorieLink.avgHeartRate', {
            value: recorded.avg_heart_rate,
            defaultValue: '{{value}} avg HR',
          })
        : null,
    ]
      .filter(Boolean)
      .join(' · ');

  const unlink = () => {
    clearLink.mutate(undefined, {
      onError: () =>
        Toast.show({
          type: 'error',
          text1: t('calorieLink.unlinkError', {
            defaultValue: 'Failed to unlink the workouts.',
          }),
        }),
    });
  };

  const { stats } = linked;
  const cells = [
    {
      icon: 'exercise-weights' as const,
      label: parts.sets,
      value: String(
        sessionEntries(linked.suppliedBy.exercises).reduce(
          (total, entry) => total + (entry.sets?.length ?? 0),
          0
        )
      ),
    },
    {
      icon: 'clock' as const,
      label: parts.time,
      value: formatDuration(stats.duration_minutes),
    },
    {
      icon: 'heart-rate' as const,
      label: t('calorieLink.avgHr', { defaultValue: 'Avg HR' }),
      value: stats.avg_heart_rate ? String(stats.avg_heart_rate) : '—',
    },
    {
      icon: 'flame' as const,
      label: parts.calories,
      value: String(Math.round(linked.countedCalories)),
    },
  ];

  const showMore = () => {
    Alert.alert(
      t('calorieLink.groupTitle', {
        defaultValue: 'One workout from two entries',
      }),
      undefined,
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('calorieLink.unlink', { defaultValue: 'Unlink' }),
          style: 'destructive',
          onPress: unlink,
        },
      ]
    );
  };

  return (
    <View className="mb-3 overflow-hidden rounded-xl border border-border-subtle">
      <View className="px-2 pt-2">
        <View className="self-start flex-row items-center rounded-full bg-raised px-2 py-1">
          <Icon name="link" size={12} color={accentPrimary} />
          <Text className="text-xs font-semibold text-accent-primary ml-1">
            {t('calorieLink.chip', {
              count: 2,
              defaultValue: '{{count}} linked entries',
            })}
          </Text>
        </View>
        {children}
        <View className="flex-row rounded-lg bg-raised py-2 mb-2">
          {cells.map((cell) => (
            <View key={cell.label} className="flex-1 items-center">
              <View className="flex-row items-center">
                <Icon name={cell.icon} size={12} color={accentPrimary} />
                <Text className="text-sm font-bold text-text-primary ml-1">
                  {cell.value}
                </Text>
              </View>
              <Text className="text-xs text-text-muted">{cell.label}</Text>
            </View>
          ))}
        </View>
      </View>

      <View
        className="flex-row items-center border-t border-border-subtle px-3 py-1"
        style={{ gap: 16 }}
      >
        <TouchableOpacity
          onPress={() => setExpanded((open) => !open)}
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          className="flex-1 flex-row items-center py-1"
          testID={`linked-workout-${linked.linkId}`}
        >
          <Icon
            name={expanded ? 'chevron-up' : 'chevron-down'}
            size={14}
            color={accentPrimary}
          />
          <Text className="text-sm font-semibold text-accent-primary ml-1">
            {expanded
              ? t('calorieLink.hideEntries', { defaultValue: 'Hide entries' })
              : t('calorieLink.showEntries', { defaultValue: 'View entries' })}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => sheetRef.current?.present()}
          accessibilityRole="button"
          className="flex-row items-center py-1"
          testID="linked-workout-edit"
        >
          <Icon name="pencil" size={14} color={accentPrimary} />
          <Text className="text-sm font-semibold text-accent-primary ml-1">
            {t('calorieLink.editLink', { defaultValue: 'Edit link' })}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={showMore}
          disabled={clearLink.isPending}
          accessibilityRole="button"
          accessibilityLabel={t('calorieLink.more', { defaultValue: 'More' })}
          className="py-1"
          testID="linked-workout-more"
        >
          <Icon name="ellipsis-horizontal" size={18} color={accentPrimary} />
        </TouchableOpacity>
      </View>

      {expanded && (
        <View className="border-t border-border-subtle bg-raised p-2">
          <Text className="text-xs font-semibold text-text-primary mb-1">
            {t('calorieLink.originalsTitle', {
              defaultValue: 'Original entries',
            })}
          </Text>
          {linkedCopies(linked).map((copy) => (
            <TouchableOpacity
              key={copy.source.id}
              onPress={() => onOpenSource(copy.source)}
              accessibilityRole="button"
              className="mt-1 rounded-lg border border-border-subtle bg-surface p-2"
              testID={`linked-copy-${copy.source.id}`}
            >
              <Text className="text-xs text-text-muted">
                {sourceDisplayName(copy.source.source ?? '')}
              </Text>
              <Text className="text-sm font-semibold text-text-primary">
                {copy.name}
              </Text>
              <Text className="text-xs text-text-muted">{summary(copy)}</Text>
              <View className="flex-row flex-wrap mt-1" style={{ gap: 4 }}>
                {(copy.gives.length
                  ? copy.gives.map((part) => parts[part])
                  : [
                      t('calorieLink.givesNothing', {
                        defaultValue: 'Not used',
                      }),
                    ]
                ).map((label) => (
                  <View
                    key={label}
                    className="rounded-full bg-raised px-2 py-0.5"
                  >
                    <Text className="text-xs text-text-secondary">{label}</Text>
                  </View>
                ))}
              </View>
            </TouchableOpacity>
          ))}
        </View>
      )}
      <LinkSyncedWorkoutSheet
        ref={sheetRef}
        entryId={entryId}
        entryDate={entryDate}
      />
    </View>
  );
};

export default LinkedWorkoutBar;
