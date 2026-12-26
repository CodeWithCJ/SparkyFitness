import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  SettingsTarget,
  SettingsTargetScrollView,
  NotSearchable,
} from '../components/SettingsTarget';
import React, { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';

import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import SettingsRow, { SettingsRowGroup } from '../components/SettingsRow';
import StatusView from '../components/StatusView';
import Switch from '../components/ui/Switch';
import {
  useCustomNutrients,
  useNutrientDisplayPreferences,
  useServerConnection,
} from '../hooks';
import { nutrientDisplayPreferencesQueryKey } from '../hooks/queryKeys';
import { useScreenHeader } from '../hooks/useScreenHeader';
import {
  updateNutrientDisplayPreference,
  type NutrientDisplayPreference,
} from '../services/api/preferencesApi';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import type { RootStackScreenProps } from '../types/navigation';
import { toggleNutrientVisibility } from '../utils/nutrientUtils';
import { defaultDashboardLayout } from '../utils/dashboardLayout';
import {
  cleanDashboardImages,
  readDashboardImage,
} from '../services/dashboardImages';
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

const SUMMARY_VIEW_GROUP = 'summary';
const MOBILE_PLATFORM = 'mobile';

// Matches what the server synthesizes for the summary/mobile row when the user
// has never customized it. Only used defensively if the row is somehow absent
// after the preferences query has resolved — the real row is the merge base.
const SERVER_DEFAULT_SUMMARY_NUTRIENTS = [
  'calories',
  'protein',
  'carbs',
  'fat',
  'dietary_fiber',
];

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
  const cleanIcons = () =>
    cleanDashboardImages(
      useAppPreferencesStore.getState().dashboardLayout.pages
    );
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
            defaultValue_other:
              'Skipped {{count}} pages with no compatible cards.',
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
      cleanIcons();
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
            void updateLayout(defaultDashboardLayout)
              .then(cleanIcons)
              .catch(saveError);
          },
        },
      ]
    );

  const queryClient = useQueryClient();
  const { isConnected } = useServerConnection();
  const { customNutrients, isLoading: isCustomLoading } = useCustomNutrients({
    enabled: isConnected,
  });
  const { preferences, isLoading: isPrefsLoading } =
    useNutrientDisplayPreferences({ enabled: isConnected });

  const isLoading = isConnected && (isCustomLoading || isPrefsLoading);

  // Base array is the raw summary/mobile row (NOT the summaryNutrients getter,
  // which strips 'calories' — using it as the merge base would silently drop
  // calories from the stored row on every PUT). The server guarantees this row
  // exists once preferences resolve; the default is defensive only.
  const summaryRow = preferences.find(
    (p) => p.view_group === SUMMARY_VIEW_GROUP && p.platform === MOBILE_PLATFORM
  );
  const base =
    summaryRow?.visible_nutrients ?? SERVER_DEFAULT_SUMMARY_NUTRIENTS;

  const mutation = useMutation({
    mutationFn: (visibleNutrients: string[]) =>
      updateNutrientDisplayPreference(
        SUMMARY_VIEW_GROUP,
        MOBILE_PLATFORM,
        visibleNutrients
      ),
    onMutate: async (visibleNutrients) => {
      await queryClient.cancelQueries({
        queryKey: nutrientDisplayPreferencesQueryKey,
      });
      const previous = queryClient.getQueryData<NutrientDisplayPreference[]>(
        nutrientDisplayPreferencesQueryKey
      );
      queryClient.setQueryData<NutrientDisplayPreference[]>(
        nutrientDisplayPreferencesQueryKey,
        (old = []) => {
          const idx = old.findIndex(
            (p) =>
              p.view_group === SUMMARY_VIEW_GROUP &&
              p.platform === MOBILE_PLATFORM
          );
          if (idx >= 0) {
            return old.map((p, i) =>
              i === idx ? { ...p, visible_nutrients: visibleNutrients } : p
            );
          }
          return [
            ...old,
            {
              view_group: SUMMARY_VIEW_GROUP,
              platform: MOBILE_PLATFORM,
              visible_nutrients: visibleNutrients,
            },
          ];
        }
      );
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(
          nutrientDisplayPreferencesQueryKey,
          context.previous
        );
      }
      Toast.show({
        type: 'error',
        text1: t('common.error', { defaultValue: 'Error' }),
        text2: t('dashboardSettings.updateFailed', {
          defaultValue: 'Failed to update setting.',
        }),
      });
    },
    onSettled: () => {
      queryClient.invalidateQueries({
        queryKey: nutrientDisplayPreferencesQueryKey,
      });
    },
  });

  const handleToggle = useCallback(
    (name: string, value: boolean) => {
      mutation.mutate(toggleNutrientVisibility(base, name, value));
    },
    [base, mutation]
  );

  const renderContent = () => {
    if (isLoading) {
      return <StatusView inline loading />;
    }

    if (customNutrients.length === 0) {
      return (
        <View className="bg-surface rounded-xl p-4 mb-4 shadow-sm">
          <Text className="text-base font-semibold text-text-primary mb-2">
            {t('dashboardSettings.noCustomNutrients', {
              defaultValue: 'No custom nutrients',
            })}
          </Text>
          <Text className="text-text-secondary text-sm">
            {t('dashboardSettings.customNutrientsDescription', {
              defaultValue:
                'Add custom nutrients in Settings > Food Settings > Custom Nutrients. Once you add some, they will appear here so you can choose which show on your Dashboard.',
            })}
          </Text>
        </View>
      );
    }

    return (
      <NotSearchable reason="your own nutrients">
        <SettingsRowGroup>
          {customNutrients.map((cn) => (
            <SettingsRow
              key={cn.id}
              title={cn.name}
              subtitle={cn.unit}
              rightAccessory={
                <Switch
                  accessibilityLabel={cn.name}
                  value={base.includes(cn.name)}
                  onValueChange={(value) => handleToggle(cn.name, value)}
                />
              }
            />
          ))}
        </SettingsRowGroup>
      </NotSearchable>
    );
  };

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
            <SettingsRow
              icon="page-home"
              title={t('dashboardPages.opening', {
                defaultValue: 'Starting page',
              })}
              subtitle={
                layout.openingMode === 'first'
                  ? t('dashboardPages.first', { defaultValue: 'First page' })
                  : t('dashboardPages.lastUsed', {
                      defaultValue: 'Last used page',
                    })
              }
              onPress={() =>
                Alert.alert(
                  t('dashboardPages.opening', {
                    defaultValue: 'Starting page',
                  }),
                  undefined,
                  [
                    {
                      text: t('common.cancel', { defaultValue: 'Cancel' }),
                      style: 'cancel',
                    },
                    {
                      text: t('dashboardPages.first', {
                        defaultValue: 'First page',
                      }),
                      onPress: () => setOpeningMode('first'),
                    },
                    {
                      text: t('dashboardPages.lastUsed', {
                        defaultValue: 'Last used page',
                      }),
                      onPress: () => setOpeningMode('lastUsed'),
                    },
                  ]
                )
              }
            />
          </SettingsTarget>
        </SettingsRowGroup>

        <SettingsTarget id="dashboardNutrients" spaced>
          <Text className="text-base font-semibold text-text-primary mb-4">
            {t('dashboardSettings.customNutrientDisplay', {
              defaultValue: 'Custom Nutrient Display',
            })}
          </Text>
        </SettingsTarget>

        {renderContent()}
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
