import React, {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { QueryClientContext } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import { useCSSVariable } from 'uniwind';

import { invalidateFoodCache } from '../hooks/invalidateFoodCache';
import { formatLocalizedNumber } from '../localization';
import { createFoodEntry } from '../services/api/foodEntriesApi';
import { fetchFoods, searchFoods } from '../services/api/foodsApi';
import { fetchMealTypes } from '../services/api/mealTypesApi';
import {
  buildOfflineFoodEntryPayload,
  foodItemToScalePreset,
  inferMealTypeId,
} from '../services/scale/offlineImport';
import {
  connectPairedScale,
  type ConnectOutcome,
} from '../services/scale/scaleConnection';
import type {
  PairedScale,
  ScaleOfflineRecord,
  ScalePreset,
} from '../services/scale/ScaleDriver';
import { useScaleStore } from '../stores/scaleStore';
import type { FoodItem } from '../types/foods';
import type { MealType } from '../types/mealTypes';
import SettingsRow, { SettingsRowGroup } from './SettingsRow';
import Button from './ui/Button';

type ConnectedHandle = Extract<ConnectOutcome, { kind: 'connected' }>;

interface CosoriScaleToolsSectionProps {
  paired: PairedScale;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const CosoriScaleToolsSection: React.FC<CosoriScaleToolsSectionProps> = ({
  paired,
}) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [textMuted] = useCSSVariable(['--color-text-muted']) as [string];
  const queryClient = useContext(QueryClientContext);
  const syncedOfflineKeys = useScaleStore((state) => state.syncedOfflineKeys);
  const markOfflineRecordsSynced = useScaleStore(
    (state) => state.markOfflineRecordsSynced
  );
  const clearOfflineSyncHistory = useScaleStore(
    (state) => state.clearOfflineSyncHistory
  );

  const connectionRef = useRef<ConnectedHandle | null>(null);
  const mountedRef = useRef(true);

  const [connState, setConnState] = useState<
    'idle' | 'connecting' | 'connected' | 'error'
  >('idle');
  const [connError, setConnError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [presets, setPresets] = useState<ScalePreset[]>([]);
  const [offlineRecords, setOfflineRecords] = useState<ScaleOfflineRecord[]>(
    []
  );
  const [mealTypes, setMealTypes] = useState<MealType[]>([]);
  const [libraryFoods, setLibraryFoods] = useState<FoodItem[]>([]);
  const [showSynced, setShowSynced] = useState(false);

  // Add-preset modal state
  const [pickerOpen, setPickerOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<FoodItem[]>([]);
  const [searching, setSearching] = useState(false);

  const formatOfflineTimestamp = useCallback(
    (timestampSeconds: number): string => {
      if (!(timestampSeconds > 0)) {
        return t('kitchenScale.cosori.unknownTime', {
          defaultValue: 'Unknown time',
        });
      }
      const date = new Date(timestampSeconds * 1000);
      return date.toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    },
    [t]
  );

  const closeConnection = useCallback(async () => {
    const active = connectionRef.current;
    connectionRef.current = null;
    if (active) {
      await active.close().catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      void closeConnection();
    };
  }, [closeConnection]);

  const loadDataFromHandle = useCallback(async (handle: ConnectedHandle) => {
    const [presetsRes, historyRes, mealsRes, foodsRes] =
      await Promise.allSettled([
        handle.queryPresets ? handle.queryPresets() : Promise.resolve([]),
        handle.queryOfflineHistory
          ? handle.queryOfflineHistory(0)
          : Promise.resolve([]),
        fetchMealTypes(),
        fetchFoods(),
      ]);
    if (!mountedRef.current) return;

    if (presetsRes.status === 'fulfilled') setPresets(presetsRes.value);
    if (historyRes.status === 'fulfilled') setOfflineRecords(historyRes.value);
    if (mealsRes.status === 'fulfilled') setMealTypes(mealsRes.value);
    if (foodsRes.status === 'fulfilled') {
      const seen = new Set<string>();
      const combined: FoodItem[] = [];
      for (const item of [
        ...(foodsRes.value.recentFoods ?? []),
        ...(foodsRes.value.topFoods ?? []),
      ]) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          combined.push(item);
        }
      }
      setLibraryFoods(combined);
    }
  }, []);

  const handleConnectOrRefresh = useCallback(async () => {
    setConnError(null);
    if (connectionRef.current) {
      setBusy(true);
      try {
        await loadDataFromHandle(connectionRef.current);
      } finally {
        if (mountedRef.current) setBusy(false);
      }
      return;
    }

    setConnState('connecting');
    try {
      const outcome = await connectPairedScale(paired, (event) => {
        if (event.kind === 'disconnected' && mountedRef.current) {
          connectionRef.current = null;
          setConnState('idle');
        }
      });
      if (!mountedRef.current) {
        if (outcome.kind === 'connected') await outcome.close();
        return;
      }
      if (outcome.kind === 'failed') {
        setConnState('error');
        setConnError(
          outcome.reason === 'bluetooth-off'
            ? t('kitchenScale.cosori.errorBluetoothOff', {
                defaultValue: 'Bluetooth is turned off.',
              })
            : outcome.reason === 'permission-denied'
              ? t('kitchenScale.cosori.errorPermissionDenied', {
                  defaultValue: 'Bluetooth permission is required.',
                })
              : t('kitchenScale.cosori.errorNotFound', {
                  defaultValue:
                    'Could not reach scale. Wake the scale and try again.',
                })
        );
        return;
      }
      connectionRef.current = outcome;
      setConnState('connected');
      await loadDataFromHandle(outcome);
    } catch (error) {
      if (!mountedRef.current) return;
      setConnState('error');
      setConnError(errorText(error));
    }
  }, [loadDataFromHandle, paired, t]);

  const handleDisconnect = useCallback(async () => {
    await closeConnection();
    if (mountedRef.current) setConnState('idle');
  }, [closeConnection]);

  const savePresets = useCallback(
    async (nextPresets: ScalePreset[]) => {
      const handle = connectionRef.current;
      if (!handle?.setPresets) return;
      setBusy(true);
      try {
        const saved = await handle.setPresets(nextPresets);
        if (mountedRef.current) setPresets(saved);
        Toast.show({
          type: 'success',
          text1: t('kitchenScale.cosori.presetsUpdatedTitle', {
            defaultValue: 'Scale presets updated',
          }),
          text2: t('kitchenScale.cosori.presetsSavedCount', {
            count: saved.length,
            defaultValue: '{{count}} presets saved to scale',
            defaultValue_one: '{{count}} preset saved to scale',
            defaultValue_other: '{{count}} presets saved to scale',
          }),
        });
      } catch (error) {
        Toast.show({
          type: 'error',
          text1: t('kitchenScale.cosori.presetsSaveFailed', {
            defaultValue: 'Failed to save presets',
          }),
          text2: errorText(error),
        });
      } finally {
        if (mountedRef.current) setBusy(false);
      }
    },
    [t]
  );

  const handleMovePreset = useCallback(
    (index: number, delta: -1 | 1) => {
      const target = index + delta;
      if (target < 0 || target >= presets.length) return;
      const next = [...presets];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      void savePresets(next);
    },
    [presets, savePresets]
  );

  const handleRemovePreset = useCallback(
    (index: number) => {
      const next = presets.filter((_, idx) => idx !== index);
      void savePresets(next);
    },
    [presets, savePresets]
  );

  const handleAddFoodPreset = useCallback(
    (food: FoodItem) => {
      const preset = foodItemToScalePreset(food, presets.length + 1);
      if (!preset) {
        Toast.show({
          type: 'error',
          text1: t('kitchenScale.cosori.cannotAddTitle', {
            defaultValue: 'Cannot add to scale',
          }),
          text2: t('kitchenScale.cosori.cannotAddBody', {
            defaultValue: 'Choose a food whose default serving is in g or ml.',
          }),
        });
        return;
      }
      setPickerOpen(false);
      setSearchQuery('');
      setSearchResults([]);
      void savePresets([...presets, preset]);
    },
    [presets, savePresets, t]
  );

  // Debounced server search while the preset food picker modal is open
  const handleSearchChange = useCallback((value: string) => {
    setSearchQuery(value);
    if (!value.trim()) {
      setSearchResults([]);
      setSearching(false);
    }
  }, []);

  useEffect(() => {
    if (!pickerOpen) return undefined;
    const trimmed = searchQuery.trim();
    if (!trimmed) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      if (cancelled) return;
      setSearching(true);
      searchFoods(trimmed)
        .then((res) => {
          if (!cancelled) setSearchResults(res.foods);
        })
        .catch(() => {
          if (!cancelled) setSearchResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [pickerOpen, searchQuery]);

  const syncedSet = useMemo(
    () => new Set(syncedOfflineKeys),
    [syncedOfflineKeys]
  );
  const unsyncedRecords = useMemo(
    () => offlineRecords.filter((rec) => !syncedSet.has(rec.key)),
    [offlineRecords, syncedSet]
  );
  const syncedRecords = useMemo(
    () => offlineRecords.filter((rec) => syncedSet.has(rec.key)),
    [offlineRecords, syncedSet]
  );

  const findMatchingFood = useCallback(
    (name: string): FoodItem | null => {
      const needle = name.trim().toLowerCase();
      if (!needle) return null;
      return (
        libraryFoods.find((f) => f.name.trim().toLowerCase() === needle) ?? null
      );
    },
    [libraryFoods]
  );

  const ensureMealTypes = useCallback(async (): Promise<MealType[]> => {
    if (mealTypes.length > 0) return mealTypes;
    const fetched = await fetchMealTypes();
    if (mountedRef.current) setMealTypes(fetched);
    return fetched;
  }, [mealTypes]);

  const logOneOfflineRecord = useCallback(
    async (record: ScaleOfflineRecord) => {
      setBusy(true);
      try {
        const mts = await ensureMealTypes();
        const mealTypeId = inferMealTypeId(record.timestamp, mts);
        if (!mealTypeId) {
          throw new Error(
            t('kitchenScale.cosori.noMealTypesError', {
              defaultValue: 'No meal types available in SparkyFitness.',
            })
          );
        }
        const matched = findMatchingFood(record.name);
        const payload = buildOfflineFoodEntryPayload(
          record,
          mealTypeId,
          matched
        );
        await createFoodEntry(payload);
        markOfflineRecordsSynced([record.key], record.timestamp);
        if (queryClient) invalidateFoodCache(queryClient, payload.entry_date);
        Toast.show({
          type: 'success',
          text1: t('kitchenScale.cosori.loggedTitle', {
            defaultValue: 'Logged offline weighing',
          }),
          text2: t('kitchenScale.cosori.loggedBody', {
            defaultValue: '{{name}} ({{grams}}g)',
            name: record.name,
            grams: formatLocalizedNumber(Math.round(record.grams)),
          }),
        });
      } catch (error) {
        Toast.show({
          type: 'error',
          text1: t('kitchenScale.cosori.logFailedTitle', {
            defaultValue: 'Failed to log weighing',
          }),
          text2: errorText(error),
        });
      } finally {
        if (mountedRef.current) setBusy(false);
      }
    },
    [
      ensureMealTypes,
      findMatchingFood,
      markOfflineRecordsSynced,
      queryClient,
      t,
    ]
  );

  const handleImportAllOffline = useCallback(async () => {
    if (unsyncedRecords.length === 0) return;
    setBusy(true);
    try {
      const mts = await ensureMealTypes();
      if (mts.length === 0) {
        throw new Error(
          t('kitchenScale.cosori.noMealTypesError', {
            defaultValue: 'No meal types available in SparkyFitness.',
          })
        );
      }
      const syncedKeys: string[] = [];
      let maxEpoch = 0;
      const dates = new Set<string>();
      for (const rec of unsyncedRecords) {
        const mealTypeId = inferMealTypeId(rec.timestamp, mts);
        if (!mealTypeId) continue;
        const payload = buildOfflineFoodEntryPayload(
          rec,
          mealTypeId,
          findMatchingFood(rec.name)
        );
        await createFoodEntry(payload);
        syncedKeys.push(rec.key);
        dates.add(payload.entry_date);
        if (rec.timestamp > maxEpoch) maxEpoch = rec.timestamp;
      }
      if (syncedKeys.length > 0) {
        markOfflineRecordsSynced(syncedKeys, maxEpoch);
        if (queryClient) {
          dates.forEach((d) => invalidateFoodCache(queryClient, d));
        }
        Toast.show({
          type: 'success',
          text1: t('kitchenScale.cosori.importedCount', {
            count: syncedKeys.length,
            defaultValue: 'Imported {{count}} weighings',
            defaultValue_one: 'Imported {{count}} weighing',
            defaultValue_other: 'Imported {{count}} weighings',
          }),
        });
      }
    } catch (error) {
      Toast.show({
        type: 'error',
        text1: t('kitchenScale.cosori.importFailedTitle', {
          defaultValue: 'Import failed',
        }),
        text2: errorText(error),
      });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [
    ensureMealTypes,
    findMatchingFood,
    markOfflineRecordsSynced,
    queryClient,
    t,
    unsyncedRecords,
  ]);

  const pickerFoods = searchQuery.trim() ? searchResults : libraryFoods;

  return (
    <>
      <SettingsRowGroup
        title={t('kitchenScale.cosori.sectionTitle', {
          defaultValue: 'Cosori scale tools',
        })}
        subtitle={t('kitchenScale.cosori.sectionSubtitle', {
          defaultValue:
            'Manage built-in food presets and import weighings logged while disconnected.',
        })}
      >
        <SettingsRow
          icon="scale"
          title={
            connState === 'connected'
              ? t('kitchenScale.cosori.refreshTitle', {
                  defaultValue: 'Refresh presets & history',
                })
              : connState === 'connecting'
                ? t('kitchenScale.cosori.connectingTitle', {
                    defaultValue: 'Connecting to scale…',
                  })
                : t('kitchenScale.cosori.connectTitle', {
                    defaultValue: 'Connect to manage presets & history',
                  })
          }
          subtitle={
            connError ??
            (connState === 'connected'
              ? t('kitchenScale.cosori.connectedSummary', {
                  defaultValue:
                    '{{presetCount}} presets · {{newCount}} new offline weighings',
                  presetCount: formatLocalizedNumber(presets.length),
                  newCount: formatLocalizedNumber(unsyncedRecords.length),
                })
              : t('kitchenScale.cosori.connectHint', {
                  defaultValue: 'Wake your Cosori scale before connecting.',
                }))
          }
          subtitleNumberOfLines={0}
          disabled={connState === 'connecting' || busy}
          onPress={() => {
            void handleConnectOrRefresh();
          }}
          rightAccessory={
            connState === 'connecting' || busy ? (
              <ActivityIndicator />
            ) : connState === 'connected' ? (
              <Button
                variant="ghost"
                tone="neutral"
                className="px-2 py-1"
                onPress={() => {
                  void handleDisconnect();
                }}
              >
                {t('kitchenScale.cosori.disconnect', {
                  defaultValue: 'Disconnect',
                })}
              </Button>
            ) : undefined
          }
        />
      </SettingsRowGroup>

      {connState === 'connected' && (
        <>
          <SettingsRowGroup
            title={t('kitchenScale.cosori.presetsTitle', {
              defaultValue: 'Scale presets ({{formattedCount}})',
              formattedCount: formatLocalizedNumber(presets.length),
            })}
            subtitle={t('kitchenScale.cosori.presetsSubtitle', {
              defaultValue:
                'Push favorite foods onto the scale buttons for phone-free weighing.',
            })}
          >
            {presets.length === 0 ? (
              <SettingsRow
                title={t('kitchenScale.cosori.noPresetsTitle', {
                  defaultValue: 'No presets on scale',
                })}
                subtitle={t('kitchenScale.cosori.noPresetsSubtitle', {
                  defaultValue:
                    'Tap below to add a food from your SparkyFitness library.',
                })}
              />
            ) : (
              presets.map((preset, index) => (
                <View
                  key={`${preset.slotId}-${preset.name}-${index}`}
                  className="px-4 py-3 flex-row items-center justify-between"
                >
                  <View className="flex-1 mr-2">
                    <Text
                      className="text-base text-text-primary font-medium"
                      numberOfLines={1}
                    >
                      [{preset.slotId}] {preset.name}
                    </Text>
                    <Text className="text-xs text-text-secondary mt-0.5">
                      {t('kitchenScale.cosori.macroPer100g', {
                        defaultValue:
                          '{{kcal}} kcal · P {{protein}}g · C {{carbs}}g · F {{fat}}g / 100g',
                        kcal: formatLocalizedNumber(
                          Math.round(preset.profile.calories100g)
                        ),
                        protein: formatLocalizedNumber(
                          Math.round(preset.profile.protein100g)
                        ),
                        carbs: formatLocalizedNumber(
                          Math.round(preset.profile.carbs100g)
                        ),
                        fat: formatLocalizedNumber(
                          Math.round(preset.profile.fat100g)
                        ),
                      })}
                    </Text>
                  </View>
                  <View className="flex-row items-center gap-1">
                    <Pressable
                      disabled={busy || index === 0}
                      onPress={() => handleMovePreset(index, -1)}
                      className="px-2 py-1 rounded-md bg-raised"
                      accessibilityLabel={t('kitchenScale.cosori.moveUpA11y', {
                        defaultValue: 'Move {{name}} up',
                        name: preset.name,
                      })}
                    >
                      <Text
                        className={
                          index === 0
                            ? 'text-text-muted text-sm'
                            : 'text-text-primary text-sm'
                        }
                      >
                        ↑
                      </Text>
                    </Pressable>
                    <Pressable
                      disabled={busy || index === presets.length - 1}
                      onPress={() => handleMovePreset(index, 1)}
                      className="px-2 py-1 rounded-md bg-raised"
                      accessibilityLabel={t(
                        'kitchenScale.cosori.moveDownA11y',
                        {
                          defaultValue: 'Move {{name}} down',
                          name: preset.name,
                        }
                      )}
                    >
                      <Text
                        className={
                          index === presets.length - 1
                            ? 'text-text-muted text-sm'
                            : 'text-text-primary text-sm'
                        }
                      >
                        ↓
                      </Text>
                    </Pressable>
                    <Pressable
                      disabled={busy}
                      onPress={() => handleRemovePreset(index)}
                      className="px-2 py-1 rounded-md bg-raised"
                      accessibilityLabel={t('kitchenScale.cosori.removeA11y', {
                        defaultValue: 'Remove {{name}}',
                        name: preset.name,
                      })}
                    >
                      <Text className="text-red-500 text-sm font-semibold">
                        ×
                      </Text>
                    </Pressable>
                  </View>
                </View>
              ))
            )}
            <SettingsRow
              title={t('kitchenScale.cosori.addFoodTitle', {
                defaultValue: 'Add food to scale',
              })}
              subtitle={t('kitchenScale.cosori.addFoodSubtitle', {
                defaultValue:
                  'Search or pick from your recent SparkyFitness foods.',
              })}
              disabled={busy}
              onPress={() => setPickerOpen(true)}
            />
          </SettingsRowGroup>

          <SettingsRowGroup
            title={t('kitchenScale.cosori.offlineTitle', {
              defaultValue: 'Offline weighings ({{formattedCount}} new)',
              formattedCount: formatLocalizedNumber(unsyncedRecords.length),
            })}
            subtitle={t('kitchenScale.cosori.offlineSubtitle', {
              defaultValue:
                'Weighings saved on the scale while disconnected from your phone.',
            })}
          >
            {unsyncedRecords.length === 0 ? (
              <SettingsRow
                title={t('kitchenScale.cosori.allCaughtUpTitle', {
                  defaultValue: 'All caught up',
                })}
                subtitle={t('kitchenScale.cosori.allCaughtUpSubtitle', {
                  defaultValue:
                    'No new offline weighings waiting on the scale.',
                })}
              />
            ) : (
              <>
                {unsyncedRecords.map((rec) => {
                  const mealId = inferMealTypeId(rec.timestamp, mealTypes);
                  const mealName =
                    mealTypes.find((mt) => mt.id === mealId)?.name ??
                    t('kitchenScale.cosori.diaryFallback', {
                      defaultValue: 'Diary',
                    });
                  return (
                    <View key={rec.key} className="px-4 py-3">
                      <View className="flex-row items-center justify-between">
                        <View className="flex-1 mr-2">
                          <Text
                            className="text-base text-text-primary font-medium"
                            numberOfLines={1}
                          >
                            {t('kitchenScale.cosori.weightSummary', {
                              defaultValue: '{{name}} · {{grams}}g',
                              name: rec.name,
                              grams: formatLocalizedNumber(
                                Math.round(rec.grams * 10) / 10
                              ),
                            })}
                          </Text>
                          <Text className="text-xs text-text-secondary mt-0.5">
                            {t('kitchenScale.cosori.macroTotal', {
                              defaultValue:
                                '{{kcal}} kcal · P {{protein}}g · C {{carbs}}g · F {{fat}}g',
                              kcal: formatLocalizedNumber(
                                Math.round(rec.caloriesKcal)
                              ),
                              protein: formatLocalizedNumber(
                                Math.round(rec.proteinG)
                              ),
                              carbs: formatLocalizedNumber(
                                Math.round(rec.carbsG)
                              ),
                              fat: formatLocalizedNumber(Math.round(rec.fatG)),
                            })}
                          </Text>
                          <Text className="text-xs text-text-muted mt-0.5">
                            {t('kitchenScale.cosori.timestampMeal', {
                              defaultValue: '{{timestamp}} → {{meal}}',
                              timestamp: formatOfflineTimestamp(rec.timestamp),
                              meal: mealName,
                            })}
                          </Text>
                        </View>
                        <View className="flex-row items-center gap-2">
                          <Button
                            variant="secondary"
                            className="px-3 py-1.5"
                            disabled={busy}
                            onPress={() => {
                              markOfflineRecordsSynced(
                                [rec.key],
                                rec.timestamp
                              );
                            }}
                          >
                            {t('kitchenScale.cosori.skip', {
                              defaultValue: 'Skip',
                            })}
                          </Button>
                          <Button
                            variant="primary"
                            className="px-3 py-1.5"
                            disabled={busy}
                            onPress={() => {
                              void logOneOfflineRecord(rec);
                            }}
                          >
                            {t('kitchenScale.cosori.log', {
                              defaultValue: 'Log',
                            })}
                          </Button>
                        </View>
                      </View>
                    </View>
                  );
                })}
                {unsyncedRecords.length > 1 && (
                  <SettingsRow
                    title={t('kitchenScale.cosori.importAllTitle', {
                      defaultValue: 'Import all ({{formattedCount}})',
                      formattedCount: formatLocalizedNumber(
                        unsyncedRecords.length
                      ),
                    })}
                    subtitle={t('kitchenScale.cosori.importAllSubtitle', {
                      defaultValue:
                        'Log every new offline weighing to your diary.',
                    })}
                    disabled={busy}
                    onPress={() => {
                      void handleImportAllOffline();
                    }}
                  />
                )}
              </>
            )}

            {syncedRecords.length > 0 && (
              <SettingsRow
                title={
                  showSynced
                    ? t('kitchenScale.cosori.hideSynced', {
                        defaultValue:
                          'Hide imported/skipped ({{formattedCount}})',
                        formattedCount: formatLocalizedNumber(
                          syncedRecords.length
                        ),
                      })
                    : t('kitchenScale.cosori.showSynced', {
                        defaultValue:
                          'Show imported/skipped ({{formattedCount}})',
                        formattedCount: formatLocalizedNumber(
                          syncedRecords.length
                        ),
                      })
                }
                onPress={() => setShowSynced((prev) => !prev)}
              />
            )}
            {showSynced &&
              syncedRecords.map((rec) => (
                <SettingsRow
                  key={`synced-${rec.key}`}
                  title={t('kitchenScale.cosori.weightSummary', {
                    defaultValue: '{{name}} · {{grams}}g',
                    name: rec.name,
                    grams: formatLocalizedNumber(
                      Math.round(rec.grams * 10) / 10
                    ),
                  })}
                  subtitle={t('kitchenScale.cosori.syncedSubtitle', {
                    defaultValue: '{{timestamp}} · Synced',
                    timestamp: formatOfflineTimestamp(rec.timestamp),
                  })}
                />
              ))}
            {syncedOfflineKeys.length > 0 && (
              <SettingsRow
                title={t('kitchenScale.cosori.resetHistoryTitle', {
                  defaultValue: 'Reset offline import history',
                })}
                subtitle={t('kitchenScale.cosori.resetHistorySubtitle', {
                  defaultValue:
                    'Allows previously skipped or imported weighings to appear again.',
                })}
                onPress={() => {
                  clearOfflineSyncHistory();
                  Toast.show({
                    type: 'info',
                    text1: t('kitchenScale.cosori.resetHistoryToast', {
                      defaultValue: 'Offline import history cleared',
                    }),
                  });
                }}
              />
            )}
          </SettingsRowGroup>
        </>
      )}

      <Modal
        visible={pickerOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setPickerOpen(false)}
      >
        <View
          className="flex-1 bg-background"
          style={{ paddingTop: insets.top + 8, paddingBottom: insets.bottom }}
        >
          <View className="px-4 py-3 flex-row items-center justify-between border-b border-border-subtle">
            <Text className="text-lg font-semibold text-text-primary">
              {t('kitchenScale.cosori.pickerTitle', {
                defaultValue: 'Add food to scale',
              })}
            </Text>
            <Button
              variant="ghost"
              tone="neutral"
              onPress={() => setPickerOpen(false)}
            >
              {t('kitchenScale.cosori.close', { defaultValue: 'Close' })}
            </Button>
          </View>
          <View className="px-4 py-3">
            <TextInput
              value={searchQuery}
              onChangeText={handleSearchChange}
              placeholder={t('kitchenScale.cosori.searchPlaceholder', {
                defaultValue: 'Search your SparkyFitness foods…',
              })}
              placeholderTextColor={textMuted}
              className="bg-surface text-text-primary px-4 py-3 rounded-xl border border-border-subtle"
              autoCorrect={false}
              clearButtonMode="while-editing"
            />
          </View>
          {searching ? (
            <View className="py-8 items-center">
              <ActivityIndicator />
            </View>
          ) : (
            <ScrollView contentContainerStyle={{ paddingHorizontal: 16 }}>
              {pickerFoods.length === 0 ? (
                <Text className="text-sm text-text-secondary text-center py-8">
                  {t('kitchenScale.cosori.noMatches', {
                    defaultValue: 'No matching foods found.',
                  })}
                </Text>
              ) : (
                <SettingsRowGroup>
                  {pickerFoods.map((food) => {
                    const dv = food.default_variant;
                    const supported = foodItemToScalePreset(food, 1) !== null;
                    return (
                      <SettingsRow
                        key={food.id}
                        title={food.name}
                        subtitle={
                          supported
                            ? t('kitchenScale.cosori.servingSummary', {
                                defaultValue:
                                  '{{kcal}} kcal per {{size}}{{unit}}',
                                kcal: formatLocalizedNumber(
                                  Math.round(dv.calories || 0)
                                ),
                                size: formatLocalizedNumber(dv.serving_size),
                                unit: dv.serving_unit,
                              })
                            : t('kitchenScale.cosori.unsupportedServing', {
                                defaultValue:
                                  'Default serving ({{unit}}) is not g/ml',
                                unit:
                                  dv?.serving_unit ??
                                  t('kitchenScale.cosori.unknownUnit', {
                                    defaultValue: 'unknown',
                                  }),
                              })
                        }
                        disabled={!supported}
                        onPress={() => handleAddFoodPreset(food)}
                      />
                    );
                  })}
                </SettingsRowGroup>
              )}
            </ScrollView>
          )}
        </View>
      </Modal>
    </>
  );
};

export default CosoriScaleToolsSection;
