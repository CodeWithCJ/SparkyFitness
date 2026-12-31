import {
  NotSearchable,
  SettingsTarget,
  SettingsTargetScrollView,
} from '../components/SettingsTarget';
import React, { useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { View, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';

import BottomSheetPicker from '../components/BottomSheetPicker';
import SettingsRow, { SettingsRowGroup } from '../components/SettingsRow';
import FeaturesOffNotice from '../components/FeaturesOffNotice';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import NotificationPermissionBanner, {
  type NotificationPermissionBannerHandle,
} from '../components/NotificationPermissionBanner';
import SegmentedControl from '../components/SegmentedControl';
import TimeSheet, { type TimeSheetRef } from '../components/TimeSheet';
import BedtimeReminderSettings from '../components/BedtimeReminderSettings';
import Switch from '../components/ui/Switch';
import {
  maybePromptForExactAlarmPermission,
  requestNotificationPermission,
  setNotificationsEnabled,
  setRestTimerNotificationsEnabled,
} from '../services/notifications';
import {
  MEDICATION_REMINDER_SNOOZE_OPTIONS,
  WATER_REMINDER_INTERVAL_OPTIONS,
  useAppPreferencesStore,
  type MedicationReminderSnoozeMinutes,
  type WaterReminderIntervalHours,
} from '../stores/appPreferencesStore';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { usePreferences } from '../hooks/usePreferences';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import { useServerConnection } from '../hooks/useServerConnection';
import { markCheckinReminderOfferShown } from '../services/checkinReminderOffer';
import {
  MAX_CHECKIN_REMINDERS,
  MAX_ORAL_CARE_REMINDERS,
} from '../utils/checkinReminderTimes';
import { formatTimeLabel } from '../utils/entryTimeDisplay';
import { useReminderTimeRows } from '../components/ReminderTimeRows';
import { isValidReminderWindow } from '../utils/hydrationReminder';
import type { RootStackScreenProps } from '../types/navigation';

type IntervalKey = `${WaterReminderIntervalHours}`;
type SnoozeMinutesKey = `${MedicationReminderSnoozeMinutes}`;

type NotificationSettingsScreenProps =
  RootStackScreenProps<'NotificationSettings'>;

const NotificationSettingsScreen: React.FC<NotificationSettingsScreenProps> = ({
  navigation,
}) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const notificationsEnabled = useAppPreferencesStore(
    (s) => s.notificationsEnabled
  );
  const restTimerNotificationsEnabled = useAppPreferencesStore(
    (s) => s.restTimerNotificationsEnabled
  );
  const fastingGoalNotificationsEnabled = useAppPreferencesStore(
    (s) => s.fastingGoalNotificationsEnabled
  );
  const fastingLiveTimerEnabled = useAppPreferencesStore(
    (s) => s.fastingLiveTimerEnabled
  );
  const setFastingLiveTimerEnabled = useAppPreferencesStore(
    (s) => s.setFastingLiveTimerEnabled
  );
  const setFastingGoalNotificationsEnabled = useAppPreferencesStore(
    (s) => s.setFastingGoalNotificationsEnabled
  );
  const medicationRemindersEnabled = useAppPreferencesStore(
    (s) => s.medicationRemindersEnabled
  );
  const setMedicationRemindersEnabled = useAppPreferencesStore(
    (s) => s.setMedicationRemindersEnabled
  );
  const medicationReminderRepeats = useAppPreferencesStore(
    (s) => s.medicationReminderRepeats
  );
  const setMedicationReminderRepeats = useAppPreferencesStore(
    (s) => s.setMedicationReminderRepeats
  );
  const medicationReminderHideNames = useAppPreferencesStore(
    (s) => s.medicationReminderHideNames
  );
  const setMedicationReminderHideNames = useAppPreferencesStore(
    (s) => s.setMedicationReminderHideNames
  );
  const medicationReminderConsolidate = useAppPreferencesStore(
    (s) => s.medicationReminderConsolidate
  );
  const setMedicationReminderConsolidate = useAppPreferencesStore(
    (s) => s.setMedicationReminderConsolidate
  );
  const medicationReminderSnoozeMinutes = useAppPreferencesStore(
    (s) => s.medicationReminderSnoozeMinutes
  );
  const setMedicationReminderSnoozeMinutes = useAppPreferencesStore(
    (s) => s.setMedicationReminderSnoozeMinutes
  );
  const waterReminderEnabled = useAppPreferencesStore(
    (s) => s.waterReminderEnabled
  );
  const setWaterReminderEnabled = useAppPreferencesStore(
    (s) => s.setWaterReminderEnabled
  );
  const waterReminderIntervalHours = useAppPreferencesStore(
    (s) => s.waterReminderIntervalHours
  );
  const setWaterReminderIntervalHours = useAppPreferencesStore(
    (s) => s.setWaterReminderIntervalHours
  );
  const waterReminderWindowStart = useAppPreferencesStore(
    (s) => s.waterReminderWindowStart
  );
  const waterReminderWindowEnd = useAppPreferencesStore(
    (s) => s.waterReminderWindowEnd
  );
  const setWaterReminderWindow = useAppPreferencesStore(
    (s) => s.setWaterReminderWindow
  );
  const checkinRemindersEnabled = useAppPreferencesStore(
    (s) => s.checkinRemindersEnabled
  );
  const setCheckinRemindersEnabled = useAppPreferencesStore(
    (s) => s.setCheckinRemindersEnabled
  );
  const checkinReminderTimes = useAppPreferencesStore(
    (s) => s.checkinReminderTimes
  );
  const setCheckinReminderTimes = useAppPreferencesStore(
    (s) => s.setCheckinReminderTimes
  );
  const { preferences } = usePreferences();
  const startTimeSheetRef = useRef<TimeSheetRef>(null);
  const endTimeSheetRef = useRef<TimeSheetRef>(null);
  const usesNativeHeader = useNativeIOSHeadersActive();
  const bannerRef = useRef<NotificationPermissionBannerHandle>(null);

  const handleNotificationsToggle = useCallback(async (value: boolean) => {
    if (!value) {
      await setNotificationsEnabled(false);
      return;
    }
    // Ask first: switching on without permission would let reminders be
    // rescheduled (and cancelled) before the grant arrives, and a denial
    // would leave the toggle showing on. The banner explains a denial.
    const status = await requestNotificationPermission();
    bannerRef.current?.refresh();
    if (status === 'granted') await setNotificationsEnabled(true);
  }, []);

  const handleMedicationRemindersToggle = useCallback(
    async (value: boolean) => {
      if (!value) {
        setMedicationRemindersEnabled(false);
        return;
      }
      const status = await requestNotificationPermission();
      bannerRef.current?.refresh();
      // Without OS permission the toggle would show "on" while reminders
      // silently never fire; leave it off until permission is granted. The
      // permission banner above explains and links to system settings.
      if (status === 'granted') {
        setMedicationRemindersEnabled(true);
        // Scheduled reminders ring late on Android without the exact-alarm
        // special access; nudge once when the user opts in.
        await maybePromptForExactAlarmPermission();
      }
    },
    [setMedicationRemindersEnabled]
  );

  const handleWaterRemindersToggle = useCallback(
    async (value: boolean) => {
      if (!value) {
        setWaterReminderEnabled(false);
        return;
      }
      const status = await requestNotificationPermission();
      bannerRef.current?.refresh();
      // Same rule as medication reminders: never show "on" while the OS would
      // silently drop every reminder.
      if (status === 'granted') setWaterReminderEnabled(true);
    },
    [setWaterReminderEnabled]
  );

  const handleCheckinRemindersToggle = useCallback(
    async (value: boolean) => {
      // Whoever uses this toggle has made their choice; skip the one-time offer.
      void markCheckinReminderOfferShown();
      if (!value) {
        setCheckinRemindersEnabled(false);
        return;
      }
      const status = await requestNotificationPermission();
      bannerRef.current?.refresh();
      // Same rule as the other reminders: never show "on" while the OS would
      // silently drop every reminder.
      if (status === 'granted') setCheckinRemindersEnabled(true);
    },
    [setCheckinRemindersEnabled]
  );

  const immunizationRemindersEnabled = useAppPreferencesStore(
    (s) => s.immunizationRemindersEnabled
  );
  const setImmunizationRemindersEnabled = useAppPreferencesStore(
    (s) => s.setImmunizationRemindersEnabled
  );
  const handleImmunizationRemindersToggle = useCallback(
    async (value: boolean) => {
      if (!value) {
        setImmunizationRemindersEnabled(false);
        return;
      }
      const status = await requestNotificationPermission();
      bannerRef.current?.refresh();
      if (status === 'granted') setImmunizationRemindersEnabled(true);
    },
    [setImmunizationRemindersEnabled]
  );

  const oralCareRemindersEnabled = useAppPreferencesStore(
    (s) => s.oralCareRemindersEnabled
  );
  const setOralCareRemindersEnabled = useAppPreferencesStore(
    (s) => s.setOralCareRemindersEnabled
  );
  const oralCareReminderTimes = useAppPreferencesStore(
    (s) => s.oralCareReminderTimes
  );
  const setOralCareReminderTimes = useAppPreferencesStore(
    (s) => s.setOralCareReminderTimes
  );

  const handleOralCareRemindersToggle = useCallback(
    async (value: boolean) => {
      if (!value) {
        setOralCareRemindersEnabled(false);
        return;
      }
      const status = await requestNotificationPermission();
      bannerRef.current?.refresh();
      if (status === 'granted') setOralCareRemindersEnabled(true);
    },
    [setOralCareRemindersEnabled]
  );

  const bowelReminderEnabled = useAppPreferencesStore(
    (s) => s.bowelReminderEnabled
  );
  const setBowelReminderEnabled = useAppPreferencesStore(
    (s) => s.setBowelReminderEnabled
  );
  const bowelReminderDays = useAppPreferencesStore((s) => s.bowelReminderDays);
  const setBowelReminderDays = useAppPreferencesStore(
    (s) => s.setBowelReminderDays
  );
  const handleBowelReminderToggle = useCallback(
    async (value: boolean) => {
      if (!value) {
        setBowelReminderEnabled(false);
        return;
      }
      const status = await requestNotificationPermission();
      bannerRef.current?.refresh();
      if (status === 'granted') setBowelReminderEnabled(true);
    },
    [setBowelReminderEnabled]
  );

  const routineRemindersEnabled = useAppPreferencesStore(
    (s) => s.routineRemindersEnabled
  );
  const setRoutineRemindersEnabled = useAppPreferencesStore(
    (s) => s.setRoutineRemindersEnabled
  );
  const handleRoutineRemindersToggle = useCallback(
    async (value: boolean) => {
      if (!value) {
        setRoutineRemindersEnabled(false);
        return;
      }
      const status = await requestNotificationPermission();
      bannerRef.current?.refresh();
      if (status === 'granted') setRoutineRemindersEnabled(true);
    },
    [setRoutineRemindersEnabled]
  );

  const challengeWeekNotificationsEnabled = useAppPreferencesStore(
    (s) => s.challengeWeekNotificationsEnabled
  );
  const setChallengeWeekNotificationsEnabled = useAppPreferencesStore(
    (s) => s.setChallengeWeekNotificationsEnabled
  );

  const handleChallengeWeekToggle = useCallback(
    async (value: boolean) => {
      if (!value) {
        setChallengeWeekNotificationsEnabled(false);
        return;
      }
      const status = await requestNotificationPermission();
      bannerRef.current?.refresh();
      if (status === 'granted') setChallengeWeekNotificationsEnabled(true);
    },
    [setChallengeWeekNotificationsEnabled]
  );

  const oralCareReminderRows = useReminderTimeRows({
    times: oralCareReminderTimes,
    onChangeTimes: setOralCareReminderTimes,
    maxTimes: MAX_ORAL_CARE_REMINDERS,
    timeFormat: preferences?.time_format,
    labels: {
      reminder: (number) =>
        t('notificationSettings.oralCareReminderTime', {
          defaultValue: 'Reminder {{number}}',
          number,
        }),
      reminderA11y: (number, time) =>
        t('notificationSettings.oralCareReminderTimeAccessibility', {
          defaultValue: 'Brushing reminder {{number}}, {{time}}',
          number,
          time,
        }),
      remove: (number) =>
        t('notificationSettings.oralCareRemoveReminder', {
          defaultValue: 'Remove brushing reminder {{number}}',
          number,
        }),
      add: t('notificationSettings.oralCareAddReminder', {
        defaultValue: 'Add reminder',
      }),
    },
  });

  const checkinReminderRows = useReminderTimeRows({
    times: checkinReminderTimes,
    onChangeTimes: setCheckinReminderTimes,
    maxTimes: MAX_CHECKIN_REMINDERS,
    timeFormat: preferences?.time_format,
    labels: {
      reminder: (number) =>
        t('notificationSettings.moodCheckinReminderTime', {
          defaultValue: 'Reminder {{number}}',
          number,
        }),
      reminderA11y: (number, time) =>
        t('notificationSettings.moodCheckinReminderTimeAccessibility', {
          defaultValue: 'Reminder {{number}}, {{time}}',
          number,
          time,
        }),
      remove: (number) =>
        t('notificationSettings.moodCheckinRemoveReminder', {
          defaultValue: 'Remove reminder {{number}}',
          number,
        }),
      add: t('notificationSettings.moodCheckinAddReminder', {
        defaultValue: 'Add reminder',
      }),
    },
  });

  const intervalSegments = useMemo(
    () =>
      WATER_REMINDER_INTERVAL_OPTIONS.map((hours) => ({
        key: String(hours) as IntervalKey,
        label: t('notificationSettings.waterReminderIntervalOption', {
          defaultValue: '{{hours}}h',
          hours,
        }),
      })),
    [t]
  );

  const handleIntervalSelect = useCallback(
    (key: IntervalKey) => {
      setWaterReminderIntervalHours(Number(key) as WaterReminderIntervalHours);
    },
    [setWaterReminderIntervalHours]
  );

  const showInvalidWindowToast = useCallback(() => {
    Toast.show({
      type: 'error',
      text1: t('notificationSettings.waterReminderInvalidWindow', {
        defaultValue: 'End time must be after start time.',
      }),
    });
  }, [t]);

  const handleStartTimeSelect = useCallback(
    (time: string) => {
      if (!isValidReminderWindow(time, waterReminderWindowEnd)) {
        showInvalidWindowToast();
        return;
      }
      setWaterReminderWindow(time, waterReminderWindowEnd);
    },
    [waterReminderWindowEnd, setWaterReminderWindow, showInvalidWindowToast]
  );

  const handleEndTimeSelect = useCallback(
    (time: string) => {
      if (!isValidReminderWindow(waterReminderWindowStart, time)) {
        showInvalidWindowToast();
        return;
      }
      setWaterReminderWindow(waterReminderWindowStart, time);
    },
    [waterReminderWindowStart, setWaterReminderWindow, showInvalidWindowToast]
  );

  const startTimeLabel =
    formatTimeLabel(waterReminderWindowStart, preferences?.time_format) ??
    waterReminderWindowStart;
  const endTimeLabel =
    formatTimeLabel(waterReminderWindowEnd, preferences?.time_format) ??
    waterReminderWindowEnd;

  const snoozeSegments = useMemo(
    () =>
      MEDICATION_REMINDER_SNOOZE_OPTIONS.map((minutes) => ({
        key: String(minutes) as SnoozeMinutesKey,
        label: t('notificationSettings.snoozeMinutesOption', {
          defaultValue: '{{minutes}}m',
          minutes,
        }),
      })),
    [t]
  );

  const header = useScreenHeader({
    title: t('notificationSettings.title', { defaultValue: 'Notifications' }),
    left: { kind: 'back' },
  });

  // While Fasting, Medications or Oral care is off in Settings → Features its
  // alert or reminder settings are left out (and kept as they are). One "Some
  // features are turned off" line says so, at the first place something was
  // left out: after the Alerts group for its Fasting Goals row, else in place
  // of the Medications group, else of the Oral care group.
  const { isEnabled: isFeatureOn } = useMobileFeatures();
  const fastingOn = isFeatureOn('fasting');
  const medicationsOn = isFeatureOn('medications');
  const oralCareOn = isFeatureOn('oralCare');
  const routinesOn = isFeatureOn('routines');
  const bowelOn = isFeatureOn('bowelTracking');
  const { isConnected } = useServerConnection();
  const featuresOffNoticeAt = !fastingOn
    ? 'fasting'
    : !medicationsOn
      ? 'medications'
      : !oralCareOn
        ? 'oralCare'
        : !bowelOn
          ? 'bowel'
          : !routinesOn
            ? 'routines'
            : null;
  const featuresOffNotice = (
    <FeaturesOffNotice
      className="mb-4"
      onManage={
        isConnected ? () => navigation.navigate('FeatureSettings') : undefined
      }
    />
  );

  return (
    <View className="flex-1 bg-background">
      {header}
      <SettingsTargetScrollView
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 80 + activeWorkoutBarPadding,
        }}
        contentInsetAdjustmentBehavior={
          usesNativeHeader ? 'automatic' : 'never'
        }
      >
        <SettingsTarget id="allowNotifications" spaced>
          <SettingsRow
            title={t('notificationSettings.allow', {
              defaultValue: 'Allow Notifications',
            })}
            subtitle={t('notificationSettings.allowSubtitle', {
              defaultValue: 'Master switch for all alerts from SparkyFitness.',
            })}
            subtitleNumberOfLines={0}
            rightAccessory={
              <Switch
                accessibilityLabel={t('notificationSettings.allow', {
                  defaultValue: 'Allow Notifications',
                })}
                value={notificationsEnabled}
                onValueChange={handleNotificationsToggle}
              />
            }
          />
        </SettingsTarget>

        <NotificationPermissionBanner ref={bannerRef} />

        {notificationsEnabled && (
          <SettingsRowGroup
            title={t('notificationSettings.alerts', { defaultValue: 'Alerts' })}
          >
            <SettingsTarget id="restTimerAlert">
              <SettingsRow
                title={t('notificationSettings.restTimer', {
                  defaultValue: 'Rest Timer',
                })}
                subtitle={t('notificationSettings.restTimerSubtitle', {
                  defaultValue:
                    'Alert when a rest period ends, even in the background.',
                })}
                subtitleNumberOfLines={0}
                rightAccessory={
                  <Switch
                    accessibilityLabel={t('notificationSettings.restTimer', {
                      defaultValue: 'Rest Timer',
                    })}
                    value={restTimerNotificationsEnabled}
                    onValueChange={(value) =>
                      void setRestTimerNotificationsEnabled(value)
                    }
                  />
                }
              />
            </SettingsTarget>
            {fastingOn && (
              <SettingsTarget id="fastingGoals">
                <SettingsRow
                  title={t('notificationSettings.fastingGoals', {
                    defaultValue: 'Fasting Goals',
                  })}
                  subtitle={t('notificationSettings.fastingGoalsSubtitle', {
                    defaultValue: 'Alert when you reach your fasting goal.',
                  })}
                  subtitleNumberOfLines={0}
                  rightAccessory={
                    <Switch
                      accessibilityLabel={t(
                        'notificationSettings.fastingGoals',
                        {
                          defaultValue: 'Fasting Goals',
                        }
                      )}
                      value={fastingGoalNotificationsEnabled}
                      onValueChange={setFastingGoalNotificationsEnabled}
                    />
                  }
                />
              </SettingsTarget>
            )}
            {fastingOn && (
              <SettingsTarget id="fastingTimer">
                <SettingsRow
                  title={t('notificationSettings.fastingLiveTimer', {
                    defaultValue: 'Fasting Timer',
                  })}
                  subtitle={t('notificationSettings.fastingLiveTimerSubtitle', {
                    defaultValue: 'Show a live timer while you are fasting.',
                  })}
                  subtitleNumberOfLines={0}
                  rightAccessory={
                    <Switch
                      accessibilityLabel={t(
                        'notificationSettings.fastingLiveTimer',
                        { defaultValue: 'Fasting Timer' }
                      )}
                      value={fastingLiveTimerEnabled}
                      onValueChange={setFastingLiveTimerEnabled}
                    />
                  }
                />
              </SettingsTarget>
            )}
          </SettingsRowGroup>
        )}

        {notificationsEnabled &&
          featuresOffNoticeAt === 'fasting' &&
          featuresOffNotice}

        {notificationsEnabled &&
          featuresOffNoticeAt === 'medications' &&
          featuresOffNotice}

        {notificationsEnabled && medicationsOn && (
          <SettingsRowGroup
            title={t('notificationSettings.medications', {
              defaultValue: 'Medications',
            })}
          >
            <SettingsTarget id="medicationReminders">
              <SettingsRow
                title={t('notificationSettings.medicationReminders', {
                  defaultValue: 'Medication Reminders',
                })}
                subtitle={t(
                  'notificationSettings.medicationRemindersSubtitle',
                  {
                    defaultValue: 'Reminders for scheduled medications.',
                  }
                )}
                subtitleNumberOfLines={0}
                rightAccessory={
                  <Switch
                    accessibilityLabel={t(
                      'notificationSettings.medicationReminders',
                      { defaultValue: 'Medication Reminders' }
                    )}
                    value={medicationRemindersEnabled}
                    onValueChange={handleMedicationRemindersToggle}
                  />
                }
              />
            </SettingsTarget>
            {medicationRemindersEnabled && (
              <SettingsTarget id="repeatReminders">
                <SettingsRow
                  title={t('notificationSettings.repeatReminders', {
                    defaultValue: 'Repeat Reminders',
                  })}
                  subtitle={t('notificationSettings.repeatRemindersSubtitle', {
                    defaultValue:
                      'Repeat each reminder every 10 minutes, up to 3 times, until the dose is logged.',
                  })}
                  subtitleNumberOfLines={0}
                  rightAccessory={
                    <Switch
                      accessibilityLabel={t(
                        'notificationSettings.repeatReminders',
                        { defaultValue: 'Repeat Reminders' }
                      )}
                      value={medicationReminderRepeats}
                      onValueChange={setMedicationReminderRepeats}
                    />
                  }
                />
              </SettingsTarget>
            )}
            {medicationRemindersEnabled && (
              <SettingsTarget id="hideMedicationNames">
                <SettingsRow
                  title={t('notificationSettings.hideMedicationNames', {
                    defaultValue: 'Hide Medication Names',
                  })}
                  subtitle={t(
                    'notificationSettings.hideMedicationNamesSubtitle',
                    {
                      defaultValue:
                        'Show a generic reminder instead of the medication name and dose.',
                    }
                  )}
                  subtitleNumberOfLines={0}
                  rightAccessory={
                    <Switch
                      accessibilityLabel={t(
                        'notificationSettings.hideMedicationNames',
                        { defaultValue: 'Hide Medication Names' }
                      )}
                      value={medicationReminderHideNames}
                      onValueChange={setMedicationReminderHideNames}
                    />
                  }
                />
              </SettingsTarget>
            )}
            {medicationRemindersEnabled && (
              <SettingsTarget id="consolidateReminders">
                <SettingsRow
                  title={t('notificationSettings.consolidateReminders', {
                    defaultValue: 'Consolidate Reminders',
                  })}
                  subtitle={t(
                    'notificationSettings.consolidateRemindersSubtitle',
                    {
                      defaultValue:
                        'Group medications scheduled for the same time into a single notification.',
                    }
                  )}
                  subtitleNumberOfLines={0}
                  rightAccessory={
                    <Switch
                      accessibilityLabel={t(
                        'notificationSettings.consolidateReminders',
                        { defaultValue: 'Consolidate Reminders' }
                      )}
                      value={medicationReminderConsolidate}
                      onValueChange={setMedicationReminderConsolidate}
                    />
                  }
                />
              </SettingsTarget>
            )}
            {medicationRemindersEnabled && (
              <SettingsTarget id="snoozeInterval">
                <SettingsRow
                  title={t('notificationSettings.medicationSnoozeInterval', {
                    defaultValue: 'Remind In',
                  })}
                  subtitle={
                    <View className="mt-2">
                      <SegmentedControl
                        segments={snoozeSegments}
                        activeKey={
                          String(
                            medicationReminderSnoozeMinutes
                          ) as SnoozeMinutesKey
                        }
                        onSelect={(key) =>
                          setMedicationReminderSnoozeMinutes(
                            Number(key) as MedicationReminderSnoozeMinutes
                          )
                        }
                      />
                    </View>
                  }
                />
              </SettingsTarget>
            )}
          </SettingsRowGroup>
        )}

        {notificationsEnabled && (
          <SettingsRowGroup
            title={t('notificationSettings.hydration', {
              defaultValue: 'Hydration',
            })}
          >
            <SettingsTarget
              id="waterReminders"
              standsInFor={
                waterReminderEnabled
                  ? []
                  : [
                      'waterReminderInterval',
                      'waterReminderStart',
                      'waterReminderEnd',
                    ]
              }
            >
              <SettingsRow
                title={t('notificationSettings.waterReminders', {
                  defaultValue: 'Water Reminders',
                })}
                subtitle={t('notificationSettings.waterRemindersSubtitle', {
                  defaultValue:
                    "Remind you to drink when you haven't logged water in a while.",
                })}
                subtitleNumberOfLines={0}
                rightAccessory={
                  <Switch
                    accessibilityLabel={t(
                      'notificationSettings.waterReminders',
                      {
                        defaultValue: 'Water Reminders',
                      }
                    )}
                    value={waterReminderEnabled}
                    onValueChange={handleWaterRemindersToggle}
                  />
                }
              />
            </SettingsTarget>
            {waterReminderEnabled && (
              <SettingsTarget id="waterReminderInterval">
                <SettingsRow
                  title={t('notificationSettings.waterReminderInterval', {
                    defaultValue: 'Remind After',
                  })}
                  subtitle={
                    <View className="mt-2">
                      <SegmentedControl
                        segments={intervalSegments}
                        activeKey={
                          String(waterReminderIntervalHours) as IntervalKey
                        }
                        onSelect={handleIntervalSelect}
                      />
                    </View>
                  }
                />
              </SettingsTarget>
            )}
            {waterReminderEnabled && (
              <SettingsTarget id="waterReminderStart">
                <SettingsRow
                  title={t('notificationSettings.waterReminderStart', {
                    defaultValue: 'Start Time',
                  })}
                  onPress={() => startTimeSheetRef.current?.present()}
                  accessibilityLabel={t(
                    'notificationSettings.waterReminderStartAccessibility',
                    {
                      defaultValue: 'Start time, {{time}}',
                      time: startTimeLabel,
                    }
                  )}
                  rightAccessory={
                    <Text className="text-sm text-text-secondary">
                      {startTimeLabel}
                    </Text>
                  }
                />
              </SettingsTarget>
            )}
            {waterReminderEnabled && (
              <SettingsTarget id="waterReminderEnd">
                <SettingsRow
                  title={t('notificationSettings.waterReminderEnd', {
                    defaultValue: 'End Time',
                  })}
                  onPress={() => endTimeSheetRef.current?.present()}
                  accessibilityLabel={t(
                    'notificationSettings.waterReminderEndAccessibility',
                    { defaultValue: 'End time, {{time}}', time: endTimeLabel }
                  )}
                  rightAccessory={
                    <Text className="text-sm text-text-secondary">
                      {endTimeLabel}
                    </Text>
                  }
                />
              </SettingsTarget>
            )}
          </SettingsRowGroup>
        )}

        {notificationsEnabled && (
          <SettingsRowGroup
            title={t('notificationSettings.moodCheckins', {
              defaultValue: 'Mood check-ins',
            })}
          >
            <SettingsTarget id="moodReminders">
              <SettingsRow
                title={t('notificationSettings.moodCheckinReminders', {
                  defaultValue: 'Check-in reminders',
                })}
                subtitle={t(
                  'notificationSettings.moodCheckinRemindersSubtitle',
                  {
                    defaultValue: 'A daily nudge to log how you feel',
                  }
                )}
                subtitleNumberOfLines={0}
                rightAccessory={
                  <Switch
                    accessibilityLabel={t(
                      'notificationSettings.moodCheckinReminders',
                      { defaultValue: 'Check-in reminders' }
                    )}
                    value={checkinRemindersEnabled}
                    onValueChange={handleCheckinRemindersToggle}
                  />
                }
              />
            </SettingsTarget>
            {checkinRemindersEnabled && checkinReminderRows.rows}
          </SettingsRowGroup>
        )}

        {notificationsEnabled &&
          featuresOffNoticeAt === 'oralCare' &&
          featuresOffNotice}

        {notificationsEnabled && oralCareOn && (
          <SettingsRowGroup
            title={t('notificationSettings.oralCare', {
              defaultValue: 'Oral care',
            })}
          >
            <SettingsTarget id="brushingReminders">
              <SettingsRow
                title={t('notificationSettings.oralCareReminders', {
                  defaultValue: 'Brushing reminders',
                })}
                subtitle={t('notificationSettings.oralCareRemindersSubtitle', {
                  defaultValue: 'A daily nudge to brush your teeth',
                })}
                subtitleNumberOfLines={0}
                rightAccessory={
                  <Switch
                    accessibilityLabel={t(
                      'notificationSettings.oralCareReminders',
                      { defaultValue: 'Brushing reminders' }
                    )}
                    value={oralCareRemindersEnabled}
                    onValueChange={handleOralCareRemindersToggle}
                  />
                }
              />
            </SettingsTarget>
            {oralCareRemindersEnabled && oralCareReminderRows.rows}
          </SettingsRowGroup>
        )}

        {notificationsEnabled &&
          featuresOffNoticeAt === 'bowel' &&
          featuresOffNotice}

        {notificationsEnabled && bowelOn && (
          <SettingsRowGroup
            title={t('notificationSettings.bowel', {
              defaultValue: 'Bowel movements',
            })}
          >
            <SettingsTarget id="bowelReminder">
              <SettingsRow
                title={t('notificationSettings.bowelReminder', {
                  defaultValue: 'Check-in reminder',
                })}
                subtitle={t('notificationSettings.bowelReminderSubtitle', {
                  defaultValue:
                    'A discreet nudge after days with nothing logged',
                })}
                subtitleNumberOfLines={0}
                rightAccessory={
                  <Switch
                    accessibilityLabel={t(
                      'notificationSettings.bowelReminder',
                      { defaultValue: 'Check-in reminder' }
                    )}
                    value={bowelReminderEnabled}
                    onValueChange={handleBowelReminderToggle}
                  />
                }
              />
            </SettingsTarget>
            {bowelReminderEnabled && (
              <NotSearchable reason="Part of the check-in reminder setting">
                <BottomSheetPicker
                  value={bowelReminderDays}
                  title={t('notificationSettings.bowelReminderDays', {
                    defaultValue: 'Remind after',
                  })}
                  options={[1, 2, 3, 4, 5].map((days) => ({
                    value: days,
                    label: t('notificationSettings.bowelReminderDaysValue', {
                      defaultValue: '{{count}} days',
                      count: days,
                    }),
                  }))}
                  onSelect={setBowelReminderDays}
                />
              </NotSearchable>
            )}
          </SettingsRowGroup>
        )}

        {notificationsEnabled &&
          featuresOffNoticeAt === 'routines' &&
          featuresOffNotice}

        {notificationsEnabled && routinesOn && (
          <SettingsRowGroup
            title={t('notificationSettings.routines', {
              defaultValue: 'Routines',
            })}
          >
            <SettingsTarget id="routineReminders">
              <SettingsRow
                title={t('notificationSettings.routineReminders', {
                  defaultValue: 'Routine reminders',
                })}
                subtitle={t('notificationSettings.routineRemindersSubtitle', {
                  defaultValue: "A reminder at each routine's scheduled times",
                })}
                subtitleNumberOfLines={0}
                rightAccessory={
                  <Switch
                    accessibilityLabel={t(
                      'notificationSettings.routineReminders',
                      { defaultValue: 'Routine reminders' }
                    )}
                    value={routineRemindersEnabled}
                    onValueChange={handleRoutineRemindersToggle}
                  />
                }
              />
            </SettingsTarget>
          </SettingsRowGroup>
        )}

        {notificationsEnabled && isFeatureOn('immunizations') && (
          <SettingsRowGroup
            title={t('notificationSettings.immunizations', {
              defaultValue: 'Vaccines',
            })}
          >
            <SettingsTarget id="vaccineReminders">
              <SettingsRow
                title={t('notificationSettings.immunizationReminders', {
                  defaultValue: 'Vaccine reminders',
                })}
                subtitle={t(
                  'notificationSettings.immunizationRemindersSubtitle',
                  {
                    defaultValue:
                      'A reminder a week before a vaccine is due, and on the day',
                  }
                )}
                subtitleNumberOfLines={0}
                rightAccessory={
                  <Switch
                    accessibilityLabel={t(
                      'notificationSettings.immunizationReminders',
                      { defaultValue: 'Vaccine reminders' }
                    )}
                    value={immunizationRemindersEnabled}
                    onValueChange={handleImmunizationRemindersToggle}
                  />
                }
              />
            </SettingsTarget>
          </SettingsRowGroup>
        )}

        {notificationsEnabled && (
          <SettingsRowGroup
            title={t('notificationSettings.challenges', {
              defaultValue: 'Challenges',
            })}
          >
            <SettingsTarget id="challengeWeek">
              <SettingsRow
                title={t('notificationSettings.challengeWeek', {
                  defaultValue: 'Week leader',
                })}
                subtitle={t('notificationSettings.challengeWeekSubtitle', {
                  defaultValue:
                    'The last evening of each challenge week: who leads each weekly challenge you are in',
                })}
                subtitleNumberOfLines={0}
                rightAccessory={
                  <Switch
                    accessibilityLabel={t(
                      'notificationSettings.challengeWeek',
                      {
                        defaultValue: 'Week leader',
                      }
                    )}
                    value={challengeWeekNotificationsEnabled}
                    onValueChange={handleChallengeWeekToggle}
                  />
                }
              />
            </SettingsTarget>
          </SettingsRowGroup>
        )}

        {notificationsEnabled && <BedtimeReminderSettings />}
      </SettingsTargetScrollView>

      {checkinReminderRows.sheet}
      {oralCareReminderRows.sheet}
      <TimeSheet
        ref={startTimeSheetRef}
        value={waterReminderWindowStart}
        onSelectTime={handleStartTimeSelect}
        commitOn="done"
      />
      <TimeSheet
        ref={endTimeSheetRef}
        value={waterReminderWindowEnd}
        onSelectTime={handleEndTimeSelect}
        commitOn="done"
      />
    </View>
  );
};

export default NotificationSettingsScreen;
