import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import Toast from 'react-native-toast-message';
import type { IndividualSessionResponse } from '@workspace/shared';
import { fetchExerciseEntry } from '../services/api/exerciseStatsApi';
import { addLog } from '../services/LogService';
import type { RootStackParamList } from '../types/navigation';
import { cardioSessionFromDiaryEntry } from '../utils/cardioSession';

/** Opens a run in the diary on the screen that fits what was recorded. */
export function useOpenDiaryRun(
  navigation: NativeStackNavigationProp<RootStackParamList>,
  distanceUnit: 'km' | 'miles'
) {
  const { t } = useTranslation();
  const [opening, setOpening] = useState(false);

  const openRun = async (entryId: string) => {
    setOpening(true);
    try {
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
    } catch (error) {
      addLog(`[Runs] Could not open the run: ${error}`, 'WARNING');
      Toast.show({
        type: 'error',
        text1: t('runPrograms.detail.openFailed', {
          defaultValue: 'Could not open that run',
        }),
        text2: t('runPrograms.detail.openFailedHint', {
          defaultValue: 'It may have been deleted from your diary.',
        }),
      });
    } finally {
      setOpening(false);
    }
  };

  return { openRun, opening };
}
