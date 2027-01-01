import React from 'react';
import { Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import Button from './ui/Button';
import { useTrimActivity, useTrimState } from '../hooks/useActivityTrim';
import type { RootStackParamList } from '../types/navigation';

/** Trim, the Trimmed mark and Undo, for an activity with a route. */
const TrimActivityRow: React.FC<{ entryId: string }> = ({ entryId }) => {
  const { t } = useTranslation();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { data: state } = useTrimState(entryId);
  const { undo } = useTrimActivity(entryId);
  if (!state?.can_trim) return null;
  return (
    <View className="mt-4 flex-row items-center justify-end gap-2">
      {state.trimmed ? (
        <>
          <Text className="mr-auto text-sm text-text-secondary">
            {t('trimActivity.trimmed', { defaultValue: 'Trimmed' })}
          </Text>
          <Button
            variant="ghost"
            loading={undo.isPending}
            onPress={() => undo.mutate()}
          >
            {t('trimActivity.undo', { defaultValue: 'Undo' })}
          </Button>
        </>
      ) : null}
      <Button
        variant="secondary"
        testID="trim-activity"
        onPress={() => navigation.navigate('TrimActivity', { entryId })}
      >
        {t('trimActivity.action', { defaultValue: 'Trim' })}
      </Button>
    </View>
  );
};

export default TrimActivityRow;
