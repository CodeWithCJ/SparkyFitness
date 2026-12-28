import React from 'react';
import { useTranslation } from 'react-i18next';
import { Text } from 'react-native';
import {
  estimateCyclingFtp,
  resolveCyclingFtp,
  rideStepWatts,
  rideStepZone,
  type IntervalStep,
} from '@workspace/shared';
import { formatLocalizedNumber } from '../../localization';
import { usePowerCurve } from '../../hooks/usePowerCurve';
import { usePreferences } from '../../hooks/usePreferences';

/**
 * What a ride step is held to: its heart rate zone, and the watts as well
 * when a threshold power is set or can be estimated.
 */
const RideStepTarget: React.FC<{ step: IntervalStep }> = ({ step }) => {
  const { t } = useTranslation();
  const { preferences } = usePreferences();
  const { data: powerBests } = usePowerCurve();
  const ftp = resolveCyclingFtp(
    preferences?.cycling_ftp_watts,
    estimateCyclingFtp(powerBests)
  );
  const zone = rideStepZone(step);
  const watts = ftp ? rideStepWatts(step, ftp.watts) : null;

  return (
    <Text className="text-text-muted text-xs">
      {watts
        ? t('runPrograms.detail.stepTargetWatts', {
            zone,
            min: formatLocalizedNumber(watts.minWatts),
            max: formatLocalizedNumber(watts.maxWatts),
            defaultValue: 'Heart rate zone {{zone}} · {{min}}–{{max}} W',
          })
        : t('runPrograms.detail.stepTarget', {
            zone,
            defaultValue: 'Heart rate zone {{zone}}',
          })}
    </Text>
  );
};

export default RideStepTarget;
