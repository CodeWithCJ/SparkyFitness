import { useQuery } from '@tanstack/react-query';
import { fetchWorkoutCoachingSettings } from '../services/api/workoutCoachingApi';
import { workoutCoachingSettingsQueryKey } from '../hooks/queryKeys';
import { useOnDeviceLabelScanStatus } from '../hooks/useOnDeviceLabelScanStatus';
import { useCycleSettings } from '../hooks/useCycleSettings';
import React from 'react';
import { Platform, Text } from 'react-native';
import { useTranslation } from 'react-i18next';
import { rankSettings } from '@workspace/shared';
import SettingsRow, { SettingsRowGroup } from './SettingsRow';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import {
  buildSettingsSearchIndex,
  type SettingsSearchEntry,
} from '../settings/settingsSearchIndex';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { useCanLockScreenOrientation } from '../utils/screenOrientation';
import { canUseLiquidGlass } from '../utils/liquidGlass';
import LiveHeartRateModule from '../../modules/live-heart-rate';

interface SettingsSearchResultsProps {
  query: string;
  connected: boolean;
  hasServer: boolean;
  sessionAuth: boolean;
  coaches: boolean;
  nfc: boolean;
  watch: boolean;
  discreet: boolean;
  onOpen: (entry: SettingsSearchEntry) => void;
}

/** The settings matching what is typed, each with where it lives. */
const SettingsSearchResults: React.FC<SettingsSearchResultsProps> = ({
  query,
  onOpen,
  ...availability
}) => {
  const { t } = useTranslation();
  const { isEnabled } = useMobileFeatures();
  const alerts = useAppPreferencesStore((s) => s.notificationsEnabled);
  const medicationReminders = useAppPreferencesStore(
    (s) => s.medicationRemindersEnabled
  );
  const canRotate = useCanLockScreenOrientation();
  const { settings: cycleSettings } = useCycleSettings();
  const { status: onDeviceStatus } = useOnDeviceLabelScanStatus();
  const { data: coachingSettings } = useQuery({
    queryKey: workoutCoachingSettingsQueryKey,
    queryFn: fetchWorkoutCoachingSettings,
    enabled: availability.hasServer && availability.connected,
  });

  const index = buildSettingsSearchIndex(t, {
    ...availability,
    isOn: isEnabled,
    alerts,
    medicationReminders,
    canRotate,
    cycleReady: !!cycleSettings?.onboarded_at,
    onDeviceScan: onDeviceStatus === 'available',
    sessionAdjustments: coachingSettings?.session_adjustments !== undefined,
    liquidGlass: canUseLiquidGlass(),
    headphoneHeartRate: LiveHeartRateModule?.isAvailable() === true,
    isIOS: Platform.OS === 'ios',
  });
  const results = rankSettings(index, query);

  if (results.length === 0) {
    return (
      <Text className="text-text-secondary text-base text-center py-8">
        {t('settings.search.noResults', { defaultValue: 'No settings found' })}
      </Text>
    );
  }

  return (
    <SettingsRowGroup>
      {results.map((entry) => (
        <SettingsRow
          key={`${entry.route}:${entry.id}`}
          testID={`setting-result-${entry.id}`}
          title={entry.title}
          subtitle={entry.path}
          onPress={() => onOpen(entry)}
        />
      ))}
    </SettingsRowGroup>
  );
};

export default SettingsSearchResults;
