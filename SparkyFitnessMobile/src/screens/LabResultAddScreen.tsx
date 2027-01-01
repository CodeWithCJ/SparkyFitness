import React, { useEffect, useRef, useState } from 'react';
import {
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import Toast from 'react-native-toast-message';
import {
  LAB_MARKER_PRESETS,
  hasSexSpecificRange,
  labPrefillUnitKey,
  resolveLabMarkerAlias,
  type LabMarkerPreset,
} from '@workspace/shared';
import CalendarSheet, {
  type CalendarSheetRef,
} from '../components/CalendarSheet';
import { FooterSaveBar } from '../components/FormScreenChrome';
import LabMarkerSearch from '../components/labs/LabMarkerSearch';
import LabFastingPicker from '../components/labs/LabFastingPicker';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import {
  useLabMarkers,
  useLabMarkerAliases,
  useSaveLabResult,
} from '../hooks/useLabResults';
import { useProfile } from '../hooks/useProfile';
import {
  formatDateLabel,
  getDateRelationToToday,
  getTodayDate,
} from '../utils/dateUtils';
import { useLabMarkerLabels } from '../utils/labMarkerLabels';
import {
  dropStalePrefilledRange,
  effectiveLabRange,
  type LabFormPrefill,
  labMarkerQueryFromId,
  labPresetDefaults,
  labPresetName,
  labSexFromGender,
  parseLabValue,
  parseRangeBound,
  sameLabUnit,
  type LabMarker,
} from '../utils/labResults';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'LabResultAdd'>;

const INPUT_CLASS =
  'bg-surface border border-border rounded-xl px-3.5 py-2.5 text-sm text-text-primary';

/** A chosen marker: a built-in one, one of the user's own, or a new custom one. */
type Selection =
  | { kind: 'builtin'; key: string }
  | { kind: 'custom'; id: string }
  | { kind: 'new'; name: string };

const rangeText = (bound: number | null) =>
  bound !== null ? String(bound) : '';

/** A printed range with no unit belongs only to its original result. */
const startingValues = (marker: LabMarker) => {
  const unit = marker.latest?.unit ?? marker.unit;
  return unit.trim()
    ? { unit, ...effectiveLabRange(marker.latest, marker) }
    : { unit: '', low: null, high: null };
};

const LabResultAddScreen: React.FC<Props> = ({ navigation, route }) => {
  const { t, i18n } = useTranslation();
  const usesNativeHeader = useNativeIOSHeadersActive();
  const [textMuted] = useCSSVariable(['--color-text-muted']) as [string];
  const dateLocale = i18n.language.startsWith('pl') ? 'pl-PL' : 'en-US';
  const calendarRef = useRef<CalendarSheetRef>(null);
  const { isEnabled } = useMobileFeatures();
  const featureOn = isEnabled('labResults');
  // A screen reached after the feature was turned off (an old navigation
  // state or link) closes instead of letting results be added.
  useEffect(() => {
    if (!featureOn) navigation.goBack();
  }, [featureOn, navigation]);

  const {
    markers,
    isLoading: markersLoading,
    isError: markersError,
    refetch: refetchMarkers,
    labels: namedLabels,
  } = useLabMarkers();
  const catalogLabels = useLabMarkerLabels();
  const labels = namedLabels ?? catalogLabels;
  const save = useSaveLabResult();
  const { profile, isLoading: profileLoading } = useProfile();
  const sex = labSexFromGender(profile?.gender);

  const presetMarkerId = route.params?.marker;
  const presetQuery = presetMarkerId
    ? labMarkerQueryFromId(presetMarkerId)
    : null;
  const [selection, setSelection] = useState<Selection | null>(
    presetQuery
      ? 'markerKey' in presetQuery
        ? { kind: 'builtin', key: presetQuery.markerKey }
        : { kind: 'custom', id: presetQuery.markerId }
      : null
  );
  const [unit, setUnit] = useState('');
  const [lowText, setLowText] = useState('');
  const [highText, setHighText] = useState('');
  const [valueText, setValueText] = useState('');
  const [date, setDate] = useState(getTodayDate());
  const [notes, setNotes] = useState('');
  const [fasting, setFasting] = useState<boolean | null>(null);

  const preset: LabMarkerPreset | undefined =
    selection?.kind === 'builtin'
      ? LAB_MARKER_PRESETS.find((p) => p.key === selection.key)
      : undefined;
  const customMarker =
    selection?.kind === 'custom'
      ? markers.find((m) => m.markerId === selection.id)
      : undefined;

  // What the form filled in last, so a range left over from another unit can
  // be told apart from one the person typed.
  const [prefill, setPrefill] = useState<LabFormPrefill | null>(null);

  const applyDefaults = (next: {
    unit: string;
    low: number | null;
    high: number | null;
  }) => {
    const filled = {
      unit: next.unit,
      low: rangeText(next.low),
      high: rangeText(next.high),
    };
    setPrefill(filled);
    setUnit(filled.unit);
    setLowText(filled.low);
    setHighText(filled.high);
  };

  // Changing the unit of a range the form filled in invalidates that range.
  const aliases = useLabMarkerAliases();
  const sourceKey = selection?.kind === 'builtin' ? selection.key : null;
  const alias = resolveLabMarkerAlias(aliases.data ?? [], null, sourceKey);
  const destinationKey = alias ? alias.marker_key : sourceKey;
  const rangeKey = labPrefillUnitKey(
    sourceKey,
    aliases.isSuccess ? destinationKey : null
  );
  const settledRange = dropStalePrefilledRange(
    { unit, low: lowText, high: highText },
    prefill,
    rangeKey
  );
  // Undoing an edit in the original unit restores the prefill. An edit in
  // an incompatible unit starts a new range, even if the numbers match.
  const editRange = (low: string, high: string) => {
    if (prefill && !sameLabUnit(unit, prefill.unit, rangeKey)) {
      setPrefill(null);
    }
    setLowText(low);
    setHighText(high);
  };

  // The form is filled in from the marker's latest result and the profile's
  // sex, neither of which is known until the markers and the profile have
  // loaded. A marker chosen before then is remembered and filled in on arrival
  // rather than from the bare preset.
  // A failed load is no different from a slow one for this purpose: the
  // saved results are missing, so the form must not fall back to the preset.
  const dataLoading = markersLoading || profileLoading || markersError;
  const pendingFill = useRef<Extract<
    Selection,
    { kind: 'builtin' | 'custom' }
  > | null>(null);

  const fillBuiltin = (chosen: LabMarkerPreset) => {
    const earlier = markers.find((m) => m.markerKey === chosen.key);
    if (earlier?.latest) {
      applyDefaults(startingValues(earlier));
      return;
    }
    const defaults = labPresetDefaults(chosen, sex);
    applyDefaults({
      unit: defaults.unit,
      low: defaults.ref_range_low,
      high: defaults.ref_range_high,
    });
  };

  const fillCustom = (chosen: LabMarker) => {
    applyDefaults(startingValues(chosen));
  };

  const chooseBuiltin = (chosen: LabMarkerPreset) => {
    const next = { kind: 'builtin', key: chosen.key } as const;
    setSelection(next);
    if (dataLoading) {
      pendingFill.current = next;
      return;
    }
    pendingFill.current = null;
    fillBuiltin(chosen);
  };

  const chooseCustom = (chosen: LabMarker) => {
    if (chosen.markerId === null) return;
    const next = { kind: 'custom', id: chosen.markerId } as const;
    setSelection(next);
    if (dataLoading) {
      pendingFill.current = next;
      return;
    }
    pendingFill.current = null;
    fillCustom(chosen);
  };

  // Opened for a marker (from its detail screen): choose it once it is known.
  const prefilled = useRef(false);
  useEffect(() => {
    if (dataLoading) return;

    // A marker picked while loading: fill it in now the data is here.
    const pending = pendingFill.current;
    if (pending) {
      pendingFill.current = null;
      // Only if the person is still on that marker: Change or a new marker
      // made meanwhile must not get its unit and range.
      const stillSelected =
        pending.kind === 'builtin'
          ? selection?.kind === 'builtin' && selection.key === pending.key
          : selection?.kind === 'custom' && selection.id === pending.id;
      if (!stillSelected) {
        // nothing to fill in
      } else if (pending.kind === 'builtin') {
        const found = LAB_MARKER_PRESETS.find((p) => p.key === pending.key);
        if (found) fillBuiltin(found);
      } else if (pending.kind === 'custom') {
        const found = markers.find((m) => m.markerId === pending.id);
        if (found) fillCustom(found);
      }
    }

    if (prefilled.current || !presetQuery) return;
    if ('markerKey' in presetQuery) {
      const found = LAB_MARKER_PRESETS.find(
        (p) => p.key === presetQuery.markerKey
      );
      if (found) {
        prefilled.current = true;
        chooseBuiltin(found);
      }
    } else {
      const found = markers.find((m) => m.markerId === presetQuery.markerId);
      if (found) {
        prefilled.current = true;
        chooseCustom(found);
      }
    }
    // The fill helpers only set state from `markers` and `sex`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [markers, sex, dataLoading]);

  const isNew = selection?.kind === 'new';
  const sexSpecificHint = preset !== undefined && hasSexSpecificRange(preset);

  const markerTitle =
    selection?.kind === 'builtin'
      ? preset
        ? labPresetName(preset, labels)
        : ''
      : selection?.kind === 'custom'
        ? (customMarker?.name ?? '')
        : selection?.kind === 'new'
          ? selection.name
          : '';

  // A custom marker can read below zero (a T-score, base excess), and the
  // decimal pad has no minus key on iOS.
  const numberKeyboard =
    selection?.kind === 'builtin' ? 'decimal-pad' : 'numbers-and-punctuation';

  const value = parseLabValue(valueText);
  const low = parseRangeBound(settledRange.low);
  const high = parseRangeBound(settledRange.high);
  const rangeValid =
    low.ok &&
    high.ok &&
    (low.value === null || high.value === null || low.value <= high.value);
  const dateValid = getDateRelationToToday(date) !== 'future';
  const markerKnown =
    selection?.kind === 'builtin'
      ? preset !== undefined
      : selection?.kind === 'custom'
        ? customMarker !== undefined
        : selection !== null;
  // A marker picked before the data loaded (or when it failed to load) has no
  // unit or range yet: saving then would store the result under the wrong or
  // a blank unit.
  const fillPending =
    dataLoading &&
    (selection?.kind === 'builtin' || selection?.kind === 'custom');
  const canSave =
    markerKnown &&
    !fillPending &&
    value !== null &&
    dateValid &&
    rangeValid &&
    (!isNew || unit.trim() !== '') &&
    !save.isPending;

  const handleSave = async () => {
    if (!canSave || selection === null || value === null) return;
    try {
      await save.mutateAsync({
        target:
          selection.kind === 'builtin'
            ? { markerKey: selection.key }
            : selection.kind === 'custom'
              ? { markerId: selection.id }
              : { newMarkerName: selection.name },
        value,
        unit: unit.trim(),
        ref_range_low: low.ok ? low.value : null,
        ref_range_high: high.ok ? high.value : null,
        date,
        notes,
        fasting,
      });
      if (navigation.isFocused()) navigation.goBack();
    } catch {
      Toast.show({
        type: 'error',
        text1: t('labs.saveFailed', {
          defaultValue: 'Could not save the lab result',
        }),
      });
    }
  };

  const header = useScreenHeader({
    title: t('screens.labResultAdd', { defaultValue: 'Add lab result' }),
    left: {
      kind: 'dismiss',
      onPress: () => navigation.goBack(),
      accessibilityLabel: t('common.cancel', { defaultValue: 'Cancel' }),
    },
    right: [
      {
        kind: 'primary',
        label: t('common.save', { defaultValue: 'Save' }),
        onPress: handleSave,
        busy: save.isPending,
        disabled: !canSave,
        placement: 'native-only',
        identifier: 'lab-result-save',
      },
    ],
  });

  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        className="flex-1 px-4 py-3"
        contentContainerClassName="gap-4 pb-6"
        keyboardShouldPersistTaps="handled"
      >
        {selection === null ? (
          <LabMarkerSearch
            markers={markers}
            labels={labels}
            inputClassName={INPUT_CLASS}
            onChoose={(choice) => {
              if (choice.kind === 'builtin') chooseBuiltin(choice.preset);
              else if (choice.kind === 'custom') chooseCustom(choice.marker);
              else {
                pendingFill.current = null;
                setSelection({ kind: 'new', name: choice.name });
                applyDefaults({ unit: '', low: null, high: null });
              }
            }}
          />
        ) : (
          <>
            <View className="flex-row items-center justify-between">
              <Text className="text-text-primary text-lg font-bold flex-1 mr-3">
                {markerTitle}
              </Text>
              {!presetMarkerId && (
                <TouchableOpacity
                  onPress={() => {
                    pendingFill.current = null;
                    setSelection(null);
                  }}
                  accessibilityRole="button"
                >
                  <Text className="text-sm font-semibold text-accent-primary">
                    {t('labs.changeMarker', { defaultValue: 'Change' })}
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {markersError && (
              <View className="flex-row items-center justify-between bg-surface rounded-xl px-4 py-3">
                <Text className="text-text-secondary text-sm flex-1 mr-3">
                  {t('labs.markerDataFailed', {
                    defaultValue:
                      'Could not load your saved results, so the unit and range cannot be filled in.',
                  })}
                </Text>
                <TouchableOpacity
                  onPress={() => void refetchMarkers()}
                  accessibilityRole="button"
                >
                  <Text className="text-sm font-semibold text-accent-primary">
                    {t('common.retry', { defaultValue: 'Retry' })}
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            <View className="gap-1.5">
              <Text className="text-text-secondary text-sm font-medium">
                {t('labs.value', { defaultValue: 'Result' })}
              </Text>
              <View className="flex-row items-center gap-2">
                <TextInput
                  value={valueText}
                  onChangeText={setValueText}
                  keyboardType={numberKeyboard}
                  placeholder="0"
                  placeholderTextColor={textMuted}
                  className={`${INPUT_CLASS} flex-1`}
                  accessibilityLabel={t('labs.value', {
                    defaultValue: 'Result',
                  })}
                />
                <TextInput
                  value={unit}
                  onChangeText={setUnit}
                  placeholder={t('labs.unit', { defaultValue: 'Unit' })}
                  placeholderTextColor={textMuted}
                  autoCapitalize="none"
                  className={`${INPUT_CLASS} w-28`}
                  accessibilityLabel={t('labs.unit', {
                    defaultValue: 'Unit',
                  })}
                />
              </View>
            </View>

            <View className="gap-1.5">
              <Text className="text-text-secondary text-sm font-medium">
                {t('labs.rangeOptional', {
                  defaultValue: 'Reference range (optional)',
                })}
              </Text>
              <View className="flex-row items-center gap-2">
                <TextInput
                  value={settledRange.low}
                  onChangeText={(low) => editRange(low, settledRange.high)}
                  keyboardType={numberKeyboard}
                  placeholder={t('labs.rangeLow', { defaultValue: 'Low' })}
                  placeholderTextColor={textMuted}
                  className={`${INPUT_CLASS} flex-1`}
                  accessibilityLabel={t('labs.rangeLow', {
                    defaultValue: 'Low',
                  })}
                />
                <TextInput
                  value={settledRange.high}
                  onChangeText={(high) => editRange(settledRange.low, high)}
                  keyboardType={numberKeyboard}
                  placeholder={t('labs.rangeHigh', { defaultValue: 'High' })}
                  placeholderTextColor={textMuted}
                  className={`${INPUT_CLASS} flex-1`}
                  accessibilityLabel={t('labs.rangeHigh', {
                    defaultValue: 'High',
                  })}
                />
              </View>
              <Text className="text-xs text-text-muted">
                {t('labs.rangeFromReport', {
                  defaultValue:
                    'Use the range printed on your report. It is saved with this result.',
                })}
              </Text>
              {sexSpecificHint && (
                <Text className="text-xs text-text-muted">
                  {sex
                    ? t('labs.rangeForSex', {
                        defaultValue:
                          'Prefilled for {{sex}} adults from your profile. Labs differ, so edit it to match your report.',
                        sex:
                          sex === 'male'
                            ? t('labs.sex.male', { defaultValue: 'male' })
                            : t('labs.sex.female', {
                                defaultValue: 'female',
                              }),
                      })
                    : t('labs.rangeNoSex', {
                        defaultValue:
                          'This marker differs by sex. Set your sex in your profile for a tailored range, or enter the range from your report.',
                      })}
                </Text>
              )}
              {!rangeValid && (
                <Text className="text-xs text-text-danger-subtle">
                  {t('labs.rangeInvalid', {
                    defaultValue:
                      'Enter numbers, with the low value not above the high value.',
                  })}
                </Text>
              )}
            </View>

            <View className="gap-1.5">
              <Text className="text-text-secondary text-sm font-medium">
                {t('labs.date', { defaultValue: 'Date of test' })}
              </Text>
              <TouchableOpacity
                onPress={() => calendarRef.current?.present()}
                className="flex-row items-center px-3 py-2.5 rounded-lg border border-border-subtle bg-raised min-h-11"
                accessibilityRole="button"
                accessibilityLabel={t('labs.date', {
                  defaultValue: 'Date of test',
                })}
              >
                <Text className="text-base text-text-primary">
                  {formatDateLabel(date, t, dateLocale)}
                </Text>
              </TouchableOpacity>
              {!dateValid && (
                <Text className="text-xs text-text-danger-subtle">
                  {t('labs.dateFuture', {
                    defaultValue: 'The test date cannot be in the future.',
                  })}
                </Text>
              )}
            </View>

            <LabFastingPicker value={fasting} onChange={setFasting} />

            <TextInput
              value={notes}
              onChangeText={setNotes}
              placeholder={t('labs.notesPlaceholder', {
                defaultValue: 'Add a note (optional)',
              })}
              placeholderTextColor={textMuted}
              multiline
              textAlignVertical="top"
              className={`${INPUT_CLASS} min-h-20`}
            />
          </>
        )}
      </ScrollView>
      {selection !== null && !usesNativeHeader && (
        <FooterSaveBar
          onPress={handleSave}
          busy={save.isPending}
          disabled={!canSave}
        />
      )}
      <CalendarSheet
        ref={calendarRef}
        selectedDate={date}
        onSelectDate={(d) => {
          setDate(d);
          calendarRef.current?.dismiss();
        }}
      />
    </View>
  );
};

export default LabResultAddScreen;
