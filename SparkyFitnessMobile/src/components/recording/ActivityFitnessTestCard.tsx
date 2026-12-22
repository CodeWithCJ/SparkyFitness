import React from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import Toast from 'react-native-toast-message';
import {
  exerciseEntrySport,
  type FitnessTestActivityCandidate,
} from '@workspace/shared';
import Button from '../ui/Button';
import { cardioSessionDetailQueryKey } from '../../hooks/queryKeys';
import { fetchExerciseEntry } from '../../services/api/exerciseStatsApi';
import {
  saveFitnessTestFromActivity,
  useFitnessTestCandidates,
} from '../../services/fitnessTestService';
import type { RootStackParamList } from '../../types/navigation';
import {
  fitnessTestName,
  fitnessTestResultText,
  paceText,
} from '../../utils/fitnessTest';
import { formatClock } from '../../utils/gpsRecording';

/**
 * Lets a run that was recorded as an ordinary run (a synced Garmin run, or
 * any run with a stored track) count as a fitness test. The server reads the
 * best stretch of the run for each test (its fastest 5 km, farthest 12 or 30
 * minutes) and the card offers the ones that make a believable result. Saving
 * sets the person's training paces, as a guided test does, and opens the
 * result. Renders nothing for a run that already counts as a test (the badge
 * shows it), for anything but a run, or when the run holds no test.
 */
const ActivityFitnessTestCard: React.FC<{
  exerciseEntryId: string;
  unit: 'km' | 'miles';
}> = ({ exerciseEntryId, unit }) => {
  const { t } = useTranslation();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [saving, setSaving] = React.useState<string | null>(null);

  const entryQuery = useQuery({
    queryKey: cardioSessionDetailQueryKey('entry', exerciseEntryId),
    queryFn: () => fetchExerciseEntry(exerciseEntryId),
  });
  const isRun =
    entryQuery.data !== undefined &&
    exerciseEntrySport(entryQuery.data) === 'running';
  const candidatesQuery = useFitnessTestCandidates(exerciseEntryId, isRun);
  const data = candidatesQuery.data;
  if (!isRun || !data || data.existing_test_id) return null;
  if (data.candidates.length === 0) return null;

  const save = async (candidate: FitnessTestActivityCandidate) => {
    if (saving) return;
    setSaving(candidate.test_type);
    try {
      const saved = await saveFitnessTestFromActivity({
        exercise_entry_id: exerciseEntryId,
        test_type: candidate.test_type,
      });
      // A late save must not pull the person off a screen opened meanwhile.
      if (navigation.isFocused()) {
        navigation.navigate('FitnessTestResult', { id: saved.id });
      }
    } catch {
      Toast.show({
        type: 'error',
        text1: t('fitnessTest.fromActivity.saveFailed', {
          defaultValue: 'Could not save the fitness test. Try again.',
        }),
      });
    } finally {
      setSaving(null);
    }
  };

  return (
    <View
      className="bg-surface rounded-xl p-4 mb-4 shadow-sm"
      testID="activity-fitness-test-card"
    >
      <Text className="text-text-primary text-base font-semibold">
        {t('fitnessTest.fromActivity.title', {
          defaultValue: 'Use as a fitness test',
        })}
      </Text>
      <Text className="text-text-secondary text-sm mt-1">
        {data.surface === 'indoor'
          ? t('fitnessTest.fromActivity.introIndoor', {
              defaultValue:
                'This indoor run holds a hard stretch that can set your training paces. The fastest stretch of the required length counts, so on a short run it can include a warm-up or cool-down. With no incline given it is counted as run.',
            })
          : t('fitnessTest.fromActivity.intro', {
              defaultValue:
                'This run holds a hard stretch that can set your training paces. The fastest stretch of the required length counts, so on a short run it can include a warm-up or cool-down.',
            })}
      </Text>
      {data.candidates.map((candidate) => (
        <View
          key={candidate.test_type}
          className="mt-3"
          testID={`activity-fitness-test-${candidate.test_type}`}
        >
          <Text className="text-text-primary text-sm font-semibold">
            {fitnessTestName(t, candidate.test_type)}
          </Text>
          <Text className="text-text-secondary text-sm">
            {fitnessTestResultText(t, candidate, unit)}
          </Text>
          <Text className="text-text-muted text-xs mt-0.5">
            {t('fitnessTest.fromActivity.where', {
              start: formatClock(candidate.start_seconds),
              end: formatClock(candidate.end_seconds),
              threshold: paceText(
                t,
                candidate.threshold_pace_seconds_per_km,
                unit
              ),
              defaultValue:
                'From {{start}} to {{end}} into the run · Threshold {{threshold}}',
            })}
          </Text>
          <View className="mt-2">
            <Button
              variant="outline"
              loading={saving === candidate.test_type}
              disabled={saving !== null}
              onPress={() => void save(candidate)}
              testID={`activity-fitness-test-save-${candidate.test_type}`}
            >
              {t('fitnessTest.fromActivity.save', {
                defaultValue: 'Save as my fitness test',
              })}
            </Button>
          </View>
        </View>
      ))}
    </View>
  );
};

export default ActivityFitnessTestCard;
