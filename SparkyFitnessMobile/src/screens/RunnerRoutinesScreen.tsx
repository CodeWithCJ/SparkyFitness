import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { RUNNER_ROUTINES } from '@workspace/shared';
import Button from '../components/ui/Button';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import {
  useAddRunnerRoutine,
  useRunnerRoutines,
  useStartRunnerRoutine,
} from '../hooks/useRunnerRoutines';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import type { RootStackScreenProps } from '../types/navigation';
import {
  addRoutineBody,
  routineDescription,
  routineName,
} from '../utils/runnerRoutines';
import { exerciseLabel, exerciseTarget } from '../utils/workoutSplits';

type Props = RootStackScreenProps<'RunnerRoutines'>;

/** The short mobility and strength routines for runners, each one preset. */
const RunnerRoutinesScreen: React.FC<Props> = ({ navigation }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const { data, isError } = useRunnerRoutines();
  const add = useAddRunnerRoutine();
  const { startRoutine, isStarting } = useStartRunnerRoutine(navigation);
  const guided = useAppPreferencesStore((s) => s.guidedWorkoutEnabled);

  const header = useScreenHeader({
    title: t('screens.runnerRoutines', { defaultValue: 'For runners' }),
    left: { kind: 'back' },
  });

  return (
    <>
      {header}
      <ScrollView
        className="flex-1 bg-background"
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + activeWorkoutBarPadding + 24,
        }}
      >
        <Text className="text-text-secondary text-sm">
          {t('runnerRoutines.intro', {
            defaultValue:
              'Short mobility and strength routines. Each one is saved as a preset you can change.',
          })}
        </Text>
        {!guided ? (
          <Text className="text-text-muted text-xs mt-2">
            {t('runnerRoutines.guidedHint', {
              defaultValue:
                'Turn on guided mode in Workout settings to have each hold timed and read out for you.',
            })}
          </Text>
        ) : null}
        {isError ? (
          <Text className="text-text-secondary text-sm mt-3">
            {t('runnerRoutines.unavailable', {
              defaultValue: 'Connect to your server to add or start a routine.',
            })}
          </Text>
        ) : null}

        {RUNNER_ROUTINES.map((routine) => {
          // Unknown until loaded, and on a server without routines: no button.
          const presetId = data?.routines.find(
            ({ id }) => id === routine.id
          )?.presetId;
          return (
            <View
              key={routine.id}
              className="bg-surface rounded-xl p-4 mt-4"
              testID={`runner-routine-${routine.id}`}
            >
              <Text className="text-text-primary text-base font-semibold">
                {routineName(t, routine.id)}
              </Text>
              <Text className="text-text-muted text-xs mt-0.5">
                {t('runnerRoutines.minutes', {
                  minutes: routine.minutes,
                  defaultValue: '{{minutes}} min',
                })}
              </Text>
              <Text className="text-text-secondary text-sm mt-2 mb-2">
                {routineDescription(t, routine.id)}
              </Text>
              {routine.exercises.map((exercise) => (
                <View
                  key={exercise.exerciseId}
                  className="flex-row justify-between mt-0.5"
                >
                  <Text className="text-text-secondary text-sm flex-1 mr-3">
                    {exerciseLabel(exercise.exerciseId)}
                  </Text>
                  <Text className="text-text-secondary text-sm">
                    {exerciseTarget(t, exercise)}
                  </Text>
                </View>
              ))}
              {presetId === null ? (
                <View className="mt-3">
                  <Button
                    variant="outline"
                    disabled={add.isPending}
                    onPress={() =>
                      add.mutate({
                        routineId: routine.id,
                        body: addRoutineBody(t, routine),
                      })
                    }
                  >
                    {t('runnerRoutines.add', { defaultValue: 'Add' })}
                  </Button>
                </View>
              ) : presetId !== undefined ? (
                <View className="mt-3">
                  <Button
                    disabled={isStarting}
                    onPress={() => void startRoutine(presetId)}
                  >
                    {t('runnerRoutines.start', { defaultValue: 'Start' })}
                  </Button>
                </View>
              ) : null}
            </View>
          );
        })}
      </ScrollView>
    </>
  );
};

export default RunnerRoutinesScreen;
