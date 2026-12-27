import React from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { getRunnerRoutine } from '@workspace/shared';
import {
  useRunnerRoutines,
  useStartRunnerRoutine,
} from '../hooks/useRunnerRoutines';
import Button from './ui/Button';

interface StretchNowButtonProps {
  navigation: Parameters<typeof useStartRunnerRoutine>[0];
}

/** Offered after a run, only to someone who added the "After a run" routine. */
const StretchNowButton: React.FC<StretchNowButtonProps> = ({ navigation }) => {
  const { t } = useTranslation();
  const { data } = useRunnerRoutines();
  const { startRoutine, isStarting } = useStartRunnerRoutine(navigation);

  const presetId = data?.routines.find(
    ({ id }) => id === 'after_run'
  )?.presetId;
  const routine = getRunnerRoutine('after_run');
  if (presetId == null || !routine) return null;

  return (
    <View className="mb-3">
      <Button
        variant="outline"
        disabled={isStarting}
        onPress={() => void startRoutine(presetId)}
      >
        {t('runnerRoutines.stretchNow', {
          minutes: routine.minutes,
          defaultValue: 'Stretch now · {{minutes}} min',
        })}
      </Button>
    </View>
  );
};

export default StretchNowButton;
