import {
  SettingsTarget,
  SettingsTargetScrollView,
} from '../components/SettingsTarget';
import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import BottomSheetPicker from '../components/BottomSheetPicker';
import DashboardNutrientPicker from '../components/DashboardNutrientPicker';
import SettingsRow, { SettingsRowGroup } from '../components/SettingsRow';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import type { RootStackScreenProps } from '../types/navigation';
import { defaultDashboardLayout } from '../utils/dashboardLayout';
import { readDashboardImage } from '../services/dashboardImages';
import {
  pickDashboardLayout,
  shareDashboardLayout,
  stageDashboardImages,
} from '../services/dashboardLayoutFile';
import {
  applyDashboardImport,
  DashboardBackupError,
  parseDashboardBackup,
  serializeDashboardBackup,
  type DashboardImport,
} from '../utils/dashboardBackup';

type DashboardSettingsScreenProps = RootStackScreenProps<'DashboardSettings'>;

const DashboardSettingsScreen: React.FC<DashboardSettingsScreenProps> = ({
  navigation,
}) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const usesNativeHeader = useNativeIOSHeadersActive();
  const layout = useAppPreferencesStore((state) => state.dashboardLayout);
  const updateLayout = useAppPreferencesStore(
    (state) => state.updateDashboardLayout
  );
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const run = async (
    operation: () => Promise<void>,
    kind: 'import' | 'export'
  ) => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      await operation();
    } catch (error) {
      const reason =
        error instanceof DashboardBackupError ? error.reason : undefined;
      const message =
        reason === 'large'
          ? t('dashboardPages.fileTooLarge', {
              defaultValue: 'This layout exceeds the 4 MB backup limit.',
            })
          : reason === 'version'
            ? t('dashboardPages.fileVersion', {
                defaultValue: 'This backup version is unsupported.',
              })
            : reason === 'invalid'
              ? t('dashboardPages.fileInvalid', {
                  defaultValue: 'The Dashboard backup is invalid.',
                })
              : reason === 'empty'
                ? t('dashboardPages.fileEmpty', {
                    defaultValue:
                      'There are no compatible pages with cards in this layout.',
                  })
                : kind === 'import'
                  ? t('dashboardPages.importError', {
                      defaultValue: 'Could not import the Dashboard layout.',
                    })
                  : t('dashboardPages.exportError', {
                      defaultValue: 'Could not export the Dashboard layout.',
                    });
      Alert.alert(message);
    } finally {
      busy.current = false;
      setPending(false);
    }
  };
  const saveError = () =>
    Alert.alert(
      t('dashboardPages.saveError', {
        defaultValue: 'Could not save your Dashboard layout.',
      })
    );
  const setOpeningMode = (openingMode: 'first' | 'lastUsed') =>
    void updateLayout((current) => ({ ...current, openingMode })).catch(
      saveError
    );
  const openingModeTitle = t('dashboardPages.opening', {
    defaultValue: 'Starting page',
  });
  const exportLayout = () =>
    Alert.alert(
      t('dashboardPages.export', { defaultValue: 'Export layout' }),
      t('dashboardPages.exportPrivacy', {
        defaultValue:
          'Your custom page names and icon images are included in this file.',
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('dashboardPages.share', { defaultValue: 'Share layout' }),
          onPress: () =>
            void run(async () => {
              const { json, missingImages } = await serializeDashboardBackup(
                useAppPreferencesStore.getState().dashboardLayout,
                t('dashboardPages.home', { defaultValue: 'Home' }),
                readDashboardImage
              );
              if (missingImages) {
                const proceed = await new Promise<boolean>((resolve) =>
                  Alert.alert(
                    t('dashboardPages.missingImages', {
                      defaultValue:
                        'Some icons could not be read and will use the default icon.',
                    }),
                    undefined,
                    [
                      {
                        text: t('common.cancel', { defaultValue: 'Cancel' }),
                        style: 'cancel',
                        onPress: () => resolve(false),
                      },
                      {
                        text: t('dashboardPages.share', {
                          defaultValue: 'Share layout',
                        }),
                        onPress: () => resolve(true),
                      },
                    ],
                    { cancelable: true, onDismiss: () => resolve(false) }
                  )
                );
                if (!proceed) return;
              }
              await shareDashboardLayout(json);
            }, 'export'),
        },
      ]
    );
  const importLayout = () =>
    void run(async () => {
      const input = await pickDashboardLayout();
      if (input === undefined) return;
      const parsed: DashboardImport = parseDashboardBackup(input);
      const pageCount = t('dashboardPages.pageCount', {
        defaultValue: '{{count}} pages',
        defaultValue_one: '{{count}} page',
        count: parsed.pages.length,
      });
      const cardCount = t('dashboardPages.cardCount', {
        defaultValue: '{{count}} cards',
        defaultValue_one: '{{count}} card',
        count: parsed.pages.reduce((sum, page) => sum + page.cards.length, 0),
      });
      const preview = t('dashboardPages.importPreview', {
        defaultValue: '{{pages}} · {{cards}}',
        pages: pageCount,
        cards: cardCount,
      });
      const warnings = [];
      if (parsed.skippedCards)
        warnings.push(
          t('dashboardPages.skippedCards', {
            defaultValue: 'Skipped {{count}} unsupported cards.',
            defaultValue_one: 'Skipped {{count}} unsupported card.',
            count: parsed.skippedCards,
          })
        );
      if (parsed.skippedPages)
        warnings.push(
          t('dashboardPages.skippedPages', {
            defaultValue_one:
              'Skipped {{count}} page with no compatible cards.',
            defaultValue: 'Skipped {{count}} pages with no compatible cards.',
            count: parsed.skippedPages,
          })
        );
      const message = [preview, ...warnings].join('\n');
      const mode = await new Promise<'append' | 'replace' | undefined>(
        (resolve) =>
          Alert.alert(
            t('dashboardPages.import', { defaultValue: 'Import layout' }),
            message,
            [
              {
                text: t('common.cancel', { defaultValue: 'Cancel' }),
                style: 'cancel',
                onPress: () => resolve(undefined),
              },
              {
                text: t('dashboardPages.append', {
                  defaultValue: 'Append pages',
                }),
                onPress: () => resolve('append'),
              },
              {
                text: t('dashboardPages.replace', {
                  defaultValue: 'Replace layout',
                }),
                onPress: () => resolve('replace'),
              },
            ],
            { cancelable: true, onDismiss: () => resolve(undefined) }
          )
      );
      if (!mode) return;
      if (mode === 'replace') {
        const confirmed = await new Promise<boolean>((resolve) =>
          Alert.alert(
            t('dashboardPages.replace', { defaultValue: 'Replace layout' }),
            t('dashboardPages.replaceConfirm', {
              defaultValue:
                'Replace your current pages and starting page with this backup?',
            }),
            [
              {
                text: t('common.cancel', { defaultValue: 'Cancel' }),
                style: 'cancel',
                onPress: () => resolve(false),
              },
              {
                text: t('dashboardPages.replace', {
                  defaultValue: 'Replace layout',
                }),
                style: 'destructive',
                onPress: () => resolve(true),
              },
            ],
            { cancelable: true, onDismiss: () => resolve(false) }
          )
        );
        if (!confirmed) return;
      }
      await stageDashboardImages(parsed, (ids) =>
        updateLayout((current) =>
          applyDashboardImport(current, parsed, mode, ids)
        )
      );
    }, 'import');
  const reset = () =>
    Alert.alert(
      t('dashboardPages.reset', { defaultValue: 'Reset Dashboard layout' }),
      t('dashboardPages.resetConfirm', {
        defaultValue: 'Restore the default page and starting-page preference?',
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('dashboardPages.reset', {
            defaultValue: 'Reset Dashboard layout',
          }),
          style: 'destructive',
          onPress: () => {
            void updateLayout(defaultDashboardLayout).catch(saveError);
          },
        },
      ]
    );

  const header = useScreenHeader({
    title: t('dashboardSettings.title', { defaultValue: 'Dashboard Settings' }),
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
        <SettingsRowGroup>
          <SettingsTarget id="dashboardPages">
            <SettingsRow
              icon="dashboard-settings"
              title={t('dashboardPages.title', {
                defaultValue: 'Dashboard pages',
              })}
              onPress={() => navigation.navigate('DashboardPages')}
            />
          </SettingsTarget>
          <SettingsTarget id="dashboardOpeningMode">
            <BottomSheetPicker
              title={openingModeTitle}
              value={layout.openingMode}
              options={[
                {
                  label: t('dashboardPages.first', {
                    defaultValue: 'First page',
                  }),
                  value: 'first',
                },
                {
                  label: t('dashboardPages.lastUsed', {
                    defaultValue: 'Last used page',
                  }),
                  value: 'lastUsed',
                },
              ]}
              onSelect={setOpeningMode}
              renderTrigger={({ onPress, selectedOption }) => (
                <SettingsRow
                  icon="page-home"
                  title={openingModeTitle}
                  subtitle={selectedOption?.label}
                  onPress={onPress}
                />
              )}
            />
          </SettingsTarget>
        </SettingsRowGroup>

        <SettingsTarget id="dashboardNutrients" spaced>
          <Text className="text-base font-semibold text-text-primary mb-1">
            {t('dashboardSettings.nutrientsHeading', {
              defaultValue: 'Dashboard Nutrients',
            })}
          </Text>
          <Text className="text-text-secondary text-sm mb-4">
            {t('dashboardSettings.nutrientsDescription', {
              defaultValue:
                'Choose which nutrients show on the Nutrients card. Tap one on the Dashboard to see where the day’s amount came from.',
            })}
          </Text>
        </SettingsTarget>

        <DashboardNutrientPicker />
        <SettingsRowGroup>
          <SettingsTarget id="dashboardExport">
            <SettingsRow
              icon="share"
              title={t('dashboardPages.export', {
                defaultValue: 'Export layout',
              })}
              onPress={exportLayout}
              disabled={pending}
            />
          </SettingsTarget>
          <SettingsTarget id="dashboardImport">
            <SettingsRow
              icon="document-text"
              title={t('dashboardPages.import', {
                defaultValue: 'Import layout',
              })}
              onPress={importLayout}
              disabled={pending}
            />
          </SettingsTarget>
          <SettingsTarget id="dashboardReset">
            <SettingsRow
              icon="replay"
              title={t('dashboardPages.reset', {
                defaultValue: 'Reset Dashboard layout',
              })}
              onPress={reset}
              disabled={pending}
            />
          </SettingsTarget>
        </SettingsRowGroup>
      </SettingsTargetScrollView>
    </View>
  );
};

export default DashboardSettingsScreen;
