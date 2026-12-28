import React, { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import Toast from 'react-native-toast-message';

import SettingsRow, { SettingsRowGroup } from './SettingsRow';
import SegmentedControl from './SegmentedControl';
import TimeSheet, { type TimeSheetRef } from './TimeSheet';
import Switch from './ui/Switch';
import { SettingsTarget } from './SettingsTarget';
import {
  BEDTIME_REMINDER_LEAD_OPTIONS,
  useAppPreferencesStore,
  type BedtimeReminderLead,
  type BedtimeReminderSource,
} from '../stores/appPreferencesStore';
import { usePreferences } from '../hooks/usePreferences';
import { bedtimeQueryKey, preferencesQueryKey } from '../hooks/queryKeys';
import { queryClient } from '../hooks/queryClient';
import {
  rememberPreferences,
  updatePreferences,
} from '../services/api/preferencesApi';
import { accountGeneration } from '../offline/accountGeneration';
import { getActiveServerConfigId } from '../services/storage';
import { serverOnScreen } from '../hooks/serverOnScreen';
import { syncBedtimeReminders } from '../services/bedtimeReminderService';
import { requestNotificationPermission } from '../services/notifications';
import { formatTimeLabel } from '../utils/entryTimeDisplay';

type LeadKey = `${BedtimeReminderLead}`;

/** The Sleep group of Notification settings: the bedtime reminder. */
const BedtimeReminderSettings: React.FC = () => {
  const { t } = useTranslation();
  const { preferences } = usePreferences();
  const timeSheetRef = useRef<TimeSheetRef>(null);
  const latestSave = useRef(0);
  const enabled = useAppPreferencesStore((s) => s.bedtimeReminderEnabled);
  const lead = useAppPreferencesStore((s) => s.bedtimeReminderLeadMinutes);
  const source = useAppPreferencesStore((s) => s.bedtimeReminderSource);
  const setEnabled = useAppPreferencesStore((s) => s.setBedtimeReminderEnabled);
  const setLead = useAppPreferencesStore(
    (s) => s.setBedtimeReminderLeadMinutes
  );
  const setSource = useAppPreferencesStore((s) => s.setBedtimeReminderSource);

  const targetBedtime = preferences?.target_bedtime?.slice(0, 5) ?? '';
  const title = t('notificationSettings.bedtimeReminder', {
    defaultValue: 'Bedtime reminder',
  });

  const handleToggle = async (value: boolean) => {
    if (!value) {
      setEnabled(false);
      return;
    }
    if ((await requestNotificationPermission()) === 'granted') {
      setEnabled(true);
    }
  };

  const saveTargetBedtime = async (time: string) => {
    const save = ++latestSave.current;
    try {
      // The account the save belongs to, taken before the request goes out.
      const generation = accountGeneration();
      const serverConfig = serverOnScreen(queryClient);
      const serverConfigId =
        serverConfig?.id ?? (await getActiveServerConfigId().catch(() => null));
      if (accountGeneration() !== generation) return;
      // The request goes to the server the screen shows.
      const data = { target_bedtime: time };
      const saved = serverConfig
        ? await updatePreferences(data, serverConfig)
        : await updatePreferences(data);
      // An older answer must not replace a newer save's.
      if (accountGeneration() !== generation || save !== latestSave.current) {
        return;
      }
      // The server's answer is the source of truth: keep it rather than
      // refetching, which offline could bring back an older snapshot.
      await queryClient.cancelQueries({ queryKey: preferencesQueryKey });
      if (accountGeneration() !== generation || save !== latestSave.current) {
        return;
      }
      queryClient.setQueryData(preferencesQueryKey, saved);
      if (saved) await rememberPreferences(saved, serverConfigId, generation);
      await queryClient.invalidateQueries({ queryKey: bedtimeQueryKey });
      await syncBedtimeReminders();
    } catch {
      Toast.show({
        type: 'error',
        text1: t('notificationSettings.bedtimeSaveFailed', {
          defaultValue: "Couldn't save your bedtime.",
        }),
      });
    }
  };

  return (
    <>
      <SettingsRowGroup
        title={t('notificationSettings.bedtime', { defaultValue: 'Sleep' })}
      >
        <SettingsTarget id="bedtimeReminder">
          <SettingsRow
            title={title}
            subtitle={t('notificationSettings.bedtimeReminderSubtitle', {
              defaultValue: 'A nudge to wind down before bed',
            })}
            subtitleNumberOfLines={0}
            rightAccessory={
              <Switch
                accessibilityLabel={title}
                value={enabled}
                onValueChange={handleToggle}
              />
            }
          />
        </SettingsTarget>
        {enabled && (
          <SettingsRow
            title={t('notificationSettings.bedtimeLead', {
              defaultValue: 'How long before',
            })}
            subtitle={
              <View className="mt-2">
                <SegmentedControl
                  segments={BEDTIME_REMINDER_LEAD_OPTIONS.map((minutes) => ({
                    key: String(minutes) as LeadKey,
                    label: t('notificationSettings.bedtimeLeadOption', {
                      defaultValue: '{{minutes}}m',
                      minutes,
                    }),
                  }))}
                  activeKey={String(lead) as LeadKey}
                  onSelect={(key) =>
                    setLead(Number(key) as BedtimeReminderLead)
                  }
                />
              </View>
            }
          />
        )}
        {enabled && (
          <SettingsRow
            title={t('notificationSettings.bedtimeSource', {
              defaultValue: 'Remind me before',
            })}
            subtitle={
              <View className="mt-2">
                <SegmentedControl<BedtimeReminderSource>
                  segments={[
                    {
                      key: 'suggestion',
                      label: t('notificationSettings.bedtimeSourceSuggestion', {
                        defaultValue: 'Suggestion',
                      }),
                    },
                    {
                      key: 'target',
                      label: t('notificationSettings.bedtimeSourceTarget', {
                        defaultValue: 'My setting',
                      }),
                    },
                  ]}
                  activeKey={source}
                  onSelect={setSource}
                />
              </View>
            }
          />
        )}
        <SettingsRow
          title={t('notificationSettings.bedtimeInSettings', {
            defaultValue: 'Bedtime in your settings',
          })}
          rightAccessory={
            <Text className="text-text-secondary text-base">
              {formatTimeLabel(targetBedtime, preferences?.time_format) ?? '-'}
            </Text>
          }
          onPress={() => timeSheetRef.current?.present()}
        />
      </SettingsRowGroup>
      <TimeSheet
        ref={timeSheetRef}
        value={targetBedtime}
        timeFormat={preferences?.time_format}
        commitOn="done"
        onSelectTime={(time) => void saveTargetBedtime(time)}
      />
    </>
  );
};

export default BedtimeReminderSettings;
