import { useCallback } from 'react';
import { Alert } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { getAppLocale } from '../localization';
import { useDiaryDateStore } from '../stores/diaryDateStore';
import type { RootStackParamList } from '../types/navigation';
import { formatDateLabel, normalizeDate } from '../utils/dateUtils';

/**
 * After a food or meal is copied to another day (#4192), asks whether to
 * open that day in the Diary or stay on the day being viewed, so more can be
 * copied from it. A copy within the same day asks nothing.
 */
export function useOfferJumpToCopiedDay() {
  const { t } = useTranslation();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();

  return useCallback(
    (sourceDate: string, targetDate: string) => {
      const target = normalizeDate(targetDate);
      if (target === normalizeDate(sourceDate)) return;
      const day = formatDateLabel(target, t, getAppLocale());
      Alert.alert(
        t('foodEntryCopy.jumpTitle', {
          defaultValue: 'Go to {{day}}?',
          day,
        }),
        t('foodEntryCopy.jumpMessage', {
          defaultValue:
            'Open the day you copied to, or stay here to copy something else.',
        }),
        [
          {
            text: t('foodEntryCopy.jumpStay', { defaultValue: 'Stay' }),
            style: 'cancel',
          },
          {
            text: t('foodEntryCopy.jumpGo', { defaultValue: 'Go to day' }),
            onPress: () => {
              const diary = useDiaryDateStore.getState();
              diary.syncTodayRollover();
              diary.setSelectedDate(target);
              navigation.popTo('Tabs', {
                screen: 'Diary',
                params: { selectedDate: target },
              });
            },
          },
        ]
      );
    },
    [navigation, t]
  );
}
