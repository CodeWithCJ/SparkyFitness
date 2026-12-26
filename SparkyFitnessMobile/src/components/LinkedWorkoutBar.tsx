import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, TouchableOpacity, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { useCSSVariable } from 'uniwind';
import {
  sessionEntries,
  sourceDisplayName,
  type ExerciseSessionResponse,
  type LinkedWorkout,
} from '@workspace/shared';
import Icon from './Icon';
import LinkSyncedWorkoutSheet, {
  type LinkSyncedWorkoutSheetRef,
} from './LinkSyncedWorkoutSheet';
import { useClearCalorieLink } from '../hooks/useCalorieLink';
import { formatDuration } from '../utils/workoutSession';

interface LinkedWorkoutBarProps {
  linked: LinkedWorkout;
  entryDate: string;
  /** Draws one of the two stored copies on its own. */
  renderSource: (source: ExerciseSessionResponse) => React.ReactNode;
}

/**
 * Sits under a merged workout: where its details come from, the two copies as
 * stored, and the way to change or remove the link.
 */
const LinkedWorkoutBar = ({
  linked,
  entryDate,
  renderSource,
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

  const sourceName = (session: ExerciseSessionResponse) =>
    sourceDisplayName(session.source ?? '');
  const { suppliedBy, stats } = linked;
  const summary = [
    stats.duration_minutes > 0 ? formatDuration(stats.duration_minutes) : null,
    stats.avg_heart_rate
      ? t('calorieLink.bpm', {
          value: stats.avg_heart_rate,
          defaultValue: '{{value}} bpm',
        })
      : null,
    t('calorieLink.exercisesFrom', {
      source: sourceName(suppliedBy.exercises),
      defaultValue: 'Exercises: {{source}}',
    }),
    t('calorieLink.routeFrom', {
      source: sourceName(suppliedBy.route),
      defaultValue: 'Time and distance: {{source}}',
    }),
    stats.avg_heart_rate
      ? t('calorieLink.heartRateFrom', {
          source: sourceName(suppliedBy.heart_rate),
          defaultValue: 'Heart rate: {{source}}',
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

  return (
    <View className="mb-2">
      <TouchableOpacity
        onPress={() => setExpanded((open) => !open)}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        className="flex-row items-center py-1"
        testID={`linked-workout-${linked.linkId}`}
      >
        <Icon name="link" size={14} color={accentPrimary} />
        <Text className="text-xs font-semibold text-accent-primary ml-1 mr-2">
          {t('calorieLink.badge', { defaultValue: '2 linked' })}
        </Text>
        <Text className="flex-1 text-xs text-text-muted" numberOfLines={2}>
          {summary}
        </Text>
        <Icon
          name={expanded ? 'chevron-up' : 'chevron-down'}
          size={14}
          color={accentPrimary}
        />
      </TouchableOpacity>
      {expanded && (
        <View className="pl-3">
          <View className="flex-row" style={{ gap: 16 }}>
            <TouchableOpacity
              onPress={() => sheetRef.current?.present()}
              accessibilityRole="button"
              className="py-1"
              testID="linked-workout-edit"
            >
              <Text className="text-sm font-semibold text-accent-primary">
                {t('calorieLink.editLink', { defaultValue: 'Edit link' })}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={unlink}
              disabled={clearLink.isPending}
              accessibilityRole="button"
              className="py-1"
              testID="linked-workout-unlink"
            >
              <Text className="text-sm font-semibold text-accent-primary">
                {t('calorieLink.unlink', { defaultValue: 'Unlink' })}
              </Text>
            </TouchableOpacity>
          </View>
          <Text className="text-xs text-text-muted mt-1">
            {t('calorieLink.originals', {
              defaultValue:
                'The two copies as stored. Deleting one keeps the other.',
            })}
          </Text>
          {linked.sources.map((source) => (
            <View key={source.id}>{renderSource(source)}</View>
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
