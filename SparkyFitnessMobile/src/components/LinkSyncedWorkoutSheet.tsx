import {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Text, TouchableOpacity, View } from 'react-native';
import {
  BottomSheetModal,
  BottomSheetScrollView,
  BottomSheetTextInput,
} from '@gorhom/bottom-sheet';
import Toast from 'react-native-toast-message';
import { useCSSVariable } from 'uniwind';
import {
  CALORIE_LINK_RESOLUTIONS,
  defaultLinkSuppliesSeenFrom,
  defaultLinkResolution,
  isLoggedWorkoutSource,
  type CalorieLinkCandidate,
  type CalorieLinkResolution,
  type EnergyUnit,
} from '@workspace/shared';
import Button from './ui/Button';
import Icon from './Icon';
import LinkSuppliesPreview, { type LinkSupplies } from './LinkSuppliesPreview';
import {
  sheetContainer,
  useSheetBackdrop,
  useSheetEdgeInsets,
  useSheetHardwareBack,
} from './ui/sheetChrome';
import { parseDecimalInput } from '../utils/numericInput';
import {
  useCalorieLinkSuggestions,
  useClearCalorieLink,
  useSetCalorieLink,
} from '../hooks/useCalorieLink';
import { useEnergyUnit } from '../hooks/useEnergyUnit';
import { useEnergyInputText } from '../hooks/useEnergyInputText';
import { energyUnitLabel, formatEnergyNumber } from '../utils/energyUnit';

export interface LinkSyncedWorkoutSheetRef {
  present: () => void;
  dismiss: () => void;
}

interface LinkSyncedWorkoutSheetProps {
  /** The logged workout's entry, or any entry of its strength session. */
  entryId: string;
  entryDate: string;
  /**
   * Called after a link is saved (its resolution, and what each entry of the
   * workout now counts by entry id) or removed (null and no entries, so every
   * entry counts its own estimate again). `role` is the one stored on this
   * workout when two synced workouts are linked, which keeps the link
   * editable from here; null otherwise.
   */
  onLinkChange?: (
    resolution: CalorieLinkResolution | null,
    applied: Record<string, number | null>,
    role: 'primary' | null
  ) => void;
  /**
   * True while a link is being saved or removed, false once `onLinkChange` has
   * run or the save failed. The sheet can be swiped away in between.
   */
  onSavingChange?: (saving: boolean) => void;
}

const formatCalories = (value: number, energyUnit: EnergyUnit) =>
  formatEnergyNumber(value, energyUnit);

/**
 * Links a workout logged in the app to the same session synced from a watch or
 * health platform, so its calories count once (#2353). Both estimates are kept;
 * the person chooses which one the day counts. A synced workout whose time
 * window holds the session's set times is suggested, never linked on its own.
 */
const LinkSyncedWorkoutSheet = forwardRef<
  LinkSyncedWorkoutSheetRef,
  LinkSyncedWorkoutSheetProps
>(({ entryId, entryDate, onLinkChange, onSavingChange }, ref) => {
  const { t } = useTranslation();
  const energyUnit = useEnergyUnit();
  const bottomSheetRef = useRef<BottomSheetModal>(null);
  const { sheetStyle } = useSheetEdgeInsets();
  const [accentPrimary, surfaceBg, textMuted] = useCSSVariable([
    '--color-accent-primary',
    '--color-surface',
    '--color-text-muted',
  ]) as [string, string, string];

  const [open, setOpen] = useState(false);
  const { data, isLoading, isError } = useCalorieLinkSuggestions(entryId, open);
  const setLink = useSetCalorieLink(entryId, entryDate);
  const clearLink = useClearCalorieLink(entryId, entryDate);

  const [selectedId, setSelectedId] = useState('');
  const [resolution, setResolution] =
    useState<CalorieLinkResolution>('sparkyfitness');
  const [customText, setCustomText] = useState('');
  // Only what the person changed; the rest follows the defaults.
  const [chosen, setChosen] = useState<LinkSupplies>({});
  const customInput = useEnergyInputText(customText, setCustomText);

  useImperativeHandle(ref, () => ({
    present: () => bottomSheetRef.current?.present(),
    dismiss: () => bottomSheetRef.current?.dismiss(),
  }));

  // Start on the workout already linked, else the first that looks like the
  // same session; the person can always choose another.
  const [seededFrom, setSeededFrom] = useState<typeof data>(undefined);
  if (data && data !== seededFrom) {
    setSeededFrom(data);
    const best = data.candidates.find((c) => c.match !== null);
    setSelectedId(data.link?.synced_entry_id ?? best?.id ?? '');
    // A new link counts the watch; between two synced copies, this one.
    setResolution(
      data.link?.resolution ??
        defaultLinkResolution(
          data.anchor_synced === true,
          data.manual_total_calories,
          best?.calories_burned ?? 0
        )
    );
    setChosen({});
    setCustomText(
      data.link?.custom_calories === undefined
        ? ''
        : String(data.link.custom_calories)
    );
  }

  const selected = data?.candidates.find((c) => c.id === selectedId);
  const manual = data?.manual_total_calories ?? 0;
  const synced = selected?.calories_burned ?? 0;
  const preview = useMemo<Record<CalorieLinkResolution, string>>(
    () => ({
      sparkyfitness: formatCalories(manual, energyUnit),
      synced: formatCalories(synced, energyUnit),
      higher: formatCalories(Math.max(manual, synced), energyUnit),
      lower: formatCalories(Math.min(manual, synced), energyUnit),
      average: formatCalories((manual + synced) / 2, energyUnit),
      custom: '',
    }),
    [manual, synced, energyUnit]
  );
  const supplies = useMemo((): LinkSupplies => {
    if (!data?.details || !selected?.details) return {};
    const defaults = defaultLinkSuppliesSeenFrom(
      data.details,
      selected.details,
      data.anchor_synced === true && isLoggedWorkoutSource(selected.source)
    );
    const stored =
      data.link?.synced_entry_id === selected.id
        ? data.link.supplies
        : undefined;
    return {
      ...defaults,
      ...stored,
      ...chosen,
    };
  }, [data, selected, chosen]);
  const customValue = parseDecimalInput(customText);
  const canLink =
    !!selected &&
    (resolution !== 'custom' || (!isNaN(customValue) && customValue >= 0));
  const busy = setLink.isPending || clearLink.isPending;
  const replacesLink =
    !!data?.link?.synced_entry_id &&
    !!selected &&
    selected.id !== data.link.synced_entry_id;

  const handleLink = useCallback(async () => {
    if (!selected) return;
    onSavingChange?.(true);
    let result;
    try {
      result = await setLink.mutateAsync({
        synced_entry_id: selected.id,
        resolution,
        ...(Object.keys(supplies).length > 0 ? { supplies } : {}),
        ...(resolution === 'custom' ? { custom_calories: customValue } : {}),
      });
    } catch {
      Toast.show({
        type: 'error',
        text1: t('calorieLink.linkError', {
          defaultValue: 'Failed to link the workouts.',
        }),
      });
      onSavingChange?.(false);
      return;
    }
    // Picked from the synced side, the link is stored from the logged one.
    const mirrored =
      data?.anchor_synced && isLoggedWorkoutSource(selected.source)
        ? resolution === 'sparkyfitness'
          ? 'synced'
          : resolution === 'synced'
            ? 'sparkyfitness'
            : resolution
        : resolution;
    onLinkChange?.(
      mirrored,
      Object.fromEntries(
        result.applied.map((row) => [row.entry_id, row.calories_applied])
      ),
      data?.anchor_synced && !isLoggedWorkoutSource(selected.source)
        ? 'primary'
        : null
    );
    onSavingChange?.(false);
    bottomSheetRef.current?.dismiss();
  }, [
    data,
    selected,
    setLink,
    resolution,
    supplies,
    customValue,
    onLinkChange,
    onSavingChange,
    t,
  ]);

  const handleUnlink = useCallback(async () => {
    onSavingChange?.(true);
    try {
      await clearLink.mutateAsync();
    } catch {
      Toast.show({
        type: 'error',
        text1: t('calorieLink.unlinkError', {
          defaultValue: 'Failed to unlink the workouts.',
        }),
      });
      onSavingChange?.(false);
      return;
    }
    onLinkChange?.(null, {}, null);
    onSavingChange?.(false);
    bottomSheetRef.current?.dismiss();
  }, [clearLink, onLinkChange, onSavingChange, t]);

  const resolutionLabel = (option: CalorieLinkResolution) => {
    switch (option) {
      case 'sparkyfitness':
        return t('calorieLink.sparkyfitness', {
          defaultValue: 'This workout ({{value}})',
          value: preview.sparkyfitness,
        });
      case 'synced':
        return data?.anchor_synced
          ? t('calorieLink.otherWorkout', {
              defaultValue: 'The other workout ({{value}})',
              value: preview.synced,
            })
          : t('calorieLink.synced', {
              defaultValue: 'The synced workout ({{value}})',
              value: preview.synced,
            });
      case 'higher':
        return t('calorieLink.higher', {
          defaultValue: 'The higher of the two ({{value}})',
          value: preview.higher,
        });
      case 'lower':
        return t('calorieLink.lower', {
          defaultValue: 'The lower of the two ({{value}})',
          value: preview.lower,
        });
      case 'average':
        return t('calorieLink.average', {
          defaultValue: 'The average ({{value}})',
          value: preview.average,
        });
      case 'custom':
        return t('calorieLink.custom', { defaultValue: 'A custom total' });
    }
  };

  const renderCandidate = (candidate: CalorieLinkCandidate) => {
    const isSelected = candidate.id === selectedId;
    const details = [
      candidate.source,
      candidate.start_time,
      t('calorieLink.minutes', {
        defaultValue: '{{value}} min',
        value: Math.round(candidate.duration_minutes),
      }),
      t('calorieLink.caloriesWithUnit', {
        defaultValue: '{{value}} {{unit}}',
        value: formatCalories(candidate.calories_burned, energyUnit),
        unit: energyUnitLabel(energyUnit, t),
      }),
    ]
      .filter(Boolean)
      .join(' · ');
    return (
      <TouchableOpacity
        key={candidate.id}
        className="flex-row items-center py-3 border-b border-border-subtle"
        onPress={() => {
          setSelectedId(candidate.id);
          setChosen({});
          if (data && !data.link) {
            setResolution(
              defaultLinkResolution(
                data.anchor_synced === true,
                manual,
                candidate.calories_burned
              )
            );
          }
        }}
        activeOpacity={0.7}
        accessibilityRole="radio"
        accessibilityState={{ selected: isSelected }}
        accessibilityLabel={[
          candidate.name ||
            t('calorieLink.workoutFallback', { defaultValue: 'Workout' }),
          candidate.start_time,
          candidate.source,
        ]
          .filter(Boolean)
          .join(', ')}
        testID={`link-candidate-${candidate.id}`}
      >
        <View className="flex-1 pr-3">
          <Text className="text-base font-medium text-text-primary">
            {candidate.name ||
              t('calorieLink.workoutFallback', { defaultValue: 'Workout' })}
          </Text>
          <Text className="text-sm text-text-muted">{details}</Text>
          {candidate.match && (
            <Text className="text-xs font-semibold text-accent-primary mt-0.5">
              {candidate.match === 'sets_within'
                ? t('calorieLink.sameSession', {
                    defaultValue: 'Same session',
                  })
                : t('calorieLink.sameTime', {
                    defaultValue: 'Overlaps in time',
                  })}
            </Text>
          )}
        </View>
        {isSelected && (
          <Icon name="checkmark" size={20} color={accentPrimary} />
        )}
      </TouchableOpacity>
    );
  };

  // Open is set from both onAnimate and onChange (the library drops onAnimate
  // when the open finishes before it reaches JS) and cleared only in
  // onDismiss, so Android's hardware Back closes the sheet, not the screen.
  const handleAnimate = useCallback((_fromIndex: number, toIndex: number) => {
    if (toIndex >= 0) setOpen(true);
  }, []);
  const handleChange = useCallback((index: number) => {
    if (index >= 0) setOpen(true);
  }, []);
  const handleBack = useCallback(() => bottomSheetRef.current?.dismiss(), []);
  useSheetHardwareBack(open, handleBack);

  const renderBackdrop = useSheetBackdrop();

  return (
    <BottomSheetModal
      ref={bottomSheetRef}
      style={sheetStyle}
      snapPoints={['85%']}
      enableDynamicSizing={false}
      keyboardBehavior="interactive"
      keyboardBlurBehavior="restore"
      android_keyboardInputMode="adjustPan"
      containerComponent={sheetContainer}
      backdropComponent={renderBackdrop}
      backgroundStyle={{ backgroundColor: surfaceBg }}
      handleIndicatorStyle={{ backgroundColor: textMuted }}
      onAnimate={handleAnimate}
      onChange={handleChange}
      onDismiss={() => setOpen(false)}
    >
      <BottomSheetScrollView contentContainerClassName="px-6 pb-safe-or-8">
        <Text className="text-lg font-semibold text-text-primary text-center mb-2">
          {data?.anchor_synced
            ? t('calorieLink.titleSynced', {
                defaultValue: 'Link the same workout from another source',
              })
            : t('calorieLink.title', { defaultValue: 'Link a synced workout' })}
        </Text>
        <Text className="text-sm text-text-muted text-center mb-4">
          {data?.anchor_synced
            ? t('calorieLink.descriptionSynced', {
                defaultValue:
                  'If another app or device synced this workout too, link the two so its calories count once. Both estimates are kept.',
              })
            : t('calorieLink.description', {
                defaultValue:
                  'If a watch or health app recorded this session too, link the two so its calories count once. Both estimates are kept.',
              })}
        </Text>

        {isLoading && (
          <Text className="text-sm text-text-muted text-center">
            {t('calorieLink.loading', {
              defaultValue: 'Looking for synced workouts...',
            })}
          </Text>
        )}
        {isError && (
          <Text className="text-sm text-text-danger text-center">
            {t('calorieLink.loadError', {
              defaultValue: 'Could not load synced workouts.',
            })}
          </Text>
        )}
        {data && data.candidates.length === 0 && (
          <Text className="text-sm text-text-muted text-center">
            {data.anchor_synced
              ? t('calorieLink.noneSynced', {
                  defaultValue:
                    'No workouts from another source found for this day.',
                })
              : t('calorieLink.none', {
                  defaultValue: 'No synced workouts found for this day.',
                })}
          </Text>
        )}

        {data && data.candidates.length > 0 && (
          <>
            <View className="mb-4">{data.candidates.map(renderCandidate)}</View>

            {data.details && selected?.details && (
              <LinkSuppliesPreview
                mine={data.details}
                other={selected.details}
                otherName={selected.source}
                supplies={supplies}
                overlaps={selected.match !== null}
                onChange={(group, side) =>
                  setChosen((current) => ({ ...current, [group]: side }))
                }
              />
            )}

            <Text className="text-sm font-semibold text-text-secondary mb-1">
              {t('calorieLink.countHeading', {
                defaultValue: 'Count in the daily total',
              })}
            </Text>
            {CALORIE_LINK_RESOLUTIONS.map((option) => {
              const isSelected = option === resolution;
              return (
                <TouchableOpacity
                  key={option}
                  className="flex-row items-center justify-between py-3 border-b border-border-subtle"
                  onPress={() => setResolution(option)}
                  activeOpacity={0.7}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: isSelected }}
                  accessibilityLabel={resolutionLabel(option)}
                  testID={`link-resolution-${option}`}
                >
                  <Text className="text-base text-text-primary">
                    {resolutionLabel(option)}
                  </Text>
                  {isSelected && (
                    <Icon name="checkmark" size={20} color={accentPrimary} />
                  )}
                </TouchableOpacity>
              );
            })}
            {resolution === 'custom' && (
              <View className="py-3">
                <Text className="text-xs text-text-muted mb-1">
                  {t('calorieLink.customLabelWithUnit', {
                    defaultValue: 'Total for the session ({{unit}})',
                    unit: energyUnitLabel(energyUnit, t),
                  })}
                </Text>
                <BottomSheetTextInput
                  value={customInput.text}
                  onChangeText={customInput.onChangeText}
                  keyboardType="decimal-pad"
                  className="border border-border-subtle rounded-lg px-3 py-2.5 text-base text-text-primary"
                  accessibilityLabel={t('calorieLink.customLabelWithUnit', {
                    defaultValue: 'Total for the session ({{unit}})',
                    unit: energyUnitLabel(energyUnit, t),
                  })}
                  testID="link-custom-calories"
                />
              </View>
            )}

            {replacesLink && (
              <Text
                className="text-sm text-icon-danger mt-3"
                accessibilityRole="alert"
              >
                {t('calorieLink.replaceWarning', {
                  defaultValue:
                    'This replaces the current link. The workout linked now is shown and counted on its own again.',
                })}
              </Text>
            )}

            <View className="mt-4" style={{ gap: 8 }}>
              <Button
                variant="primary"
                onPress={handleLink}
                disabled={!canLink || busy}
                loading={setLink.isPending}
              >
                {t('calorieLink.link', { defaultValue: 'Link workouts' })}
              </Button>
            </View>
          </>
        )}
        {data?.link && (
          <View className="mt-4" style={{ gap: 8 }}>
            <Button
              variant="outline"
              onPress={handleUnlink}
              disabled={busy}
              loading={clearLink.isPending}
            >
              {t('calorieLink.unlink', { defaultValue: 'Unlink' })}
            </Button>
          </View>
        )}
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
});

LinkSyncedWorkoutSheet.displayName = 'LinkSyncedWorkoutSheet';

export default LinkSyncedWorkoutSheet;
