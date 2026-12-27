import React from 'react';
import { View } from 'react-native';
import { isInjuryOpen } from '@workspace/shared';
import InjuryPainCheckin from './InjuryPainCheckin';
import { useInjuries } from '../hooks/useInjuries';
import { useMobileFeatures } from '../hooks/useMobileFeatures';

/**
 * The question after a run or a lift, one per open injury. Nothing is shown
 * with no open injury, or while the Injuries feature is off.
 */
const InjuryCheckinSection: React.FC<{ date: string }> = ({ date }) => {
  const { isEnabled } = useMobileFeatures();
  const enabled = isEnabled('injuries');
  const { data } = useInjuries({ enabled });
  const open = enabled ? (data ?? []).filter(isInjuryOpen) : [];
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
