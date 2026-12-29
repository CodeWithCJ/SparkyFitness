import React from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { isInjuryOpen } from '@workspace/shared';
import InjuryPainCheckin from './InjuryPainCheckin';
import { useInjuries } from '../hooks/useInjuries';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import { ApiError } from '../services/api/errors';

/**
 * The question after a run or a lift, one per open injury. Nothing is shown
 * with no open injury, or while the Injuries feature is off. A failed read
 * says so, with a retry, rather than looking like no injury.
 */
const InjuryCheckinSection: React.FC<{ date: string }> = ({ date }) => {
  const { t } = useTranslation();
  const { isEnabled } = useMobileFeatures();
  const enabled = isEnabled('injuries');
  const { data, isError, error, refetch } = useInjuries({ enabled });
  // A server from before Injuries answers 404: it has no such feature, which
  // is not a failed read.
  const notOnServer = error instanceof ApiError && error.statusCode === 404;
  if (enabled && isError && !data && !notOnServer) {
    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => void refetch()}
        className="bg-surface rounded-xl p-4 mb-4"
      >
        <Text className="text-sm text-text-secondary">
          {t('injuries.loadFailed', {
            defaultValue: 'Could not load your injuries.',
          })}
        </Text>
      </Pressable>
    );
  }
  // Only from the day the injury started: an earlier day has nothing to rate.
  const open = enabled
    ? (data ?? []).filter(
        (injury) => isInjuryOpen(injury) && injury.started_on <= date
      )
    : [];
  if (open.length === 0) return null;
  return (
    <View className="bg-surface rounded-xl p-4 mb-4 gap-5">
      {open.map((injury) => (
        <InjuryPainCheckin key={injury.id} injury={injury} date={date} />
      ))}
    </View>
  );
};

export default InjuryCheckinSection;
