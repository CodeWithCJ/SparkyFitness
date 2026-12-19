import React, { useCallback, useState } from 'react';
import { useCoachesAvailable } from '../hooks/useCoaches';
import { useTranslation } from 'react-i18next';
import {
  View,
  Text,
  ScrollView,
  ActivityIndicator,
  Platform,
} from 'react-native';
import Toast from 'react-native-toast-message';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  useFocusEffect,
  type CompositeScreenProps,
} from '@react-navigation/native';
import { useCSSVariable } from 'uniwind';
import {
  useServerConnection,
  useServerConfigs,
  usePreferences,
  queryClient,
} from '../hooks';
import DevTools from '../components/DevTools';
import PrivacyPolicyModal from '../components/PrivacyPolicyModal';
import SettingsRow, { SettingsRowGroup } from '../components/SettingsRow';
import { SectionErrorBoundary } from '../components/ScreenErrorBoundary';
import {
  shareDiagnosticReport,
  sanitizeQueryKey,
} from '../services/diagnosticReportService';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import { useNativeIOSTabsActive } from '../services/nativeTabBarPreference';
import { useVerticalBar } from '../hooks/useVerticalBar';
import { loadLastSyncedTime } from '../services/storage';
import { formatRelativeTime } from '../utils/dateUtils';
import type { DiagnosticQueryState } from '../types/diagnosticReport';
import Constants from 'expo-constants';
import { useDiscreetMode } from '../hooks/useDiscreetMode';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import WatchConnectivity from '../../modules/watch-connectivity';
import {
  canUseGarminSimulator,
  isGarminWatchEnabled,
} from '../constants/garmin';
import { useNfcSupport } from '../hooks/useNfcSupport';

import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList, TabParamList } from '../types/navigation';

type SettingsScreenProps = CompositeScreenProps<
  BottomTabScreenProps<TabParamList, 'Settings'>,
  NativeStackScreenProps<RootStackParamList>
>;

const SettingsScreen: React.FC<SettingsScreenProps> = ({ navigation }) => {
  const { t, i18n: translationI18n } = useTranslation();
  const dateLocale = translationI18n.language.startsWith('pl')
    ? 'pl-PL'
    : 'en-US';
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding();
  const usesNativeTabs = useNativeIOSTabsActive();
  const verticalBar = useVerticalBar();

  // Only offered with a watch paired: the settings do nothing without one.
  const { supported: nfcSupported } = useNfcSupport();
  const hasPairedWatch =
    WatchConnectivity?.isSupported() === true &&
    WatchConnectivity.isPaired() === true;
  // Garmin watches pair in Garmin Connect, so its presence is the signal; the
  // screen itself lists the watches it can see. Development builds only until
  // the watch app is on the Connect IQ Store (`isGarminWatchEnabled`). A
  // development build also shows it without Garmin Connect, for the switch
  // that points it at the Connect IQ simulator (`canUseGarminSimulator`).
  const showsGarmin = isGarminWatchEnabled() || canUseGarminSimulator();

  const [showPrivacyModal, setShowPrivacyModal] = useState<boolean>(false);

  const { isConnected } = useServerConnection();
  const coachesOn = useCoachesAvailable();
  // Fasting's settings row leaves while fasting is off in Settings → Features.
  const fastingOn = useMobileFeatures().isEnabled('fasting');
  const { activeConfig } = useServerConfigs();
  const { preferences: userPreferences } = usePreferences({
    enabled: isConnected,
  });
  const { discreetMode } = useDiscreetMode();
  const [isSharing, setIsSharing] = useState<boolean>(false);
  const [lastSyncedTime, setLastSyncedTime] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      loadLastSyncedTime().then((time) => {
        if (!cancelled) setLastSyncedTime(time);
      });
      return () => {
        cancelled = true;
      };
    }, [])
  );

  const syncSubtitle = lastSyncedTime
    ? t('settings.lastSynced', {
        defaultValue: 'Last synced {{time}}',
        time: formatRelativeTime(
          new Date(lastSyncedTime),
          t,
          dateLocale,
          userPreferences?.time_format
        ),
      })
    : t('date.neverSynced', { defaultValue: 'Never synced' });

  const [
    success,
    danger,
    catSlate,
    catPink,
    catViolet,
    catOrange,
    catCalories,
    hydration,
    macroGreen,
    catTeal,
    catBlue,
  ] = useCSSVariable([
    '--color-icon-success',
    '--color-bg-danger',
    '--color-cat-slate',
    '--color-cat-pink',
    '--color-cat-violet',
    '--color-cat-orange',
    '--color-calories',
    '--color-hydration',
    '--color-cat-green',
    '--color-cat-teal',
    '--color-cat-blue',
  ]) as [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
  ];

  const serverSubtitle = activeConfig ? (
    <View className="flex-row items-center">
      <View
        className="w-2 h-2 rounded-full mr-2"
        style={{ backgroundColor: isConnected ? success : danger }}
      />
      <Text
        className="text-sm text-text-secondary flex-1"
        numberOfLines={1}
        ellipsizeMode="middle"
      >
        {activeConfig.url}
      </Text>
    </View>
  ) : (
    t('settings.addServer', { defaultValue: 'Tap to add a server' })
  );

  const handleShareDiagnosticReport = async (): Promise<void> => {
    setIsSharing(true);
    try {
      const queryStates: DiagnosticQueryState[] = queryClient
        .getQueryCache()
        .getAll()
        .map((query) => ({
          queryKey: JSON.stringify(sanitizeQueryKey(query.queryKey)),
          status: query.state.status,
          fetchStatus: query.state.fetchStatus,
          isStale: query.isStale(),
          errorMessage:
            query.state.error instanceof Error
              ? query.state.error.message
              : query.state.error
                ? String(query.state.error)
                : null,
        }));

      await shareDiagnosticReport({
        isServerConnected: isConnected,
        userPreferences: userPreferences ?? null,
        queryStates,
      });
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      Toast.show({
        type: 'error',
        text1: t('common.error', { defaultValue: 'Error' }),
        text2: t('settings.shareReportFailed', {
          defaultValue: 'Failed to share diagnostic report: {{error}}',
          error: errorMessage,
        }),
      });
    } finally {
      setIsSharing(false);
    }
  };

  return (
    <>
      <ScrollView
        className="flex-1 bg-background"
        style={[
          { flex: 1 },
          usesNativeTabs ? undefined : { paddingTop: insets.top },
        ]}
        contentContainerStyle={{
          ...(!usesNativeTabs ? { paddingTop: 0 } : null),
          // Room under the large title beside a vertical bar.
          ...(usesNativeTabs && verticalBar ? { paddingTop: 12 } : null),
          paddingBottom: 80 + activeWorkoutBarPadding,
        }}
        scrollEventThrottle={16}
        contentInsetAdjustmentBehavior={usesNativeTabs ? 'automatic' : 'never'}
        automaticallyAdjustsScrollIndicatorInsets={usesNativeTabs}
      >
        <View className={usesNativeTabs ? 'px-4 pb-4' : 'flex-1 p-4'}>
          {!usesNativeTabs && (
            <View className="mb-6">
              <Text className="text-2xl font-bold text-text-primary">
                {t('settings.title', { defaultValue: 'Settings' })}
              </Text>
            </View>
          )}

          <SettingsRow
            icon="server"
            title={t('settings.rows.server', { defaultValue: 'Server' })}
            subtitle={serverSubtitle}
            onPress={() => navigation.navigate('ServerSettings')}
            iconColor={catSlate}
            accessibilityLabel={
              activeConfig
                ? isConnected
                  ? t('settings.serverConnected', {
                      defaultValue: 'Server settings. Connected.',
                    })
                  : t('settings.serverConnectionFailed', {
                      defaultValue: 'Server settings. Connection failed.',
                    })
                : t('settings.serverNotConfigured', {
                    defaultValue: 'Server settings. No server configured.',
                  })
            }
          />

          {activeConfig && (
            <SettingsRow
              icon="cloud-offline"
              title={t('settings.rows.offline', { defaultValue: 'Offline' })}
              onPress={() => navigation.navigate('OfflineSettings')}
              iconColor={catSlate}
            />
          )}

          <SectionErrorBoundary
            sectionName={t('settings.title', { defaultValue: 'Settings' })}
          >
            <SettingsRow
              icon="health-data-sync"
              title={t('settings.rows.healthSync', {
                defaultValue: 'Health Data Sync',
              })}
              subtitle={syncSubtitle}
              onPress={() => navigation.navigate('Sync')}
              iconColor={catPink}
            />

            <SettingsRowGroup>
              <SettingsRow
                icon="app-settings"
                title={t('settings.rows.app', { defaultValue: 'App Settings' })}
                onPress={() => navigation.navigate('AppSettings')}
                iconColor={catViolet}
              />
              {isConnected && (
                <SettingsRow
                  icon="people"
                  title={t('familyDiary.title', {
                    defaultValue: 'Family Diaries',
                  })}
                  onPress={() => navigation.navigate('FamilyMembers')}
                  iconColor={catTeal}
                />
              )}
              {isConnected && (
                <SettingsRow
                  icon="calorie-settings"
                  title={t('settings.rows.goals', { defaultValue: 'Goals' })}
                  onPress={() => navigation.navigate('Goals')}
                  iconColor={catCalories}
                />
              )}
              {isConnected && (
                <SettingsRow
                  icon="calorie-settings"
                  title={t('settings.rows.calories', {
                    defaultValue: 'Calories & BMR',
                  })}
                  onPress={() => navigation.navigate('CalorieSettings')}
                  iconColor={catCalories}
                />
              )}
              {isConnected && coachesOn && (
                <SettingsRow
                  icon="sparkles"
                  title={t('coaches.settings.title', {
                    defaultValue: 'Coaches',
                  })}
                  onPress={() => navigation.navigate('CoachSettings')}
                  iconColor={catBlue}
                />
              )}
              {isConnected && (
                <SettingsRow
                  icon="microphone"
                  title={t('voiceSettings.open', {
                    defaultValue: 'Voice settings',
                  })}
                  onPress={() => navigation.navigate('ChatSettings')}
                  iconColor={catBlue}
                />
              )}
              {isConnected && (
                <SettingsRow
                  icon="food-search-settings"
                  title={t('settings.rows.food', { defaultValue: 'Food' })}
                  onPress={() => navigation.navigate('FoodSettings')}
                  iconColor={catOrange}
                />
              )}
              {isConnected && (
                <SettingsRow
                  icon="sparkles"
                  title={t('settings.rows.ai', { defaultValue: 'AI' })}
                  onPress={() => navigation.navigate('AiSettings')}
                  iconColor={catTeal}
                />
              )}
              {isConnected && (
                <SettingsRow
                  icon="feature-settings"
                  title={t('settings.rows.features', {
                    defaultValue: 'Features',
                  })}
                  onPress={() => navigation.navigate('FeatureSettings')}
                  iconColor={catViolet}
                />
              )}
              {isConnected && (
                <SettingsRow
                  icon="dashboard-settings"
                  title={t('settings.rows.dashboard', {
                    defaultValue: 'Dashboard',
                  })}
                  onPress={() => navigation.navigate('DashboardSettings')}
                  iconColor={macroGreen}
                />
              )}
              {isConnected && (
                <SettingsRow
                  icon="diary-settings"
                  title={t('settings.rows.diary', { defaultValue: 'Diary' })}
                  onPress={() => navigation.navigate('DiarySettings')}
                  iconColor={catTeal}
                />
              )}
              {isConnected && (
                <SettingsRow
                  icon="measurements-settings"
                  title={t('settings.rows.customMeasurements', {
                    defaultValue: 'Custom Measurements',
                  })}
                  onPress={() => navigation.navigate('CustomCategories')}
                  iconColor={catBlue}
                />
              )}
              {isConnected && (
                <SettingsRow
                  icon="chart-bar"
                  title={t('settings.rows.reports', {
                    defaultValue: 'Reports',
                  })}
                  onPress={() => navigation.navigate('ReportsSettings')}
                  iconColor={catBlue}
                />
              )}
              {isConnected && (
                <SettingsRow
                  icon="wellness"
                  title={
                    discreetMode
                      ? t('settings.rows.wellness', {
                          defaultValue: 'Wellness',
                        })
                      : t('settings.rows.cyclePregnancy', {
                          defaultValue: 'Cycle & Pregnancy',
                        })
                  }
                  onPress={() => navigation.navigate('CycleSettings')}
                  iconColor={catPink}
                />
              )}
              {isConnected && fastingOn && (
                <SettingsRow
                  icon="timer"
                  title={t('settings.rows.fasting', {
                    defaultValue: 'Fasting',
                  })}
                  onPress={() => navigation.navigate('FastingSettings')}
                  iconColor={catOrange}
                />
              )}
              <SettingsRow
                icon="add-circle"
                title={t('settings.rows.addMenu', {
                  defaultValue: 'Quick Actions',
                })}
                onPress={() => navigation.navigate('AddMenuSettings')}
                iconColor={catBlue}
              />
              <SettingsRow
                icon="workout-settings"
                title={t('settings.rows.workout', { defaultValue: 'Workout' })}
                onPress={() => navigation.navigate('WorkoutSettings')}
                iconColor={catBlue}
              />
              {nfcSupported && (
                <SettingsRow
                  icon="nfc"
                  title={t('settings.rows.nfcTags', {
                    defaultValue: 'NFC tags',
                  })}
                  onPress={() => navigation.navigate('ActionTags')}
                  iconColor={catBlue}
                />
              )}
              {hasPairedWatch && (
                <SettingsRow
                  icon="watch-settings"
                  title={
                    Platform.OS === 'android'
                      ? t('settings.rows.wearOs', {
                          defaultValue: 'Wear OS',
                        })
                      : t('settings.rows.watch', {
                          defaultValue: 'Apple Watch',
                        })
                  }
                  onPress={() => navigation.navigate('WatchSettings')}
                  iconColor={catSlate}
                />
              )}
              {showsGarmin && (
                <SettingsRow
                  icon="watch-settings"
                  title={t('settings.rows.garmin', { defaultValue: 'Garmin' })}
                  onPress={() => navigation.navigate('GarminSettings')}
                  iconColor={catSlate}
                />
              )}
            </SettingsRowGroup>

            <SettingsRowGroup>
              <SettingsRow
                icon="whats-new"
                title={t('settings.rows.whatsNew', {
                  defaultValue: "What's New",
                })}
                onPress={() => navigation.navigate('WhatsNew')}
                iconColor={catPink}
              />
              <SettingsRow
                icon="document-text"
                title={t('settings.rows.logs', { defaultValue: 'View Logs' })}
                onPress={() => navigation.navigate('Logs')}
                iconColor={catSlate}
              />
              <SettingsRow
                icon="info-circle"
                title={t('settings.rows.about', { defaultValue: 'About' })}
                onPress={() => navigation.navigate('About')}
                iconColor={hydration}
              />
            </SettingsRowGroup>

            <SettingsRow
              icon="share"
              title={t('settings.rows.shareReport', {
                defaultValue: 'Share Diagnostic Report',
              })}
              onPress={handleShareDiagnosticReport}
              disabled={isSharing}
              iconColor={catSlate}
              rightAccessory={
                isSharing ? <ActivityIndicator size="small" /> : undefined
              }
            />
            <Text className="text-text-secondary text-sm px-2 mb-4 mt-2">
              {t('settings.shareReportDescription', {
                defaultValue:
                  'Exports a local diagnostic report (app version, sync status, logs). No personal health or food data is included. Nothing is sent automatically.',
              })}
            </Text>

            {__DEV__ &&
              (Constants.expoConfig?.extra?.APP_VARIANT === 'development' ||
                Constants.expoConfig?.extra?.APP_VARIANT === 'dev') && (
                <DevTools />
              )}
          </SectionErrorBoundary>
        </View>
      </ScrollView>

      <PrivacyPolicyModal
        visible={showPrivacyModal}
        onClose={() => setShowPrivacyModal(false)}
      />
    </>
  );
};

export default SettingsScreen;
