import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import { shareFormat, type ExercisePRMatrixResponse } from '@workspace/shared';
import Icon from '../Icon';
import type { RootStackParamList } from '../../types/navigation';
import { formatDayLabel } from '../../utils/dayLabel';
import { useShareUnits } from './useShareWords';

/** Estimated strength maxes; pressing one makes its share card. */
const StrengthRecords: React.FC<{
  records: ExercisePRMatrixResponse['strength1RMs'];
}> = ({ records }) => {
  const { t } = useTranslation();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const format = shareFormat(useShareUnits());
  return (
    <View className="bg-surface rounded-xl p-4 mb-4">
      <Text className="text-text-primary text-base font-bold mb-2">
        {t('personalRecords.strength', { defaultValue: 'Strength' })}
      </Text>
      {records.map((record) => (
        <Pressable
          key={record.exerciseName}
          className="flex-row items-center justify-between py-2"
          accessibilityRole="button"
          accessibilityLabel={t('personalRecords.shareRecord', {
            defaultValue: 'Share {{exercise}} record',
            exercise: record.exerciseName,
          })}
          onPress={() =>
            navigation.navigate('ShareCard', {
              request: { kind: 'pr', record },
            })
          }
        >
          <View className="flex-1 mr-3">
            <Text className="text-text-primary text-base font-semibold">
              {record.exerciseName}
            </Text>
            <Text className="text-text-muted text-xs mt-0.5">
              {formatDayLabel(record.achievedAt)}
            </Text>
          </View>
          <Text className="text-text-primary text-base font-bold mr-3">
            {format.weight(record.weightKg)} × {record.reps}
          </Text>
          <Icon name="share" size={18} color="#999" />
        </Pressable>
      ))}
    </View>
  );
};

export default StrengthRecords;
