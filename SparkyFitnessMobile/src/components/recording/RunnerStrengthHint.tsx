import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import { useAppPreferencesStore } from '../../stores/appPreferencesStore';
import Icon from '../Icon';

interface RunnerStrengthHintProps {
  onOpen: () => void;
}

/** One line that points a runner to the strength program, until it is used. */
const RunnerStrengthHint: React.FC<RunnerStrengthHintProps> = ({ onOpen }) => {
  const { t } = useTranslation();
  const mutedColor = useCSSVariable('--color-text-muted') as string;
  const seen = useAppPreferencesStore((s) => s.runnerStrengthHintSeen);
  const setSeen = useAppPreferencesStore((s) => s.setRunnerStrengthHintSeen);
  if (seen) return null;
  return (
    <View
      className="flex-row items-center bg-surface rounded-xl px-4 py-3 mt-4"
      testID="runner-strength-hint"
    >
      <Pressable
        className="flex-1 mr-3"
        accessibilityRole="button"
        onPress={() => {
          setSeen();
          onOpen();
        }}
      >
        <Text className="text-accent-primary text-base font-semibold">
          {t('workoutSplits.runner.hint.title', {
            defaultValue: 'Add strength for runners',
          })}
        </Text>
        <Text className="text-text-secondary text-sm mt-0.5">
          {t('workoutSplits.runner.hint.text', {
            defaultValue: 'Two short sessions a week, placed around your runs.',
          })}
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('workoutSplits.runner.hint.dismiss', {
          defaultValue: 'Hide this suggestion',
        })}
        hitSlop={12}
        onPress={setSeen}
      >
        <Icon name="close" size={18} color={mutedColor} />
      </Pressable>
    </View>
  );
};

export default RunnerStrengthHint;
