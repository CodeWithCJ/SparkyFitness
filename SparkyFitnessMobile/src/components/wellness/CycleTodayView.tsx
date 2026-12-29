import React, { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
} from 'react-native';
import Toast from 'react-native-toast-message';
import { useCycleLog } from '../../hooks/useCycleLogs';
import { useUpsertCycleLog } from '../../hooks/useUpsertCycleLog';
import { useCycleMode } from '../../hooks/useCycleMode';
import {
  useSymptomEntries,
  useSymptomMutations,
} from '../../hooks/useSymptoms';
import type { SymptomEntry } from '../../services/api/symptomsApi';
import { useMeasurements } from '../../hooks/useMeasurements';
import { useUpsertCheckIn } from '../../hooks/useUpsertCheckIn';
import { usePreferences } from '../../hooks/usePreferences';
import { weightFromKg, weightToKg } from '../../utils/unitConversions';
import { upsertBbt } from '../../services/api/cycleApi';
import { addLog } from '../../services/LogService';
import CycleIcon from './CycleIcon';
import CycleSymptomPicker from './CycleSymptomPicker';
import CycleTestsSection from './ttc/CycleTestsSection';
import PositiveTestPrompt from './ttc/PositiveTestPrompt';
import Button from '../ui/Button';
import FormInput from '../FormInput';
import DateSelectRow from '../DateSelectRow';
import { useCSSVariable } from 'uniwind';
import BottomSheetPicker from '../BottomSheetPicker';
import type { CycleSymptomDef, FlowLevel } from '@workspace/shared';

interface CycleTodayViewProps {
  date: string;
  onSaveSuccess?: () => void;
  /** Parent-triggered save: the view assigns its save handler to this ref. */
  saveRequestRef?: React.MutableRefObject<(() => void) | null>;
  /** Reports saving state so a parent-owned save button can mirror it. */
  onSavingChange?: (saving: boolean) => void;
  /** Opens the parent's calendar sheet from the in-form date row (pregnancy). */
  onDatePress?: () => void;
  hideSaveButton?: boolean;
}

const FLOW_OPTIONS: { value: FlowLevel; labelKey: string; icon: string }[] = [
  { value: 'none', labelKey: 'none', icon: 'flow-none' },
  { value: 'spotting', labelKey: 'spot', icon: 'flow-spotting' },
  { value: 'light', labelKey: 'light', icon: 'flow-light' },
  { value: 'medium', labelKey: 'medium', icon: 'flow-medium' },
  { value: 'heavy', labelKey: 'heavy', icon: 'flow-heavy' },
];

// Both fields are optional, so each picker leads with an empty value the save
// handler maps back to null.
const MUCUS_OPTIONS = [
  { value: '', labelKey: 'none' },
  { value: 'dry', labelKey: 'dry' },
  { value: 'sticky', labelKey: 'sticky' },
  { value: 'creamy', labelKey: 'creamy' },
  { value: 'watery', labelKey: 'watery' },
  { value: 'eggwhite', labelKey: 'eggWhite' },
];

const CERVICAL_POSITION_OPTIONS = [
  { value: '', labelKey: 'none' },
  { value: 'low', labelKey: 'low' },
  { value: 'medium', labelKey: 'medium' },
  { value: 'high', labelKey: 'high' },
];

const CycleTodayView: React.FC<CycleTodayViewProps> = ({
  date,
  onSaveSuccess,
  saveRequestRef,
  onSavingChange,
  onDatePress,
  hideSaveButton = false,
}) => {
  const { t } = useTranslation();
  const flowLabel = (key: string) =>
    key === 'none'
      ? t('cycleToday.flow.none', { defaultValue: 'None' })
      : key === 'spot'
        ? t('cycleToday.flow.spot', { defaultValue: 'Spot' })
        : key === 'light'
          ? t('cycleToday.flow.light', { defaultValue: 'Light' })
          : key === 'medium'
            ? t('cycleToday.flow.medium', { defaultValue: 'Med' })
            : t('cycleToday.flow.heavy', { defaultValue: 'Heavy' });
  const mucusLabel = (key: string) =>
    key === 'none'
      ? t('cycleToday.mucus.none', { defaultValue: 'None' })
      : key === 'dry'
        ? t('cycleToday.mucus.dry', { defaultValue: 'Dry' })
        : key === 'sticky'
          ? t('cycleToday.mucus.sticky', { defaultValue: 'Sticky' })
          : key === 'creamy'
            ? t('cycleToday.mucus.creamy', { defaultValue: 'Creamy' })
            : key === 'watery'
              ? t('cycleToday.mucus.watery', { defaultValue: 'Watery' })
              : t('cycleToday.mucus.eggWhite', { defaultValue: 'Egg White' });
  const positionLabel = (key: string) =>
    key === 'none'
      ? t('cycleToday.position.none', { defaultValue: 'None' })
      : key === 'low'
        ? t('cycleToday.position.low', { defaultValue: 'Low' })
        : key === 'medium'
          ? t('cycleToday.position.medium', { defaultValue: 'Medium' })
          : t('cycleToday.position.high', { defaultValue: 'High' });
  const intercourseLabel = (key: string) =>
    key === 'none'
      ? t('cycleToday.intercourseOption.none', { defaultValue: 'None' })
      : key === 'yes'
        ? t('cycleToday.intercourseOption.yes', { defaultValue: 'Yes' })
        : t('cycleToday.intercourseOption.no', { defaultValue: 'No' });
  const protectionLabel = (key: string) =>
    key === 'protected'
      ? t('cycleToday.protectionOption.protected', {
          defaultValue: 'Protected',
        })
      : t('cycleToday.protectionOption.unprotected', {
          defaultValue: 'Unprotected',
        });
  const { log, isLoading, refetch } = useCycleLog({ date });
  const { upsertLogAsync, isSaving } = useUpsertCycleLog();
  const { mode } = useCycleMode();
  const isTtc = mode === 'ttc';
  const isPregnant = mode === 'pregnant';
  const showTests = isTtc || mode === 'standard';
  // The day of a positive pregnancy test just saved, until dismissed.
  // `shownOn` is the day on screen at the time: an earlier test can be edited.
  const [positiveTest, setPositiveTest] = useState<{
    testDay: string;
    shownOn: string;
  } | null>(null);
  if (positiveTest && positiveTest.shownOn !== date) setPositiveTest(null);
  const { measurements } = useMeasurements({ date, enabled: isPregnant });
  const upsertCheckIn = useUpsertCheckIn();
  const { entries: symptomEntries, isLoading: isSymptomsLoading } =
    useSymptomEntries({
      fromDate: date,
      toDate: date,
    });
  const { createEntryAsync, deleteEntryAsync } = useSymptomMutations(
    date,
    date
  );
  const { preferences } = usePreferences();
  const weightUnit: 'kg' | 'lbs' =
    preferences?.default_weight_unit === 'lbs' ? 'lbs' : 'kg';
  const [accentColor, textMuted] = useCSSVariable([
    '--color-accent-primary',
    '--color-text-muted',
  ]) as [string, string];

  // Local draft state
  const [flowLevel, setFlowLevel] = useState<FlowLevel | null>(null);
  const [mucus, setMucus] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [bbt, setBbt] = useState('');
  const [intercourse, setIntercourse] = useState<boolean | null>(null);
  const [intercourseProtected, setIntercourseProtected] = useState<
    boolean | null
  >(null);
  const [cervicalPosition, setCervicalPosition] = useState<string | null>(null);
  const [selectedSymptoms, setSelectedSymptoms] = useState<string[]>([]);
  const [weight, setWeight] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [isNotesFocused, setIsNotesFocused] = useState(false);

  const hydratedWeight =
    measurements?.weight != null
      ? String(
          Math.round(weightFromKg(measurements.weight, weightUnit) * 10) / 10
        )
      : '';

  const [hydratedLog, setHydratedLog] = useState<{ log: typeof log } | null>(
    null
  );
  if (hydratedLog === null || hydratedLog.log !== log) {
    setHydratedLog({ log });
    if (log) {
      setFlowLevel(log.flow_level ?? null);
      setMucus(log.cervical_mucus ?? null);
      setNotes(log.notes ?? '');
      setBbt(log.bbt ? String(log.bbt) : '');
      setIntercourse(log.intercourse ?? null);
      setIntercourseProtected(log.intercourse_protected ?? null);
      setCervicalPosition(log.cervical_position ?? null);
    } else {
      setFlowLevel(null);
      setMucus(null);
      setNotes('');
      setBbt('');
      setIntercourse(null);
      setIntercourseProtected(null);
      setCervicalPosition(null);
    }
  }

  // Hydrate the weight field only while the user hasn't typed in it, so a
  // background measurements refetch can't overwrite an in-progress edit.
  const weightDirtyRef = useRef(false);
  useEffect(() => {
    weightDirtyRef.current = false;
  }, [date]);
  useEffect(() => {
    if (isPregnant && !weightDirtyRef.current) setWeight(hydratedWeight);
  }, [isPregnant, hydratedWeight]);

  const handleWeightChange = (text: string) => {
    weightDirtyRef.current = text.trim() !== hydratedWeight;
    setWeight(text);
  };

  const cycleSymptomNames = symptomEntries
    .filter((e) => e.source === 'cycle')
    .map((e) => e.symptom_name_snapshot);
  // The hook falls back to a fresh [] while entries load, so compare content
  // rather than the array reference or this would re-sync on every render.
  // The date is part of the key so an unsaved selection never carries over to
  // another day whose saved symptoms happen to be the same (often both empty).
  const cycleSymptomKey = JSON.stringify([date, cycleSymptomNames]);
  const [syncedSymptomKey, setSyncedSymptomKey] = useState<string | null>(null);
  if (syncedSymptomKey !== cycleSymptomKey) {
    setSyncedSymptomKey(cycleSymptomKey);
    setSelectedSymptoms((prev) =>
      prev.length === cycleSymptomNames.length &&
      prev.every((n, i) => n === cycleSymptomNames[i])
        ? prev
        : cycleSymptomNames
    );
  }

  const handleToggleSymptom = (symptom: CycleSymptomDef) => {
    const name = symptom.displayName.toLowerCase();
    setSelectedSymptoms((prev) =>
      prev.some((s) => s.toLowerCase() === name)
        ? prev.filter((s) => s.toLowerCase() !== name)
        : [...prev, symptom.displayName]
    );
  };

  /** Writes the day's draft. False when nothing was saved. */
  const saveDraft = async (): Promise<boolean> => {
    // Validate numeric inputs before any write so bad input can't leave a
    // partially-saved entry behind.
    const bbtVal = bbt.trim() ? parseFloat(bbt) : null;
    if (bbt.trim() && isNaN(bbtVal as number)) {
      Toast.show({
        type: 'error',
        text1: t('cycleToday.invalidTemperature', {
          defaultValue: 'Invalid temperature input',
        }),
      });
      return false;
    }
    // Save weight only when the field was edited to a new value. An emptied
    // field preserves the stored check-in (weight may come from health sync);
    // clearing it belongs to the measurements screen.
    const weightEdited =
      isPregnant && weight.trim() !== '' && weight.trim() !== hydratedWeight;
    const weightVal = weightEdited ? parseFloat(weight) : null;
    if (weightEdited && isNaN(weightVal as number)) {
      Toast.show({
        type: 'error',
        text1: t('cycleToday.invalidWeight', {
          defaultValue: 'Invalid weight input',
        }),
      });
      return false;
    }

    setSubmitting(true);
    try {
      // 1. Save daily log
      await upsertLogAsync({
        date,
        body: {
          flow_level: flowLevel,
          cervical_mucus: mucus,
          notes: notes || null,
          ...(isTtc
            ? {
                intercourse,
                intercourse_protected: intercourse
                  ? intercourseProtected
                  : null,
                cervical_position: cervicalPosition,
              }
            : {}),
        },
      });

      // 2. Sync symptom selections: create toggled-on entries the server
      // doesn't have yet and delete toggled-off ones it still has.
      const selectedLower = selectedSymptoms.map((s) => s.toLowerCase());
      const existingCycleEntries = symptomEntries.filter(
        (e) => e.source === 'cycle'
      );
      const symptomsToDelete = existingCycleEntries.filter(
        (e): e is SymptomEntry & { id: string } =>
          typeof e.id === 'string' &&
          !selectedLower.includes(e.symptom_name_snapshot.toLowerCase())
      );
      const symptomsToCreate = selectedSymptoms.filter(
        (name) =>
          !existingCycleEntries.some(
            (e) => e.symptom_name_snapshot.toLowerCase() === name.toLowerCase()
          )
      );
      await Promise.all([
        ...symptomsToDelete.map((e) => deleteEntryAsync(e.id)),
        ...symptomsToCreate.map((name) =>
          createEntryAsync({
            symptom_name_snapshot: name,
            severity: 3,
            source: 'cycle',
            entry_date: date,
          })
        ),
      ]);

      // 3. Save BBT custom measurement if input is present/changed
      await upsertBbt(date, bbtVal);

      // 4. Pregnancy vitals
      if (weightEdited && weightVal != null) {
        await upsertCheckIn.mutateAsync({
          entryDate: date,
          weight: weightToKg(weightVal, weightUnit),
        });
        weightDirtyRef.current = false;
      }

      // Refetch to pull latest server-hydrated BBT
      refetch();
      return true;
    } catch (error) {
      addLog(`Failed to save cycle daily view: ${error}`, 'ERROR');
      return false;
    } finally {
      setSubmitting(false);
    }
  };

  const handleSave = async () => {
    if (await saveDraft()) onSaveSuccess?.();
  };

  useEffect(() => {
    if (!saveRequestRef) return;
    saveRequestRef.current = handleSave;
    return () => {
      saveRequestRef.current = null;
    };
  });

  const saving = isSaving || submitting;
  useEffect(() => {
    onSavingChange?.(saving);
  }, [saving, onSavingChange]);

  if (isLoading) {
    return (
      <View className="items-center py-12">
        <ActivityIndicator size="large" color={accentColor} />
      </View>
    );
  }

  return (
    <View className="gap-4">
      {positiveTest && (
        <PositiveTestPrompt
          testDay={positiveTest.testDay}
          onBeforeStart={saveDraft}
          onDismiss={() => setPositiveTest(null)}
        />
      )}
      {/* Period / Flow Selector — Only for non-pregnant cycle tracking */}
      {!isPregnant && (
        <View className="bg-surface rounded-xl p-4 shadow-sm border-0">
          <Text className="text-text-primary text-sm font-semibold mb-3">
            {t('cycleToday.menstrualFlow', { defaultValue: 'Menstrual Flow' })}
          </Text>
          <View className="flex-row justify-between">
            {FLOW_OPTIONS.map((opt) => {
              const isSelected = flowLevel === opt.value;
              return (
                <TouchableOpacity
                  key={opt.value}
                  onPress={() => setFlowLevel(opt.value)}
                  className={`items-center justify-center rounded-xl p-2 flex-1 mx-1 border ${
                    isSelected
                      ? 'bg-accent-primary/10 border-accent-primary'
                      : 'bg-raised border-transparent'
                  }`}
                >
                  <CycleIcon id={opt.icon} size={24} />
                  <Text
                    className={`text-xs mt-1 font-medium ${isSelected ? 'text-text-primary font-bold' : 'text-text-secondary'}`}
                  >
                    {flowLabel(opt.labelKey)}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      )}

      {/* Date & Weight — Only for pregnancy tracking */}
      {isPregnant && (
        <View className="bg-surface rounded-xl p-4 shadow-sm border-0 gap-4">
          {onDatePress && <DateSelectRow date={date} onPress={onDatePress} />}
          <View>
            <Text className="text-text-primary text-sm font-semibold mb-2">
              {t('cycleToday.weight', {
                defaultValue: 'Weight ({{unit}})',
                unit: weightUnit,
              })}
            </Text>
            <FormInput
              value={weight}
              onChangeText={handleWeightChange}
              placeholder={
                weightUnit === 'lbs'
                  ? t('cycleToday.weightExampleLbs', {
                      defaultValue: 'e.g. 143',
                    })
                  : t('cycleToday.weightExampleKg', { defaultValue: 'e.g. 65' })
              }
              keyboardType="decimal-pad"
            />
          </View>
        </View>
      )}

      {/* Symptoms */}
      <View className="bg-surface rounded-xl p-4 shadow-sm border-0">
        <CycleSymptomPicker
          selected={selectedSymptoms}
          onToggle={handleToggleSymptom}
          loading={isSymptomsLoading}
        />
      </View>

      {/* Cervical Mucus — Bottom Sheet Picker */}
      {!isPregnant && (
        <View className="bg-surface rounded-xl p-4 shadow-sm border-0 gap-2">
          <Text className="text-text-primary text-sm font-semibold">
            {t('cycleToday.cervicalMucus', { defaultValue: 'Cervical Mucus' })}
          </Text>
          <BottomSheetPicker
            title={t('cycleToday.selectCervicalMucus', {
              defaultValue: 'Select Cervical Mucus',
            })}
            options={MUCUS_OPTIONS.map((option) => ({
              ...option,
              label: mucusLabel(option.labelKey),
            }))}
            value={mucus || ''}
            onSelect={(value) => setMucus(value || null)}
            placeholder={t('cycleToday.tapToSelect', {
              defaultValue: 'Tap to select...',
            })}
          />
        </View>
      )}

      {showTests && (
        <CycleTestsSection
          date={date}
          onPositivePregnancyTest={(testDay) =>
            setPositiveTest({ testDay, shownOn: date })
          }
        />
      )}

      {/* TTC: Intercourse + Cervical Position */}
      {isTtc && (
        <View className="bg-surface rounded-xl p-4 shadow-sm border-0 gap-4">
          <View>
            <Text className="text-text-primary text-sm font-semibold mb-3">
              {t('cycleToday.intercourse', { defaultValue: 'Intercourse' })}
            </Text>
            <View className="flex-row gap-2">
              {[
                { labelKey: 'none', val: null as boolean | null },
                { labelKey: 'yes', val: true },
                { labelKey: 'no', val: false },
              ].map((opt) => {
                const isSelected = intercourse === opt.val;
                return (
                  <TouchableOpacity
                    key={opt.labelKey}
                    onPress={() => setIntercourse(opt.val)}
                    className={`rounded-full px-4 py-2 border ${
                      isSelected
                        ? 'bg-accent-primary/10 border-accent-primary'
                        : 'bg-raised border-transparent'
                    }`}
                  >
                    <Text
                      className={`text-xs font-semibold ${isSelected ? 'text-text-primary font-bold' : 'text-text-secondary'}`}
                    >
                      {intercourseLabel(opt.labelKey)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {intercourse === true && (
            <View>
              <Text className="text-text-primary text-sm font-semibold mb-3">
                {t('cycleToday.protection', { defaultValue: 'Protection' })}
              </Text>
              <View className="flex-row gap-2">
                {[
                  { labelKey: 'protected', val: true },
                  { labelKey: 'unprotected', val: false },
                ].map((opt) => {
                  const isSelected = intercourseProtected === opt.val;
                  return (
                    <TouchableOpacity
                      key={opt.labelKey}
                      onPress={() => setIntercourseProtected(opt.val)}
                      className={`rounded-full px-4 py-2 border ${
                        isSelected
                          ? 'bg-accent-primary/10 border-accent-primary'
                          : 'bg-raised border-transparent'
                      }`}
                    >
                      <Text
                        className={`text-xs font-semibold ${isSelected ? 'text-text-primary font-bold' : 'text-text-secondary'}`}
                      >
                        {protectionLabel(opt.labelKey)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          )}

          <View className="gap-2">
            <Text className="text-text-primary text-sm font-semibold">
              {t('cycleToday.cervicalPosition', {
                defaultValue: 'Cervical Position',
              })}
            </Text>
            <BottomSheetPicker
              title={t('cycleToday.selectCervicalPosition', {
                defaultValue: 'Select Cervical Position',
              })}
              options={CERVICAL_POSITION_OPTIONS.map((option) => ({
                ...option,
                label: positionLabel(option.labelKey),
              }))}
              value={cervicalPosition || ''}
              onSelect={(value) => setCervicalPosition(value || null)}
              placeholder={t('cycleToday.tapToSelect', {
                defaultValue: 'Tap to select...',
              })}
            />
          </View>
        </View>
      )}

      {/* Basal Body Temperature — Only for non-pregnant cycle tracking */}
      {!isPregnant && (
        <View className="bg-surface rounded-xl p-4 shadow-sm border-0">
          <Text className="text-text-primary text-sm font-semibold mb-2">
            {t('cycleToday.basalTemperature', {
              defaultValue: 'Basal Body Temperature',
            })}
          </Text>
          <Text className="text-text-secondary text-xs mb-3">
            {t('cycleToday.basalTemperatureHint', {
              defaultValue:
                'Track your waking temperature (°C) to identify biphasic shifts post-ovulation.',
            })}
          </Text>
          <FormInput
            value={bbt}
            onChangeText={setBbt}
            placeholder={t('cycleToday.temperatureExample', {
              defaultValue: 'e.g. 36.5',
            })}
            keyboardType="decimal-pad"
          />
        </View>
      )}

      {/* Notes */}
      <View className="bg-surface rounded-xl p-4 shadow-sm border-0">
        <Text className="text-text-primary text-sm font-semibold mb-2">
          {t('cycleToday.notes', { defaultValue: 'Notes' })}
        </Text>
        <TextInput
          value={notes}
          onChangeText={setNotes}
          onFocus={() => setIsNotesFocused(true)}
          onBlur={() => setIsNotesFocused(false)}
          placeholder={t('cycleToday.notesPlaceholder', {
            defaultValue: 'Log details about how you feel, energy level...',
          })}
          placeholderTextColor={textMuted}
          multiline
          numberOfLines={4}
          className={`bg-raised rounded-xl p-3 text-text-primary text-sm min-h-[80px] border ${
            isNotesFocused ? 'border-accent-primary' : 'border-border-subtle'
          }`}
          style={{ textAlignVertical: 'top' }}
        />
      </View>

      {/* Save Button */}
      {!hideSaveButton && (
        <View className="px-4">
          <Button variant="primary" disabled={saving} onPress={handleSave}>
            {saving
              ? t('cycleToday.saving', { defaultValue: 'Saving...' })
              : t('cycleToday.save', { defaultValue: 'Save Log Entry' })}
          </Button>
        </View>
      )}
    </View>
  );
};

export default CycleTodayView;
