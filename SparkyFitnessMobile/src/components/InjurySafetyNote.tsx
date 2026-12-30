import React from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { INJURY_WARNING_SIGNS } from '@workspace/shared';
import { warningSignLabel } from '../utils/injuryLabels';

const InjurySafetyNote: React.FC = () => {
  const { t } = useTranslation();
  return (
    <View className="rounded-xl border border-border p-4 gap-1">
      <Text className="text-sm font-semibold text-text-primary">
        {t('injuries.safety.title', {
          defaultValue: 'See a doctor first if you have any of:',
        })}
      </Text>
      <Text className="text-sm text-text-primary">
        {INJURY_WARNING_SIGNS.map((sign) => warningSignLabel(t, sign)).join(
          ' · '
        )}
      </Text>
      <Text className="text-xs text-text-muted">
        {t('injuries.safety.disclaimer', {
          defaultValue:
            'This records what you log. It does not diagnose, and it never says you are fit to train.',
        })}
      </Text>
    </View>
  );
};

export default InjurySafetyNote;
