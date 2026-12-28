import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { TrainingConflict } from '@workspace/shared';
import Icon from '../Icon';
import { useTrainingCalendarColors } from '../../hooks/useTrainingCalendarColors';
import { useAppLocale } from '../../localization';
import { conflictText } from '../../utils/trainingCalendarLabels';

interface TrainingTipProps {
  tip: TrainingConflict;
  /** Hides every tip of this kind. */
  onDismiss: () => void;
}

/** Planned days that work against each other, in the day's detail. */
const TrainingTip: React.FC<TrainingTipProps> = ({ tip, onDismiss }) => {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const colors = useTrainingCalendarColors();
  const { title, detail } = conflictText(t, tip, locale);
  return (
    <View
      testID={`training-tip-${tip.kind}`}
      className="flex-row bg-raised rounded-lg px-3 py-2.5 mt-2"
    >
      <Icon
        name="warning"
        size={16}
        color={
          tip.level === 'warning' ? colors.status.partial : colors.mutedIcon
        }
        style={{ marginRight: 10, marginTop: 2 }}
      />
      <View className="flex-1">
        <Text className="text-text-primary text-sm font-semibold">{title}</Text>
        <Text className="text-text-secondary text-xs mt-0.5">{detail}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={onDismiss}
          hitSlop={8}
          className="mt-1.5 self-start"
        >
          <Text className="text-accent-primary text-xs font-semibold">
            {t('trainingCalendar.tips.dismiss', {
              defaultValue: 'Hide tips like this',
            })}
          </Text>
        </Pressable>
      </View>
    </View>
  );
};

export default TrainingTip;
