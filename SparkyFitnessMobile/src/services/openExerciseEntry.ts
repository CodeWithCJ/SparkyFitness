import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { IndividualSessionResponse } from '@workspace/shared';
import type { RootStackParamList } from '../types/navigation';
import { cardioSessionFromDiaryEntry } from '../utils/cardioSession';
import { fetchExerciseEntry } from './api/exerciseStatsApi';

/**
 * Opens one diary activity from its id: the stats screen for a run, walk or
 * ride, the activity screen for anything else. Throws when it cannot be read.
 */
export async function openExerciseEntry(
  navigation: Pick<NativeStackNavigationProp<RootStackParamList>, 'navigate'>,
  entryId: string,
  distanceUnit: 'km' | 'miles'
): Promise<void> {
  const entry = await fetchExerciseEntry(entryId);
  const session = {
    ...entry,
    type: 'individual',
    name: entry.exercise_snapshot?.name ?? null,
  } as IndividualSessionResponse;
  const cardio = cardioSessionFromDiaryEntry(session, distanceUnit, {
    allowInApp: true,
  });
  if (cardio) {
    navigation.navigate('CardioSession', {
      session: cardio,
      distanceUnit,
      diaryEntry: session,
    });
  } else {
    navigation.navigate('ActivityDetail', { session });
  }
}
