import React, { useCallback, useMemo } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { isShownByFeature } from '@workspace/shared';
import { useCSSVariable } from 'uniwind';
import Toast from 'react-native-toast-message';

import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import AddMenuIconTile, {
  useAddMenuTintColors,
} from '../components/AddMenuIconTile';
import FeaturesOffNotice from '../components/FeaturesOffNotice';
import Icon from '../components/Icon';
import { ReorderSwitchList } from '../components/ReorderSwitchList';
import {
  NotSearchable,
  SettingsTarget,
  SettingsTargetScrollView,
} from '../components/SettingsTarget';
import Button from '../components/ui/Button';
import Switch from '../components/ui/Switch';
import {
  APP_ICON_SHORTCUT_CATEGORIES,
  APP_ICON_SHORTCUT_IDS,
  APP_ICON_SHORTCUTS,
  MAX_APP_ICON_SHORTCUTS,
  resolveAppIconShortcutLabel,
  type AppIconShortcutCategory,
  type AppIconShortcutId,
  type AppIconShortcutLabelContext,
} from '../constants/appIconShortcuts';
import { useCycleMode } from '../hooks/useCycleMode';
import { useDiscreetMode } from '../hooks/useDiscreetMode';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useServerConnection } from '../hooks/useServerConnection';
import {
  isAndroidPinShortcutSupported,
  pinAndroidLauncherShortcut,
} from '../services/backgroundWater';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import type { RootStackScreenProps } from '../types/navigation';
import {
  addAppIconShortcut,
  buildAndroidLauncherShortcutPayload,
  isDefaultAppIconShortcuts,
  removeAppIconShortcut,
  reorderAppIconShortcuts,
  resolveAppIconShortcuts,
} from '../utils/appIconShortcuts';

type AppIconShortcutsSettingsScreenProps =
  RootStackScreenProps<'AppIconShortcutsSettings'>;

const CATEGORY_LABELS: Record<
  AppIconShortcutCategory,
  (t: (key: string, options: { defaultValue: string }) => string) => string
> = {
  nutrition: (t) =>
    t('appIconShortcuts.categories.nutrition', { defaultValue: 'Nutrition' }),
  training: (t) =>
    t('appIconShortcuts.categories.training', { defaultValue: 'Training' }),
  health: (t) =>
    t('appIconShortcuts.categories.health', { defaultValue: 'Health' }),
  wellbeing: (t) =>
    t('appIconShortcuts.categories.wellbeing', { defaultValue: 'Wellbeing' }),
};

/**
 * Configures the up to 4 shortcuts shown when long-pressing the SparkyFitness
 * app icon on iOS and Android, and on Android lets users pin any shortcut
 * directly to their home screen.
 */
const AppIconShortcutsSettingsScreen: React.FC<
  AppIconShortcutsSettingsScreenProps
> = ({ navigation }) => {
  const { t } = useTranslation();
  const { isConnected } = useServerConnection();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const usesNativeHeader = useNativeIOSHeadersActive();
  const { isEnabled: isFeatureOn } = useMobileFeatures();
  const { discreetMode } = useDiscreetMode();
  const { mode: cycleMode } = useCycleMode();
  const tintColors = useAddMenuTintColors();
  const [raisedBg, borderSubtle, textMuted] = useCSSVariable([
    '--color-raised',
    '--color-border-subtle',
    '--color-text-muted',
  ]) as [string, string, string];
  const accentColor = tintColors.accent;
  const isAndroid = Platform.OS === 'android';
  const canPin = useMemo(
    () => isAndroid && isAndroidPinShortcutSupported(),
    [isAndroid]
  );

  const savedShortcuts = useAppPreferencesStore((s) => s.appIconShortcuts);
  const setAppIconShortcuts = useAppPreferencesStore(
    (s) => s.setAppIconShortcuts
  );
  const resetAppIconShortcuts = useAppPreferencesStore(
    (s) => s.resetAppIconShortcuts
  );

  const selectedShortcuts = useMemo(
    () => resolveAppIconShortcuts(savedShortcuts),
    [savedShortcuts]
  );
  const isDefault = useMemo(
    () => isDefaultAppIconShortcuts(savedShortcuts),
    [savedShortcuts]
  );
  const isFull = selectedShortcuts.length >= MAX_APP_ICON_SHORTCUTS;

  const labelContext = useMemo<AppIconShortcutLabelContext>(
    () => ({ cycleDiscreet: discreetMode, cycleMode }),
    [discreetMode, cycleMode]
  );

  const labelFor = useCallback(
    (id: AppIconShortcutId) => resolveAppIconShortcutLabel(id, t, labelContext),
    [t, labelContext]
  );

  const isShortcutFeatureEnabled = useCallback(
    (id: AppIconShortcutId) =>
      isShownByFeature(APP_ICON_SHORTCUTS[id].feature, isFeatureOn),
    [isFeatureOn]
  );

  const handlePinShortcut = useCallback(
    (id: AppIconShortcutId) => {
      const def = APP_ICON_SHORTCUTS[id];
      const payload = buildAndroidLauncherShortcutPayload(id, t, labelContext);
      const pinned = pinAndroidLauncherShortcut(payload);
      if (!pinned) {
        Toast.show({
          type: 'error',
          text1:
            def.runsInBackgroundOnAndroid && !isConnected
              ? t('appIconShortcuts.pinNeedsServer', {
                  defaultValue: 'Connect to a server first',
                })
              : t('appIconShortcuts.pinFailed', {
                  defaultValue: 'Could not pin shortcut',
                }),
        });
      }
    },
    [isConnected, labelContext, t]
  );

  const previewShortcuts = useMemo(
    () => selectedShortcuts.filter(isShortcutFeatureEnabled),
    [selectedShortcuts, isShortcutFeatureEnabled]
  );

  const activeItems = useMemo(
    () =>
      selectedShortcuts.map((id) => {
        const def = APP_ICON_SHORTCUTS[id];
        const featureEnabled = isShortcutFeatureEnabled(id);
        const showBackgroundNote =
          isAndroid && Boolean(def.runsInBackgroundOnAndroid);
        const subtitle = !featureEnabled
          ? t('appIconShortcuts.hiddenWhileFeatureOff', {
              defaultValue: 'Off in Features — hidden from menu',
            })
          : showBackgroundNote
            ? canPin
              ? t('appIconShortcuts.backgroundShort', {
                  defaultValue: 'Background',
                })
              : t('appIconShortcuts.runsInBackground', {
                  defaultValue: 'Logs in background',
                })
            : null;
        return {
          key: id,
          label: labelFor(id),
          leading: (
            <View style={{ opacity: featureEnabled ? 1 : 0.45 }}>
              <AddMenuIconTile
                icon={def.icon}
                color={tintColors[def.tint]}
                size="row"
              />
            </View>
          ),
          detail:
            subtitle || (canPin && featureEnabled) ? (
              <View className="flex-row items-center mt-0.5">
                {subtitle ? (
                  <Text
                    className="text-xs text-text-muted shrink"
                    numberOfLines={1}
                  >
                    {subtitle}
                  </Text>
                ) : null}
                {subtitle && canPin && featureEnabled ? (
                  <Text className="text-xs text-text-muted mx-1.5">·</Text>
                ) : null}
                {canPin && featureEnabled ? (
                  <NotSearchable reason="per shortcut pin, part of App Icon Shortcuts">
                    <Pressable
                      testID={`app-icon-shortcut-pin-${id}`}
                      onPress={() => handlePinShortcut(id)}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={t('appIconShortcuts.pinA11y', {
                        defaultValue: 'Pin {{name}} to home screen',
                        name: labelFor(id),
                      })}
                      className="flex-row items-center"
                      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
                    >
                      <Icon name="pin" size={12} color={accentColor} />
                      <Text
                        className="text-xs font-medium ml-1"
                        style={{ color: accentColor }}
                      >
                        {t('appIconShortcuts.pinToHome', {
                          defaultValue: 'Pin to home',
                        })}
                      </Text>
                    </Pressable>
                  </NotSearchable>
                ) : null}
              </View>
            ) : undefined,
        };
      }),
    [
      accentColor,
      canPin,
      handlePinShortcut,
      isAndroid,
      isShortcutFeatureEnabled,
      labelFor,
      selectedShortcuts,
      t,
      tintColors,
    ]
  );

  const availableByCategory = useMemo(() => {
    const selectedSet = new Set(selectedShortcuts);
    return APP_ICON_SHORTCUT_CATEGORIES.map((category) => ({
      category,
      ids: APP_ICON_SHORTCUT_IDS.filter(
        (id) =>
          !selectedSet.has(id) &&
          APP_ICON_SHORTCUTS[id].category === category &&
          isShortcutFeatureEnabled(id)
      ),
    })).filter((group) => group.ids.length > 0);
  }, [selectedShortcuts, isShortcutFeatureEnabled]);

  const someFeaturesOff = APP_ICON_SHORTCUT_IDS.some(
    (id) => !isShortcutFeatureEnabled(id)
  );

  const header = useScreenHeader({
    title: t('screens.appIconShortcutsSettings', {
      defaultValue: 'App Icon Shortcuts',
    }),
    left: { kind: 'back' },
  });

  return (
    <View className="flex-1 bg-background">
      {header}
      <SettingsTargetScrollView
        contentContainerStyle={{
          padding: 16,
          paddingTop: 16,
          paddingBottom: insets.bottom + 80 + activeWorkoutBarPadding,
        }}
        contentInsetAdjustmentBehavior={
          usesNativeHeader ? 'automatic' : 'never'
        }
      >
        <Text className="text-text-primary text-base font-semibold mb-1">
          {t('appIconShortcuts.previewTitle', { defaultValue: 'Preview' })}
        </Text>
        <Text className="text-text-secondary text-sm mb-3">
          {t('appIconShortcuts.previewDescription', {
            defaultValue:
              'Shown when you press and hold the SparkyFitness app icon.',
          })}
        </Text>

        <View
          testID="app-icon-shortcuts-preview"
          className="rounded-2xl p-4 items-center"
          style={{ backgroundColor: raisedBg }}
        >
          <View className="w-full max-w-[280px] bg-surface rounded-2xl overflow-hidden shadow-sm">
            {previewShortcuts.length > 0 ? (
              previewShortcuts.map((id, index) => {
                const def = APP_ICON_SHORTCUTS[id];
                const isLast = index === previewShortcuts.length - 1;
                return (
                  <View
                    key={id}
                    testID={`app-icon-shortcut-preview-${id}`}
                    className="flex-row items-center px-3.5 py-2.5"
                    style={
                      !isLast
                        ? {
                            borderBottomWidth: 1,
                            borderBottomColor: borderSubtle,
                          }
                        : undefined
                    }
                  >
                    <AddMenuIconTile
                      icon={def.icon}
                      color={tintColors[def.tint]}
                      size="row"
                    />
                    <Text
                      className="text-sm font-medium text-text-primary ml-3 flex-1"
                      numberOfLines={1}
                    >
                      {labelFor(id)}
                    </Text>
                    {isAndroid ? (
                      <Icon name="add-circle" size={18} color={textMuted} />
                    ) : null}
                  </View>
                );
              })
            ) : (
              <Text
                testID="app-icon-shortcuts-preview-empty"
                className="text-sm text-text-muted text-center px-4 py-5"
              >
                {t('appIconShortcuts.previewEmpty', {
                  defaultValue: 'No app icon shortcuts selected.',
                })}
              </Text>
            )}
          </View>
        </View>

        <SettingsTarget id="appIconShortcutsMenu">
          <Text className="text-text-primary text-base font-semibold mt-8 mb-1">
            {t('appIconShortcuts.activeTitle', {
              defaultValue: 'Menu shortcuts ({{selected}} of {{max}})',
              selected: selectedShortcuts.length,
              max: MAX_APP_ICON_SHORTCUTS,
            })}
          </Text>
        </SettingsTarget>
        <Text className="text-text-secondary text-sm mb-4">
          {t('appIconShortcuts.activeDescription', {
            defaultValue:
              'Drag a row by its handle to reorder. Toggle a shortcut off to remove it.',
          })}
        </Text>

        {activeItems.length > 0 ? (
          <ReorderSwitchList
            items={activeItems}
            testIDPrefix="app-icon-shortcut"
            isEnabled={() => true}
            onToggle={(key, enabled) => {
              if (!enabled) {
                setAppIconShortcuts(
                  removeAppIconShortcut(selectedShortcuts, key)
                );
              }
            }}
            onReorder={(reordered) =>
              setAppIconShortcuts(
                reorderAppIconShortcuts(selectedShortcuts, reordered)
              )
            }
            reorderA11yLabel={(name) =>
              t('appIconShortcuts.reorder', {
                defaultValue: 'Reorder {{name}}',
                name,
              })
            }
            reorderA11yHint={t('appIconShortcuts.reorderHint', {
              defaultValue:
                'Changes where this shortcut sits in the app icon menu',
            })}
          />
        ) : (
          <View className="bg-surface rounded-xl px-4 py-4 shadow-sm">
            <Text className="text-sm text-text-muted">
              {t('appIconShortcuts.activeEmpty', {
                defaultValue:
                  'Turn on up to {{max}} shortcuts below to add them to the app icon menu.',
                max: MAX_APP_ICON_SHORTCUTS,
              })}
            </Text>
          </View>
        )}

        <Text className="text-text-primary text-base font-semibold mt-8 mb-1">
          {t('appIconShortcuts.availableTitle', {
            defaultValue: 'Available shortcuts',
          })}
        </Text>
        <Text className="text-text-secondary text-sm mb-4">
          {isFull
            ? canPin
              ? t('appIconShortcuts.availableFullWithPin', {
                  defaultValue:
                    'Menu is full ({{max}} of {{max}}). Turn one off above to swap, or tap Pin to add any shortcut directly to your home screen.',
                  max: MAX_APP_ICON_SHORTCUTS,
                })
              : t('appIconShortcuts.availableFull', {
                  defaultValue:
                    'Menu is full ({{max}} of {{max}}). Turn a shortcut off above to add another.',
                  max: MAX_APP_ICON_SHORTCUTS,
                })
            : canPin
              ? t('appIconShortcuts.availableWithPin', {
                  defaultValue:
                    'Turn on a shortcut to add it to the app icon menu, or tap Pin to place it directly on your home screen.',
                })
              : t('appIconShortcuts.availableDescription', {
                  defaultValue:
                    'Turn on a shortcut to add it to the app icon menu.',
                })}
        </Text>

        {availableByCategory.map(({ category, ids }) => (
          <View key={category} className="mb-5">
            <Text className="text-text-secondary text-xs font-semibold uppercase tracking-wider mb-2 px-1">
              {CATEGORY_LABELS[category](t)}
            </Text>
            <View className="bg-surface rounded-xl overflow-hidden shadow-sm">
              {ids.map((id, index) => {
                const def = APP_ICON_SHORTCUTS[id];
                const isLast = index === ids.length - 1;
                const name = labelFor(id);
                const showBackgroundNote =
                  isAndroid && Boolean(def.runsInBackgroundOnAndroid);
                return (
                  <View
                    key={id}
                    testID={`app-icon-shortcut-available-${id}`}
                    className="flex-row items-center px-4 py-3"
                    style={
                      !isLast
                        ? {
                            borderBottomWidth: 1,
                            borderBottomColor: borderSubtle,
                          }
                        : undefined
                    }
                  >
                    <AddMenuIconTile
                      icon={def.icon}
                      color={tintColors[def.tint]}
                      size="row"
                    />
                    <View className="flex-1 mx-3">
                      <Text
                        className="text-base text-text-primary"
                        numberOfLines={1}
                      >
                        {name}
                      </Text>
                      {showBackgroundNote ? (
                        <Text className="text-xs text-text-muted mt-0.5">
                          {t('appIconShortcuts.runsInBackground', {
                            defaultValue: 'Logs in background',
                          })}
                        </Text>
                      ) : null}
                    </View>
                    {canPin ? (
                      <NotSearchable reason="per shortcut pin, part of App Icon Shortcuts">
                        <Pressable
                          testID={`app-icon-shortcut-pin-${id}`}
                          onPress={() => handlePinShortcut(id)}
                          hitSlop={8}
                          accessibilityRole="button"
                          accessibilityLabel={t('appIconShortcuts.pinA11y', {
                            defaultValue: 'Pin {{name}} to home screen',
                            name,
                          })}
                          className="flex-row items-center px-2.5 py-1.5 rounded-lg mr-2"
                          style={({ pressed }) => ({
                            backgroundColor: raisedBg,
                            opacity: pressed ? 0.6 : 1,
                          })}
                        >
                          <Icon name="pin" size={14} color={accentColor} />
                          <Text
                            className="text-xs font-medium ml-1"
                            style={{ color: accentColor }}
                          >
                            {t('appIconShortcuts.pin', { defaultValue: 'Pin' })}
                          </Text>
                        </Pressable>
                      </NotSearchable>
                    ) : null}
                    <NotSearchable reason="per shortcut toggle, part of App Icon Shortcuts">
                      <Switch
                        testID={`app-icon-shortcut-add-${id}`}
                        value={false}
                        disabled={isFull}
                        onValueChange={(enabled) => {
                          if (enabled) {
                            setAppIconShortcuts(
                              addAppIconShortcut(selectedShortcuts, id)
                            );
                          }
                        }}
                        accessibilityLabel={t('appIconShortcuts.addA11y', {
                          defaultValue: 'Add {{name}} to app icon menu',
                          name,
                        })}
                      />
                    </NotSearchable>
                  </View>
                );
              })}
            </View>
          </View>
        ))}

        {someFeaturesOff && (
          <FeaturesOffNotice
            className="mt-2"
            onManage={
              isConnected
                ? () => navigation.navigate('FeatureSettings')
                : undefined
            }
          />
        )}

        <View className="mt-4">
          <Button
            variant="secondary"
            onPress={resetAppIconShortcuts}
            disabled={isDefault}
            testID="app-icon-shortcuts-reset"
          >
            <Text className="text-text-primary text-base font-medium">
              {t('appIconShortcuts.reset', {
                defaultValue: 'Reset to default',
              })}
            </Text>
          </Button>
        </View>
      </SettingsTargetScrollView>
    </View>
  );
};

export default AppIconShortcutsSettingsScreen;
