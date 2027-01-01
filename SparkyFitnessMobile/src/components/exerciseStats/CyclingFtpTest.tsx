import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import type { CyclingTestResult } from '@workspace/shared';
import { formatLocalizedNumber } from '../../localization';
import { useSavePowerThreshold } from '../../hooks/useSavePowerThreshold';
import Button from '../ui/Button';

interface Props {
  /** What this ride's best 20 minutes suggests, when it holds that long. */
  result: CyclingTestResult | null;
  setWatts: number | null;
  /** False on a server without the setting, which would drop a save. */
  canSave: boolean;
}

/** The 20-minute test: how to ride it, and what this ride says. */
const CyclingFtpTest: React.FC<Props> = ({ result, setWatts, canSave }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const save = useSavePowerThreshold({
    field: 'cycling_ftp_watts',
    failureMessage: t('exerciseStatistics.ridePower.saveFailed', {
      defaultValue: 'Could not save threshold power.',
    }),
    onSaved: () => {},
  });

  return (
    <View
      className="mt-3 border-t border-border-subtle pt-3"
      testID="ride-power-test"
    >
      <Text className="text-text-primary text-sm font-semibold">
        {t('exerciseStatistics.ridePower.test.title', {
          defaultValue: '20-minute test',
        })}
      </Text>
      {result ? (
        <View className="mt-1" testID="ride-power-test-result">
          <Text className="text-text-primary text-sm">
            {t('exerciseStatistics.ridePower.test.result', {
              best: formatLocalizedNumber(result.bestWatts),
              watts: formatLocalizedNumber(result.ftpWatts),
              defaultValue:
                'Best 20 minutes of this ride: {{best}} W, which suggests a threshold power of {{watts}} W.',
            })}
          </Text>
          {result.ftpWatts === setWatts ? (
            <Text className="text-text-muted text-xs">
              {t('exerciseStatistics.ridePower.test.current', {
                defaultValue: 'This is your threshold power now.',
              })}
            </Text>
          ) : canSave ? (
            <Button
              variant="link"
              testID="ride-power-test-use"
              disabled={save.isPending}
              loading={save.isPending}
              onPress={() => save.mutate(result.ftpWatts)}
            >
              {t('exerciseStatistics.ridePower.test.use', {
                watts: formatLocalizedNumber(result.ftpWatts),
                defaultValue: 'Use {{watts}} W',
              })}
            </Button>
          ) : null}
        </View>
      ) : null}
      <Button
        variant="link"
        testID="ride-power-test-how"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((value) => !value)}
      >
        {t('exerciseStatistics.ridePower.test.how', {
          defaultValue: 'How to do the test',
        })}
      </Button>
      {open ? (
        <View testID="ride-power-test-steps">
          <Text className="text-text-muted text-xs mb-2">
            {t('exerciseStatistics.ridePower.test.needs', {
              defaultValue:
                'This app cannot read a power meter itself. Record the ride on a watch or bike computer that does, then sync it.',
            })}
          </Text>
          <Text className="text-text-muted text-xs mb-1">
            {t('exerciseStatistics.ridePower.test.warmUp', {
              defaultValue:
                'Warm up: 15 to 20 minutes of easy riding, with a few short efforts.',
            })}
          </Text>
          <Text className="text-text-muted text-xs mb-1">
            {t('exerciseStatistics.ridePower.test.effort', {
              defaultValue:
                'Ride 20 minutes as hard as you can hold evenly, without stopping.',
            })}
          </Text>
          <Text className="text-text-muted text-xs">
            {t('exerciseStatistics.ridePower.test.coolDown', {
              defaultValue: 'Cool down: 10 minutes or more of easy riding.',
            })}
          </Text>
        </View>
      ) : null}
    </View>
  );
};

export default CyclingFtpTest;
