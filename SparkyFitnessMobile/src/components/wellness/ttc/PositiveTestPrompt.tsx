import React, { useState } from 'react';
import { Text, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { useTranslation } from 'react-i18next';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { pregnancyPrefillFromTest } from '@workspace/shared';
import { useCycleFertility } from '../../../hooks/useCycleInsights';
import { useCycleHistory } from '../../../hooks/useCycleHistory';
import type { RootStackParamList } from '../../../types/navigation';
import Button from '../../ui/Button';
import TestDisclaimer from './TestDisclaimer';

const PositiveTestPrompt: React.FC<{
  testDay: string;
  onDismiss: () => void;
  /**
   * Saves what is typed in the log: setting up pregnancy changes the mode,
   * which swaps this log out. Resolves false when it could not be saved.
   */
  onBeforeStart: () => Promise<boolean>;
}> = ({ testDay, onDismiss, onBeforeStart }) => {
  const { t } = useTranslation();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { fertility, isLoading } = useCycleFertility(testDay);
  const { cycles, isLoading: isHistoryLoading } = useCycleHistory();

  const [isSaving, setIsSaving] = useState(false);

  const start = async () => {
    setIsSaving(true);
    const saved = await onBeforeStart();
    setIsSaving(false);
    if (!saved) {
      Toast.show({
        type: 'error',
        text1: t('cycleTests.logNotSaved', {
          defaultValue: 'Could not save your log',
        }),
        text2: t('cycleTests.logNotSavedHint', {
          defaultValue: 'Save it, then start pregnancy tracking.',
        }),
      });
      return;
    }
    const prefill = pregnancyPrefillFromTest({
      testDay,
      ovulationDay: fertility?.ovulationEstimate?.date,
      cycleStarts: cycles.map((c) => c.start_date),
    });
    onDismiss();
    navigation.navigate('PregnancySetup', {
      fromPositiveTest: true,
      prefill: prefill ?? undefined,
    });
  };

  return (
    <View className="bg-surface rounded-xl p-4 gap-3 border-2 border-accent-primary">
      <Text className="text-text-primary text-base font-bold">
        {t('cycleTests.positiveTitle', {
          defaultValue: 'Positive pregnancy test logged',
        })}
      </Text>
      <Text className="text-text-primary text-sm">
        {t('cycleTests.positiveConfirm', {
          defaultValue: 'Confirm the result with your healthcare provider.',
        })}
      </Text>
      <Button
        variant="primary"
        disabled={isLoading || isHistoryLoading || isSaving}
        onPress={start}
      >
        {t('cycleTests.startPregnancy', {
          defaultValue: 'Start pregnancy tracking',
        })}
      </Button>
      <Button variant="ghost" onPress={onDismiss}>
        {t('cycleTests.notNow', { defaultValue: 'Not now' })}
      </Button>
      <TestDisclaimer />
    </View>
  );
};

export default PositiveTestPrompt;
