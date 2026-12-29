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
  Alert,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  type AccessibilityActionEvent,
} from 'react-native';
import { QueryClientContext } from '@tanstack/react-query';
import { GestureDetector } from 'react-native-gesture-handler';
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, {
  runOnJS,
  useAnimatedReaction,
  useDerivedValue,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import type { EnergyUnit } from '@workspace/shared';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import { useCSSVariable } from 'uniwind';

import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import Icon from '../components/Icon';
import SettingsRow, { SettingsRowGroup } from '../components/SettingsRow';
import { DeleteRowAction } from '../components/SwipeableDeleteRow';
import Button from '../components/ui/Button';
import {
  computeReorderTargetIndex,
  createReorderRowPanGesture,
  REORDER_ROW_HEIGHT,
  resetReorderDragPreview,
  useReorderRowGeometry,
  useReorderRowPreviewStyle,
} from '../components/WorkoutReorderList';
import { invalidateFoodCache } from '../hooks/invalidateFoodCache';
import { useEnergyUnit } from '../hooks/useEnergyUnit';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { formatLocalizedNumber, useAppLocale } from '../localization';
import { createFoodEntry } from '../services/api/foodEntriesApi';
import { fetchFoods, searchFoods } from '../services/api/foodsApi';
import { fetchMealTypes } from '../services/api/mealTypesApi';
import { fireSelectionHaptic } from '../services/haptics';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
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
  ScaleOfflineRecord,
  ScalePreset,
} from '../services/scale/ScaleDriver';
import { useScaleStore } from '../stores/scaleStore';
import type { FoodItem } from '../types/foods';
import type { MealType } from '../types/mealTypes';
import type { RootStackScreenProps } from '../types/navigation';
import { energyUnitLabel, formatEnergyNumber } from '../utils/energyUnit';

type ConnectedHandle = Extract<ConnectOutcome, { kind: 'connected' }>;

const PRESET_ROW_HEIGHT = REORDER_ROW_HEIGHT;

type CosoriScaleManageScreenProps = RootStackScreenProps<'CosoriScaleManage'>;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function presetSignature(preset: ScalePreset): string {
  const { calories100g, protein100g, carbs100g, fat100g } = preset.profile;
  return `${preset.name}|${Math.round(calories100g)}|${Math.round(protein100g)}|${Math.round(carbs100g)}|${Math.round(fat100g)}`;
}

type LoadState = 'idle' | 'loading' | 'loaded' | 'error';

const EMPTY_KEYS: string[] = [];

interface ScalePresetRowProps {
  preset: ScalePreset;
  index: number;
  totalRows: number;
  disabled: boolean;
  textMuted: string;
  energyUnit: EnergyUnit;
  activeDragIndex: SharedValue<number>;
  panY: SharedValue<number>;
  committingTranslate: SharedValue<number>;
  targetIndex: SharedValue<number>;
  strides: number[];
  onMove: (fromIndex: number, toIndex: number) => void;
  onRemove: (index: number) => void;
}

const ScalePresetRow: React.FC<ScalePresetRowProps> = ({
  preset,
  index,
  totalRows,
  disabled,
  textMuted,
  energyUnit,
  activeDragIndex,
  panY,
  committingTranslate,
  targetIndex,
  strides,
  onMove,
  onRemove,
}) => {
  const { t } = useTranslation();
  const swipeableRef = useRef<SwipeableMethods | null>(null);

  const dragGesture = createReorderRowPanGesture({
    index,
    activeDragIndex,
    panY,
    committingTranslate,
    targetIndex,
    onMove,
  });

  const previewStyle = useReorderRowPreviewStyle(
    index,
    activeDragIndex,
    panY,
    committingTranslate,
    targetIndex,
    strides
  );

  const handleDeletePress = () => {
    Alert.alert(
      t('common.deleteItemTitle', {
        defaultValue: 'Delete {{title}}?',
        title: preset.name,
      }),
      undefined,
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
          onPress: () => swipeableRef.current?.close(),
        },
        {
          text: t('common.delete', { defaultValue: 'Delete' }),
          style: 'destructive',
          onPress: () => {
            swipeableRef.current?.close();
            onRemove(index);
          },
        },
      ],
      { cancelable: true, onDismiss: () => swipeableRef.current?.close() }
    );
  };

  const handleLongPress = () => {
    Alert.alert(preset.name, undefined, [
      {
        text: t('common.delete', { defaultValue: 'Delete' }),
        style: 'destructive',
        onPress: () => onRemove(index),
      },
      {
        text: t('common.cancel', { defaultValue: 'Cancel' }),
        style: 'cancel',
      },
    ]);
  };

  const handleAccessibilityAction = (event: AccessibilityActionEvent) => {
    if (disabled) return;
    if (event.nativeEvent.actionName === 'increment') {
      const next = Math.min(index + 1, totalRows - 1);
      if (next !== index) onMove(index, next);
      return;
    }
    if (event.nativeEvent.actionName === 'decrement') {
      const next = Math.max(index - 1, 0);
      if (next !== index) onMove(index, next);
    }
  };

  const renderRightActions = () => (
    <DeleteRowAction
      disabled={disabled}
      onPress={handleDeletePress}
      accessibilityLabel={t('kitchenScale.cosori.removeA11y', {
        defaultValue: 'Remove {{name}}',
        name: preset.name,
      })}
    />
  );

  const isLast = index === totalRows - 1;

  return (
    <Animated.View
      testID={`cosori-preset-row-${index}`}
      style={[previewStyle, { height: PRESET_ROW_HEIGHT }]}
      className={`bg-surface ${isLast ? '' : 'border-b border-border-subtle'}`}
    >
      <ReanimatedSwipeable
        ref={swipeableRef}
        enabled={!disabled}
        renderRightActions={renderRightActions}
        overshootRight={false}
        rightThreshold={40}
      >
        <View
          className="flex-row items-center bg-surface pl-4"
          style={{ height: isLast ? PRESET_ROW_HEIGHT : PRESET_ROW_HEIGHT - 1 }}
        >
          <Pressable
            disabled={disabled}
            onLongPress={handleLongPress}
            className="flex-1 flex-row items-center py-2 pr-2"
          >
            <View className="w-7 h-7 rounded-full bg-raised items-center justify-center mr-3">
              <Text className="text-xs font-semibold text-text-secondary">
                {formatLocalizedNumber(preset.slotId)}
              </Text>
            </View>
            <View className="flex-1">
              <Text
                className="text-base text-text-primary font-medium"
                numberOfLines={1}
              >
                {preset.name}
              </Text>
              <Text
                className="text-xs text-text-secondary mt-0.5"
                numberOfLines={1}
              >
                {t('kitchenScale.cosori.macroPer100gEnergy', {
                  defaultValue:
                    '{{energy}} {{energyUnit}} · P {{protein}}g · C {{carbs}}g · F {{fat}}g / 100g',
                  energy: formatEnergyNumber(
                    preset.profile.calories100g,
                    energyUnit
                  ),
                  energyUnit: energyUnitLabel(energyUnit, t),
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
          </Pressable>
          <GestureDetector gesture={dragGesture}>
            <View
              testID={`cosori-preset-handle-${index}`}
              className="px-4 h-full justify-center"
              accessibilityRole="adjustable"
              accessibilityLabel={t('kitchenScale.cosori.reorderA11y', {
                defaultValue: 'Reorder {{name}}',
                name: preset.name,
              })}
              accessibilityHint={t('kitchenScale.cosori.reorderHint', {
                defaultValue: 'Hold and drag to reorder',
              })}
              accessibilityActions={[
                {
                  name: 'decrement',
                  label: t('kitchenScale.cosori.moveUpA11y', {
                    defaultValue: 'Move {{name}} up',
                    name: preset.name,
                  }),
                },
                {
                  name: 'increment',
                  label: t('kitchenScale.cosori.moveDownA11y', {
                    defaultValue: 'Move {{name}} down',
                    name: preset.name,
                  }),
                },
              ]}
              onAccessibilityAction={handleAccessibilityAction}
            >
              <Icon name="reorder-handle" size={20} color={textMuted} />
            </View>
          </GestureDetector>
        </View>
      </ReanimatedSwipeable>
    </Animated.View>
  );
};

const CosoriScaleManageScreen: React.FC<CosoriScaleManageScreenProps> = ({
  navigation,
}) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const appLocale = useAppLocale();
  const energyUnit = useEnergyUnit();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const usesNativeHeader = useNativeIOSHeadersActive();
  const [textMuted] = useCSSVariable(['--color-text-muted']) as [string];
  const queryClient = useContext(QueryClientContext);
  const paired = useScaleStore((state) => state.paired);
  const deviceId = paired?.deviceId ?? '';
  const syncedOfflineKeys = useScaleStore((state) =>
    deviceId
      ? (state.offlineHistoryByDevice[deviceId]?.syncedKeys ?? EMPTY_KEYS)
      : EMPTY_KEYS
  );
  const markOfflineRecordsSynced = useScaleStore(
    (state) => state.markOfflineRecordsSynced
  );
  const clearOfflineSyncHistory = useScaleStore(
    (state) => state.clearOfflineSyncHistory
  );
  const getOrCreateOfflineClientId = useScaleStore(
    (state) => state.getOrCreateOfflineClientId
  );

  const connectionRef = useRef<ConnectedHandle | null>(null);
  const mountedRef = useRef(true);
  const autoConnectedRef = useRef(false);
  const busyRef = useRef(false);

  const header = useScreenHeader({
    title:
      paired?.name ??
      t('kitchenScale.cosori.manageTitle', { defaultValue: 'Manage scale' }),
    left: { kind: 'back' },
  });

  useEffect(() => {
    if (!paired) {
      navigation.goBack();
    }
  }, [navigation, paired]);

  const [connState, setConnState] = useState<
    'idle' | 'connecting' | 'connected' | 'error'
  >('idle');
  const [connError, setConnError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [presets, setPresets] = useState<ScalePreset[]>([]);
  const [presetsState, setPresetsState] = useState<LoadState>('idle');
  const [offlineRecords, setOfflineRecords] = useState<ScaleOfflineRecord[]>(
    []
  );
  const [historyState, setHistoryState] = useState<LoadState>('idle');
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
      return date.toLocaleString(appLocale, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    },
    [appLocale, t]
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
    setPresetsState('loading');
    setHistoryState('loading');
    const [presetsRes, historyRes, mealsRes, foodsRes] =
      await Promise.allSettled([
        handle.queryPresets
          ? handle.queryPresets()
          : Promise.reject(new Error('Presets not supported')),
        handle.queryOfflineHistory
          ? handle.queryOfflineHistory(0)
          : Promise.reject(new Error('Offline history not supported')),
        fetchMealTypes(),
        fetchFoods(),
      ]);
    if (!mountedRef.current) return;

    if (presetsRes.status === 'fulfilled') {
      setPresets(presetsRes.value);
      setPresetsState('loaded');
    } else {
      setPresetsState('error');
    }
    if (historyRes.status === 'fulfilled') {
      setOfflineRecords(historyRes.value);
      setHistoryState('loaded');
    } else {
      setHistoryState('error');
    }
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
    if (!paired || busyRef.current) return;
    setConnError(null);
    if (connectionRef.current) {
      busyRef.current = true;
      setBusy(true);
      try {
        await loadDataFromHandle(connectionRef.current);
      } finally {
        busyRef.current = false;
        if (mountedRef.current) setBusy(false);
      }
      return;
    }

    setConnState('connecting');
    try {
      const outcome = await connectPairedScale(paired, (event) => {
        if (event.kind === 'disconnected' && mountedRef.current) {
          const active = connectionRef.current;
          connectionRef.current = null;
          if (active) {
            void active.close().catch(() => undefined);
          }
          setConnState('idle');
          setPresetsState('idle');
          setHistoryState('idle');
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
      busyRef.current = true;
      setBusy(true);
      try {
        await loadDataFromHandle(outcome);
      } finally {
        busyRef.current = false;
        if (mountedRef.current) setBusy(false);
      }
    } catch (error) {
      if (!mountedRef.current) return;
      setConnState('error');
      setConnError(errorText(error));
    }
  }, [loadDataFromHandle, paired, t]);

  const handleDisconnect = useCallback(async () => {
    await closeConnection();
    if (mountedRef.current) {
      setConnState('idle');
      setPresetsState('idle');
      setHistoryState('idle');
    }
  }, [closeConnection]);

  useEffect(() => {
    if (autoConnectedRef.current || !paired) return;
    autoConnectedRef.current = true;
    void handleConnectOrRefresh();
  }, [handleConnectOrRefresh, paired]);

  const { strides, offsets } = useReorderRowGeometry(
    presets.length,
    PRESET_ROW_HEIGHT
  );
  const activeDragIndex = useSharedValue(-1);
  const panY = useSharedValue(0);
  const committingTranslate = useSharedValue(0);
  const targetIndex = useDerivedValue(() =>
    activeDragIndex.value < 0
      ? -1
      : computeReorderTargetIndex(
          strides,
          offsets,
          activeDragIndex.value,
          panY.value
        )
  );
  const pendingDragResetRef = useRef(false);

  useAnimatedReaction(
    () => targetIndex.value,
    (curr, prev) => {
      if (
        activeDragIndex.value >= 0 &&
        curr >= 0 &&
        prev != null &&
        curr !== prev
      ) {
        runOnJS(fireSelectionHaptic)();
      }
    }
  );

  useEffect(() => {
    if (!pendingDragResetRef.current) return;
    pendingDragResetRef.current = false;
    resetReorderDragPreview(activeDragIndex, panY, committingTranslate);
  }, [presets, activeDragIndex, panY, committingTranslate]);

  const presetKeys = useMemo(() => {
    const seen = new Map<string, number>();
    return presets.map((preset) => {
      const sig = presetSignature(preset);
      const count = seen.get(sig) ?? 0;
      seen.set(sig, count + 1);
      return `${sig}#${count}`;
    });
  }, [presets]);

  const savePresets = useCallback(
    async (nextPresets: ScalePreset[], rollbackPresets?: ScalePreset[]) => {
      const handle = connectionRef.current;
      if (!handle?.setPresets || presetsState !== 'loaded') {
        if (rollbackPresets && mountedRef.current) {
          setPresets(rollbackPresets);
        }
        return;
      }
      busyRef.current = true;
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
        if (rollbackPresets && mountedRef.current) {
          setPresets(rollbackPresets);
        }
        Toast.show({
          type: 'error',
          text1: t('kitchenScale.cosori.presetsSaveFailed', {
            defaultValue: 'Failed to save presets',
          }),
          text2: errorText(error),
        });
      } finally {
        busyRef.current = false;
        if (mountedRef.current) setBusy(false);
      }
    },
    [presetsState, t]
  );

  const handleReorderPreset = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (
        busyRef.current ||
        presetsState !== 'loaded' ||
        fromIndex === toIndex ||
        fromIndex < 0 ||
        fromIndex >= presets.length ||
        toIndex < 0 ||
        toIndex >= presets.length
      ) {
        resetReorderDragPreview(activeDragIndex, panY, committingTranslate);
        return;
      }
      const next = [...presets];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      const reordered = next.map((preset, idx) => ({
        ...preset,
        slotId: idx + 1,
      }));
      pendingDragResetRef.current = true;
      setPresets(reordered);
      void savePresets(reordered, presets);
    },
    [
      presetsState,
      presets,
      activeDragIndex,
      panY,
      committingTranslate,
      savePresets,
    ]
  );

  const handleRemovePreset = useCallback(
    (index: number) => {
      if (busyRef.current || presetsState !== 'loaded') return;
      const next = presets
        .filter((_, idx) => idx !== index)
        .map((preset, idx) => ({
          ...preset,
          slotId: idx + 1,
        }));
      void savePresets(next, presets);
    },
    [presetsState, presets, savePresets]
  );

  const handleAddFoodPreset = useCallback(
    (food: FoodItem) => {
      if (busyRef.current || presetsState !== 'loaded') return;
      const preset = foodItemToScalePreset(food, presets.length + 1);
      if (!preset) {
        Toast.show({
          type: 'error',
          text1: t('kitchenScale.cosori.cannotAddTitle', {
            defaultValue: 'Cannot add to scale',
          }),
          text2: t('kitchenScale.cosori.cannotAddBody', {
            defaultValue:
              'Choose a food whose default serving is a weight unit (g, oz, lb).',
          }),
        });
        return;
      }
      setPickerOpen(false);
      setSearchQuery('');
      setSearchResults([]);
      void savePresets([...presets, preset]);
    },
    [presetsState, presets, savePresets, t]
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
      if (!deviceId || busyRef.current) return;
      busyRef.current = true;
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
        const clientId = getOrCreateOfflineClientId(deviceId, record.key);
        const payload = buildOfflineFoodEntryPayload(
          record,
          mealTypeId,
          matched,
          clientId
        );
        await createFoodEntry(payload);
        markOfflineRecordsSynced(deviceId, [record.key], record.timestamp);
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
        busyRef.current = false;
        if (mountedRef.current) setBusy(false);
      }
    },
    [
      deviceId,
      ensureMealTypes,
      findMatchingFood,
      getOrCreateOfflineClientId,
      markOfflineRecordsSynced,
      queryClient,
      t,
    ]
  );

  const handleImportAllOffline = useCallback(async () => {
    if (!deviceId || unsyncedRecords.length === 0 || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    let importedCount = 0;
    try {
      const mts = await ensureMealTypes();
      if (mts.length === 0) {
        throw new Error(
          t('kitchenScale.cosori.noMealTypesError', {
            defaultValue: 'No meal types available in SparkyFitness.',
          })
        );
      }
      for (const rec of unsyncedRecords) {
        const mealTypeId = inferMealTypeId(rec.timestamp, mts);
        if (!mealTypeId) continue;
        const clientId = getOrCreateOfflineClientId(deviceId, rec.key);
        const payload = buildOfflineFoodEntryPayload(
          rec,
          mealTypeId,
          findMatchingFood(rec.name),
          clientId
        );
        await createFoodEntry(payload);
        markOfflineRecordsSynced(deviceId, [rec.key], rec.timestamp);
        if (queryClient) invalidateFoodCache(queryClient, payload.entry_date);
        importedCount += 1;
      }
      if (importedCount > 0) {
        Toast.show({
          type: 'success',
          text1: t('kitchenScale.cosori.importedCount', {
            count: importedCount,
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
        text2:
          importedCount > 0
            ? `${t('kitchenScale.cosori.importedCount', {
                count: importedCount,
                defaultValue: 'Imported {{count}} weighings',
                defaultValue_one: 'Imported {{count}} weighing',
                defaultValue_other: 'Imported {{count}} weighings',
              })} — ${errorText(error)}`
            : errorText(error),
      });
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }, [
    deviceId,
    ensureMealTypes,
    findMatchingFood,
    getOrCreateOfflineClientId,
    markOfflineRecordsSynced,
    queryClient,
    t,
    unsyncedRecords,
  ]);

  const pickerFoods = searchQuery.trim() ? searchResults : libraryFoods;

  if (!paired) {
    return null;
  }

  const presetsLabel = t('kitchenScale.cosori.presetsCount', {
    count: presets.length,
    defaultValue: '{{count}} presets',
    defaultValue_one: '{{count}} preset',
    defaultValue_other: '{{count}} presets',
  });
  const weighingsLabel = t('kitchenScale.cosori.newWeighingsCount', {
    count: unsyncedRecords.length,
    defaultValue: '{{count}} new offline weighings',
    defaultValue_one: '{{count}} new offline weighing',
    defaultValue_other: '{{count}} new offline weighings',
  });
  const connectedSubtitle =
    presetsState === 'loading' || historyState === 'loading'
      ? t('kitchenScale.cosori.loadingData', {
          defaultValue: 'Loading presets & history…',
        })
      : t('kitchenScale.cosori.connectedSummary', {
          defaultValue: '{{presets}} · {{weighings}} · Tap to refresh',
          presets: presetsLabel,
          weighings: weighingsLabel,
        });
  const presetWritesDisabled = busy || presetsState !== 'loaded';

  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 80 + activeWorkoutBarPadding,
        }}
        contentInsetAdjustmentBehavior={
          usesNativeHeader ? 'automatic' : 'never'
        }
      >
        <SettingsRowGroup>
          <SettingsRow
            icon="scale"
            title={paired.name}
            subtitle={
              connError ??
              (connState === 'connecting'
                ? t('kitchenScale.cosori.connectingTitle', {
                    defaultValue: 'Connecting to scale…',
                  })
                : connState === 'connected'
                  ? connectedSubtitle
                  : t('kitchenScale.cosori.connectHint', {
                      defaultValue:
                        'Wake your scale and connect to manage presets & history.',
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
              ) : (
                <Button
                  variant="secondary"
                  className="px-3 py-1.5"
                  onPress={() => {
                    void handleConnectOrRefresh();
                  }}
                >
                  {t('kitchenScale.cosori.connect', {
                    defaultValue: 'Connect',
                  })}
                </Button>
              )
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
                  'Hold and drag to reorder, or swipe left to remove.',
              })}
            >
              {presetsState === 'error' ? (
                <SettingsRow
                  title={t('kitchenScale.cosori.presetsLoadErrorTitle', {
                    defaultValue: 'Could not load presets',
                  })}
                  subtitle={t('kitchenScale.cosori.presetsLoadErrorSubtitle', {
                    defaultValue: 'Tap above to refresh from your scale.',
                  })}
                />
              ) : presetsState !== 'loaded' ? (
                <SettingsRow
                  title={t('kitchenScale.cosori.loadingData', {
                    defaultValue: 'Loading presets & history…',
                  })}
                />
              ) : presets.length === 0 ? (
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
                <View>
                  {presets.map((preset, index) => (
                    <ScalePresetRow
                      key={presetKeys[index]}
                      preset={preset}
                      index={index}
                      totalRows={presets.length}
                      disabled={presetWritesDisabled}
                      textMuted={textMuted}
                      energyUnit={energyUnit}
                      activeDragIndex={activeDragIndex}
                      panY={panY}
                      committingTranslate={committingTranslate}
                      targetIndex={targetIndex}
                      strides={strides}
                      onMove={handleReorderPreset}
                      onRemove={handleRemovePreset}
                    />
                  ))}
                </View>
              )}
              <SettingsRow
                icon="add-circle"
                title={t('kitchenScale.cosori.addFoodTitle', {
                  defaultValue: 'Add food to scale',
                })}
                subtitle={t('kitchenScale.cosori.addFoodSubtitle', {
                  defaultValue:
                    'Search or pick from your recent SparkyFitness foods.',
                })}
                disabled={presetWritesDisabled}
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
              {historyState === 'error' ? (
                <SettingsRow
                  title={t('kitchenScale.cosori.historyLoadErrorTitle', {
                    defaultValue: 'Could not load offline weighings',
                  })}
                  subtitle={t('kitchenScale.cosori.historyLoadErrorSubtitle', {
                    defaultValue: 'Tap above to refresh from your scale.',
                  })}
                />
              ) : historyState !== 'loaded' ? (
                <SettingsRow
                  title={t('kitchenScale.cosori.loadingData', {
                    defaultValue: 'Loading presets & history…',
                  })}
                />
              ) : unsyncedRecords.length === 0 ? (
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
                              {t('kitchenScale.cosori.macroTotalEnergy', {
                                defaultValue:
                                  '{{energy}} {{energyUnit}} · P {{protein}}g · C {{carbs}}g · F {{fat}}g',
                                energy: formatEnergyNumber(
                                  rec.caloriesKcal,
                                  energyUnit
                                ),
                                energyUnit: energyUnitLabel(energyUnit, t),
                                protein: formatLocalizedNumber(
                                  Math.round(rec.proteinG)
                                ),
                                carbs: formatLocalizedNumber(
                                  Math.round(rec.carbsG)
                                ),
                                fat: formatLocalizedNumber(
                                  Math.round(rec.fatG)
                                ),
                              })}
                            </Text>
                            <Text className="text-xs text-text-muted mt-0.5">
                              {t('kitchenScale.cosori.timestampMeal', {
                                defaultValue: '{{timestamp}} → {{meal}}',
                                timestamp: formatOfflineTimestamp(
                                  rec.timestamp
                                ),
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
                                  deviceId,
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
                    clearOfflineSyncHistory(deviceId);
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
      </ScrollView>

      <Modal
        visible={pickerOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setPickerOpen(false)}
      >
        <SafeAreaView
          edges={['top', 'bottom']}
          className="flex-1 bg-background"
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
                            ? t('kitchenScale.cosori.servingEnergySummary', {
                                defaultValue:
                                  '{{energy}} {{energyUnit}} per {{size}}{{unit}}',
                                energy: formatEnergyNumber(
                                  dv.calories || 0,
                                  energyUnit
                                ),
                                energyUnit: energyUnitLabel(energyUnit, t),
                                size: formatLocalizedNumber(dv.serving_size),
                                unit: dv.serving_unit,
                              })
                            : t('kitchenScale.cosori.unsupportedServing', {
                                defaultValue:
                                  'Default serving ({{unit}}) is not a weight unit',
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
        </SafeAreaView>
      </Modal>
    </View>
  );
};

export default CosoriScaleManageScreen;
