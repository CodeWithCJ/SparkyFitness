import React from 'react';
import { Text, View } from 'react-native';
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
}> = ({ testDay, onDismiss }) => {
  const { t } = useTranslation();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { fertility, isLoading } = useCycleFertility(testDay);
  const { cycles } = useCycleHistory();

  const start = () => {
    const cycleStart = cycles
      .map((c) => c.start_date)
      .filter((day) => day <= testDay)
      .sort()
      .pop();
    const prefill = pregnancyPrefillFromTest({
      testDay,
      ovulationDay: fertility?.ovulationEstimate?.date,
      cycleStart,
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
      <Button variant="primary" disabled={isLoading} onPress={start}>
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
