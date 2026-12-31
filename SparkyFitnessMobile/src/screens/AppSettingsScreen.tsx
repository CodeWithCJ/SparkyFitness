import {
  SettingsTarget,
  SettingsTargetScrollView,
  NotSearchable,
} from '../components/SettingsTarget';
import React, { useCallback } from 'react';
import { Linking, Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import Toast from 'react-native-toast-message';

import { addLog } from '../services/LogService';

import BottomSheetPicker from '../components/BottomSheetPicker';
import GlucoseUnitSetting from '../components/GlucoseUnitSetting';
import NutriScoreSetting from '../components/NutriScoreSetting';
import WeightTrendSmoothingSetting from '../components/WeightTrendSmoothingSetting';
import SettingsRow, { SettingsRowGroup } from '../components/SettingsRow';
import SettingsSectionTitle from '../components/SettingsSectionTitle';
import { useServerConnection } from '../hooks/useServerConnection';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import Switch from '../components/ui/Switch';
import {
  useThemePreference,
  setThemePreference,
  type ThemePreference,
} from '../services/themeService';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { canUseLiquidGlass } from '../utils/liquidGlass';
import type { RootStackScreenProps } from '../types/navigation';
import {
  useCanLockScreenOrientation,
  type ScreenOrientationPreference,
} from '../utils/screenOrientation';
import {
  getNativeIOSLanguage,
  setAppLanguagePreference,
  SHIPPED_LOCALES,
  type LanguagePreference,
} from '../localization';

type AppSettingsScreenProps = RootStackScreenProps<'AppSettings'>;

const AppSettingsScreen: React.FC<AppSettingsScreenProps> = ({
  navigation,
}) => {
  const { t } = useTranslation();
  const { isConnected } = useServerConnection();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const appTheme = useThemePreference();
  const hapticsEnabled = useAppPreferencesStore((s) => s.hapticsEnabled);
  const setHapticsEnabled = useAppPreferencesStore((s) => s.setHapticsEnabled);
  const soundsEnabled = useAppPreferencesStore((s) => s.soundsEnabled);
  const setSoundsEnabled = useAppPreferencesStore((s) => s.setSoundsEnabled);
  const screenOrientation = useAppPreferencesStore((s) => s.screenOrientation);
  const setScreenOrientation = useAppPreferencesStore(
    (s) => s.setScreenOrientation
  );
  const liquidGlassEnabled = useAppPreferencesStore(
    (s) => s.liquidGlassTabBarEnabled
  );
  const setLiquidGlassTabBarEnabled = useAppPreferencesStore(
    (s) => s.setLiquidGlassTabBarEnabled
  );
  const languagePreference = useAppPreferencesStore(
    (s) => s.languagePreference
  );
  const canLockOrientation = useCanLockScreenOrientation();
  const isIOS = Platform.OS === 'ios';
  const iosLanguage = isIOS ? getNativeIOSLanguage() : null;
  const supportsLiquidGlassTabBar = canUseLiquidGlass();
  const usesNativeHeader = useNativeIOSHeadersActive();

  const handleLanguageSelect = useCallback(
    async (value: LanguagePreference) => {
      try {
        await setAppLanguagePreference(value);
      } catch (error) {
        // setAppLanguagePreference is transactional: on failure it restores
        // the previous store/native/i18n state itself, so the screen only
        // needs to surface the error. Do not mutate the preferences store here.
        const message = error instanceof Error ? error.message : String(error);
        void addLog(
          `[AppSettings] Failed to change app language: ${message}`,
          'ERROR'
        );
        Toast.show({
          type: 'error',
          text1: t(
            'settings.language.changeFailed',
            "Couldn't change the language"
          ),
        });
      }
    },
    [t]
  );

  const themeOptions: { label: string; value: ThemePreference }[] = [
    {
      label: t('settings.theme.light', { defaultValue: 'Light' }),
      value: 'Light',
    },
    {
      label: t('settings.theme.dark', { defaultValue: 'Dark' }),
      value: 'Dark',
    },
    {
      label: t('settings.theme.amoled', { defaultValue: 'AMOLED' }),
      value: 'Amoled',
    },
    {
      label: t('settings.theme.system', { defaultValue: 'System' }),
      value: 'System',
    },
  ];

  const orientationTitle = t('settings.screenOrientation.title', {
    defaultValue: 'Screen orientation',
  });
  const orientationOptions: {
    label: string;
    value: ScreenOrientationPreference;
  }[] = [
    {
      label: t('settings.screenOrientation.auto', { defaultValue: 'Auto' }),
      value: 'auto',
    },
    {
      label: t('settings.screenOrientation.portrait', {
        defaultValue: 'Portrait',
      }),
      value: 'portrait',
    },
    {
      label: t('settings.screenOrientation.landscape', {
        defaultValue: 'Landscape',
      }),
      value: 'landscape',
    },
  ];

  const languagePickerOptions = [
    {
      label: t('settings.language.system', 'System'),
      value: 'system' as LanguagePreference,
    },
    ...Object.entries(SHIPPED_LOCALES).map(([value, metadata]) => ({
      // i18n-audit-ignore-next-line dynamic-i18n-key -- registry metadata is a bounded static translation-key map
      label: t(metadata.displayNameKey, metadata.defaultDisplayName),
      value: value as LanguagePreference,
    })),
  ];

  const openIOSLanguageSettings = useCallback(async () => {
    try {
      await Linking.openSettings();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      void addLog(
        `[AppSettings] iOS openSettings failed while opening language settings; language unchanged: ${message}`,
        'WARNING'
      );
      Toast.show({
        type: 'error',
        text1: t(
          'settings.language.openSettingsFailed',
          'Could not open iOS Settings'
        ),
      });
    }
  }, [t]);

  const [catGreen, catTeal, catBlue] = useCSSVariable([
    '--color-cat-green',
    '--color-cat-teal',
    '--color-cat-blue',
  ]) as [string, string, string];

  const header = useScreenHeader({
    title: t('settings.app', 'App Settings'),
    left: { kind: 'back' },
  });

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
        <SettingsSectionTitle
          title={t('settings.groups.appearance', {
            defaultValue: 'Appearance',
          })}
        />
        <SettingsTarget id="theme" spaced>
          <SettingsRow
            title={t('settings.theme.title', { defaultValue: 'Theme' })}
            rightAccessory={
              <BottomSheetPicker
                value={appTheme}
                options={themeOptions}
                onSelect={setThemePreference}
                title={t('settings.theme.title', { defaultValue: 'Theme' })}
                containerStyle={{ flex: 1, maxWidth: 200 }}
              />
            }
          />
        </SettingsTarget>

        {isIOS ? (
          <SettingsTarget id="language" spaced>
            <SettingsRow
              title={t('settings.language.title', 'Language')}
              subtitle={t('settings.language.iosSubtitle', {
                defaultValue: '{{language}} · {{managedBy}}',
                // i18n-audit-ignore-next-line dynamic-i18n-key -- registry metadata is a bounded static translation-key map
                language: t(
                  SHIPPED_LOCALES[iosLanguage ?? 'en'].displayNameKey,
                  SHIPPED_LOCALES[iosLanguage ?? 'en'].defaultDisplayName
                ),
                managedBy: t('settings.language.managedByIOS', {
                  defaultValue: 'Managed by iOS',
                }),
              })}
              subtitleNumberOfLines={0}
              onPress={openIOSLanguageSettings}
              accessibilityLabel={t('settings.language.title', 'Language')}
              accessibilityHint={t(
                'settings.language.iosSettingsHint',
                "Change this app's language in iOS Settings"
              )}
              testID="ios-language-row"
            />
          </SettingsTarget>
        ) : (
          <SettingsTarget id="language" spaced>
            <SettingsRow
              title={t('settings.language.title', 'Language')}
              subtitle={t(
                'languageSettings.subtitle',
                'Use your device language or choose a language for SparkyFitness.'
              )}
              subtitleNumberOfLines={0}
              rightAccessory={
                <BottomSheetPicker
                  value={languagePreference}
                  options={languagePickerOptions}
                  onSelect={handleLanguageSelect}
                  title={t('settings.language.title', 'Language')}
                  accessibilityHint={t(
                    'settings.language.pickerHint',
                    'Opens language selection menu'
                  )}
                  containerStyle={{ flex: 1, maxWidth: 200 }}
                />
              }
            />
          </SettingsTarget>
        )}

        {canLockOrientation && (
          <SettingsTarget id="orientation" spaced>
            <SettingsRow
              title={orientationTitle}
              subtitle={t('settings.screenOrientation.subtitle', {
                defaultValue: 'Auto follows how you hold your phone.',
              })}
              subtitleNumberOfLines={0}
              rightAccessory={
                <BottomSheetPicker
                  value={screenOrientation}
                  options={orientationOptions}
                  onSelect={setScreenOrientation}
                  title={orientationTitle}
                  containerStyle={{ flex: 1, maxWidth: 200 }}
                />
              }
            />
          </SettingsTarget>
        )}

        {supportsLiquidGlassTabBar && (
          <SettingsTarget id="liquidGlass" spaced>
            <SettingsRow
              title={t('settings.liquidGlass.title', {
                defaultValue: 'Liquid Glass navigation',
              })}
              subtitle={t('settings.liquidGlass.subtitle', {
                defaultValue:
                  'Use the iOS 26 glass tab bar and screen headers.',
              })}
              subtitleNumberOfLines={0}
              rightAccessory={
                <Switch
                  value={liquidGlassEnabled}
                  onValueChange={setLiquidGlassTabBarEnabled}
                />
              }
            />
          </SettingsTarget>
        )}
        <SettingsSectionTitle
          title={t('settings.groups.screens', {
            defaultValue: 'Screens & layout',
          })}
        />
        <SettingsRowGroup>
          {isConnected && (
            <NotSearchable reason="the page it opens is listed on its own">
              <SettingsRow
                icon="dashboard-settings"
                title={t('settings.rows.dashboard', {
                  defaultValue: 'Dashboard',
                })}
                onPress={() => navigation.navigate('DashboardSettings')}
                iconColor={catGreen}
              />
            </NotSearchable>
          )}
          {isConnected && (
            <NotSearchable reason="the page it opens is listed on its own">
              <SettingsRow
                icon="diary-settings"
                title={t('settings.rows.diary', { defaultValue: 'Diary' })}
                onPress={() => navigation.navigate('DiarySettings')}
                iconColor={catTeal}
              />
            </NotSearchable>
          )}
          {isConnected && (
            <NotSearchable reason="the page it opens is listed on its own">
              <SettingsRow
                icon="chart-bar"
                title={t('settings.rows.reports', { defaultValue: 'Reports' })}
                onPress={() => navigation.navigate('ReportsSettings')}
                iconColor={catBlue}
              />
            </NotSearchable>
          )}
          <NotSearchable reason="the page it opens is listed on its own">
            <SettingsRow
              icon="add-circle"
              title={t('settings.rows.addMenu', {
                defaultValue: 'Quick Actions',
              })}
              onPress={() => navigation.navigate('AddMenuSettings')}
              iconColor={catBlue}
            />
          </NotSearchable>
          <NotSearchable reason="the page it opens is listed on its own">
            <SettingsRow
              icon="app-shortcuts"
              title={t('settings.rows.appIconShortcuts', {
                defaultValue: 'App Icon Shortcuts',
              })}
              onPress={() => navigation.navigate('AppIconShortcutsSettings')}
              iconColor={catBlue}
            />
          </NotSearchable>
        </SettingsRowGroup>
        {isConnected && (
          <SettingsSectionTitle
            title={t('settings.groups.unitsDisplay', {
              defaultValue: 'Units & display',
            })}
          />
        )}
        <SettingsTarget id="glucoseUnit">
          <GlucoseUnitSetting />
        </SettingsTarget>

        <SettingsTarget id="weightTrend">
          <WeightTrendSmoothingSetting />
        </SettingsTarget>

        <SettingsTarget id="frontOfPack">
          <NutriScoreSetting />
        </SettingsTarget>

        <SettingsSectionTitle
          title={t('settings.groups.soundHaptics', {
            defaultValue: 'Sound & haptics',
          })}
        />
        <SettingsTarget id="haptics" spaced>
          <SettingsRow
            title={t('settings.haptics.title', {
              defaultValue: 'Haptic Feedback',
            })}
            subtitle={t('settings.haptics.subtitle', {
              defaultValue: 'Light vibrations for timers and confirmations.',
            })}
            subtitleNumberOfLines={0}
            rightAccessory={
              <Switch
                value={hapticsEnabled}
                onValueChange={setHapticsEnabled}
              />
            }
          />
        </SettingsTarget>

        <SettingsTarget id="cameraShutter" spaced>
          <SettingsRow
            title={t('settings.cameraShutter.title', {
              defaultValue: 'Camera shutter',
            })}
            subtitle={t('settings.cameraShutter.subtitle', {
              defaultValue: 'Play a sound when capturing photos.',
            })}
            subtitleNumberOfLines={0}
            rightAccessory={
              <Switch value={soundsEnabled} onValueChange={setSoundsEnabled} />
            }
          />
        </SettingsTarget>
      </SettingsTargetScrollView>
    </View>
  );
};

export default AppSettingsScreen;
