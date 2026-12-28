import {
  forwardRef,
  useImperativeHandle,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import { Platform, Text, TouchableOpacity, View } from 'react-native';
import { BottomSheetModal, BottomSheetTextInput } from '@gorhom/bottom-sheet';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import Toast from 'react-native-toast-message';
import {
  clockInZone,
  cycleTestResultsFor,
  CYCLE_TEST_MAX_NOTE_LENGTH,
  localDateTimeToUtc,
  parseTcRatio,
  utcToLocalDateTimeInput,
  type CycleTestType,
  type SharedCycleTestEntry,
} from '@workspace/shared';
import Button from '../../ui/Button';
import {
  sheetContainer,
  useSheetBackdrop,
  useSheetEdgeInsets,
  useSheetHardwareBack,
  SheetScrollBody,
} from '../../ui/sheetChrome';
import SegmentedControl from '../../SegmentedControl';
import TimeWheel from '../../TimeWheel';
import { useCycleTestMutations } from '../../../hooks/useCycleTests';
import { usePreferences } from '../../../hooks/usePreferences';
import { ApiError } from '../../../services/api/errors';
import { addLog } from '../../../services/LogService';
import { formatDate } from '../../../utils/dateUtils';
import {
  formatTimeLabel,
  is12HourTimeFormat,
} from '../../../utils/entryTimeDisplay';
import TestDisclaimer from './TestDisclaimer';
import { testResultLabel } from './testLabels';

export interface TestEntrySheetRef {
  /** Opens for a new test on `date`, or to edit `entry`. */
  present: (date: string, entry?: SharedCycleTestEntry) => void;
}

interface TestEntrySheetProps {
  onPositivePregnancyTest: (testDay: string) => void;
}

const TestEntrySheet = forwardRef<TestEntrySheetRef, TestEntrySheetProps>(
  ({ onPositivePregnancyTest }, ref) => {
    const { t, i18n } = useTranslation();
    const dateLocale = i18n.language.startsWith('pl') ? 'pl-PL' : 'en-US';
    const { preferences } = usePreferences();
    const timezone =
      preferences?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    const sheetRef = useRef<ComponentRef<typeof BottomSheetModal>>(null);
    const { sheetStyle } = useSheetEdgeInsets();
    const [surfaceBg, textMuted] = useCSSVariable([
      '--color-surface',
      '--color-text-muted',
    ]) as [string, string];

    const [entryDate, setEntryDate] = useState('');
    const [entry, setEntry] = useState<SharedCycleTestEntry | null>(null);
    const [type, setType] = useState<CycleTestType>('opk');
    const [result, setResult] = useState<string | null>(null);
    const [time, setTime] = useState('');
    const [initialTime, setInitialTime] = useState('');
    const [showWheel, setShowWheel] = useState(false);
    const [ratio, setRatio] = useState('');
    const [notes, setNotes] = useState('');
    const [isOpen, setIsOpen] = useState(false);
    // Remounts the uncontrolled inputs and the wheel on each open.
    const [openCount, setOpenCount] = useState(0);
    // A save still running must not close a sheet opened after it.
    const openingRef = useRef(0);

    const {
      createTestEntryAsync,
      updateTestEntryAsync,
      deleteTestEntryAsync,
      isCreating,
      isUpdating,
      isDeleting,
    } = useCycleTestMutations();
    const busy = isCreating || isUpdating || isDeleting;

    useImperativeHandle(ref, () => ({
      present: (date, existing) => {
        openingRef.current += 1;
        setEntry(existing ?? null);
        setEntryDate(existing?.entry_date ?? date);
        setType(existing?.test_type ?? 'opk');
        setResult(existing?.result ?? null);
        const startTime = existing
          ? utcToLocalDateTimeInput(existing.tested_at, timezone).slice(11)
          : clockInZone(timezone);
        setTime(startTime);
        setInitialTime(startTime);
        setRatio(existing?.tc_ratio != null ? String(existing.tc_ratio) : '');
        setNotes(existing?.notes ?? '');
        setShowWheel(false);
        setOpenCount((n) => n + 1);
        sheetRef.current?.present();
      },
    }));

    const dismiss = () => sheetRef.current?.dismiss();
    useSheetHardwareBack(isOpen, dismiss);
    const renderBackdrop = useSheetBackdrop();

    const parsedRatio = type === 'opk' ? parseTcRatio(ratio) : null;
    const ratioInvalid = parsedRatio === undefined;
    const canSave = !!result && !!time && !ratioInvalid && !busy;

    const handleSave = async () => {
      if (!result || !time || parsedRatio === undefined) return;
      const body = {
        entry_date: entryDate,
        // An untouched time keeps its instant: rebuilding it from the clock
        // can move it after a timezone change or around a clock change.
        tested_at:
          entry && time === initialTime
            ? new Date(entry.tested_at).toISOString()
            : localDateTimeToUtc(
                `${entryDate}T${time}`,
                timezone
              ).toISOString(),
        test_type: type,
        result,
        tc_ratio: parsedRatio,
        notes: notes.trim() || null,
      };
      const opening = openingRef.current;
      try {
        const saved = entry
          ? await updateTestEntryAsync({ id: entry.id, body })
          : await createTestEntryAsync(body);
        if (openingRef.current === opening) dismiss();
        // A server from before T/C ratios saves the test without it.
        if (parsedRatio !== null && saved.tc_ratio === undefined) {
          Toast.show({
            type: 'info',
            text1: t('cycleTests.ratioNotSaved', {
              defaultValue: 'Saved without the T/C ratio',
            }),
            text2: t('cycleTests.updateServer', {
              defaultValue: 'Update your server to keep it.',
            }),
          });
        }
        if (type === 'hpt' && result === 'positive') {
          onPositivePregnancyTest(entryDate);
        }
      } catch (error) {
        addLog(`Failed to save cycle test: ${error}`, 'ERROR');
        const notFound =
          !!entry && error instanceof ApiError && error.statusCode === 404;
        Toast.show({
          type: 'error',
          text1: t('cycleTests.saveFailed', {
            defaultValue: 'Could not save test',
          }),
          text2: notFound
            ? t('cycleTests.editNeedsUpdate', {
                defaultValue:
                  'It may have been deleted, or your server needs an update.',
              })
            : undefined,
        });
      }
    };

    const handleDelete = async () => {
      if (!entry) return;
      const opening = openingRef.current;
      try {
        await deleteTestEntryAsync(entry.id);
        if (openingRef.current === opening) dismiss();
      } catch (error) {
        addLog(`Failed to delete cycle test: ${error}`, 'ERROR');
        Toast.show({
          type: 'error',
          text1: t('cycleTests.deleteFailed', {
            defaultValue: 'Could not delete test',
          }),
        });
      }
    };

    const choice = (
      key: string,
      label: string,
      selected: boolean,
      onPress: () => void
    ) => (
      <TouchableOpacity
        key={key}
        onPress={onPress}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityState={{ selected }}
        className={`rounded-full px-4 py-2 border ${
          selected
            ? 'bg-accent-primary/10 border-accent-primary'
            : 'bg-raised border-transparent'
        }`}
      >
        <Text
          className={`text-sm ${selected ? 'text-text-primary font-bold' : 'text-text-secondary'}`}
        >
          {label}
        </Text>
      </TouchableOpacity>
    );

    const inputClass =
      'bg-raised rounded-xl px-3 py-3 text-text-primary text-base border border-border-subtle';

    return (
      <BottomSheetModal
        ref={sheetRef}
        style={sheetStyle}
        enableDynamicSizing
        enableContentPanningGesture={Platform.OS !== 'android'}
        keyboardBlurBehavior="restore"
        android_keyboardInputMode="adjustResize"
        backdropComponent={renderBackdrop}
        containerComponent={sheetContainer}
        backgroundStyle={{ backgroundColor: surfaceBg }}
        handleIndicatorStyle={{ backgroundColor: textMuted }}
        onChange={(index) => setIsOpen(index >= 0)}
        onDismiss={() => setIsOpen(false)}
      >
        <SheetScrollBody className="pb-safe-or-5 px-4">
          <View className="gap-4">
            <Text className="text-text-primary text-lg font-bold">
              {entry
                ? t('cycleTests.editTitle', { defaultValue: 'Edit test' })
                : t('cycleTests.addTitle', { defaultValue: 'Add test' })}
            </Text>

            <SegmentedControl<CycleTestType>
              segments={[
                {
                  key: 'opk',
                  label: t('cycleTests.ovulationLh', {
                    defaultValue: 'Ovulation (LH)',
                  }),
                },
                {
                  key: 'hpt',
                  label: t('cycleTests.pregnancy', {
                    defaultValue: 'Pregnancy',
                  }),
                },
              ]}
              activeKey={type}
              onSelect={(key) => {
                setType(key);
                setResult(null);
              }}
            />

            <View className="gap-2">
              <Text className="text-text-primary text-sm font-semibold">
                {t('cycleTests.resultLabel', { defaultValue: 'Result' })}
              </Text>
              <View className="flex-row flex-wrap gap-2">
                {cycleTestResultsFor(type).map((value) =>
                  choice(
                    value,
                    testResultLabel(t, value),
                    result === value,
                    () => setResult(value)
                  )
                )}
              </View>
              {type === 'opk' && (
                <Text className="text-text-secondary text-xs">
                  {t('cycleTests.peakHint', {
                    defaultValue: 'Peak = positive (LH surge)',
                  })}
                </Text>
              )}
            </View>

            <View className="flex-row justify-between">
              <Text className="text-text-primary text-sm font-semibold">
                {t('cycleTests.date', { defaultValue: 'Date' })}
              </Text>
              <Text className="text-text-primary text-sm">
                {entryDate ? formatDate(entryDate, dateLocale) : ''}
              </Text>
            </View>

            <TouchableOpacity
              className="flex-row justify-between"
              accessibilityRole="button"
              activeOpacity={0.7}
              onPress={() => setShowWheel((v) => !v)}
            >
              <Text className="text-text-primary text-sm font-semibold">
                {t('cycleTests.time', { defaultValue: 'Time' })}
              </Text>
              <Text className="text-accent-primary text-sm font-semibold">
                {time ? formatTimeLabel(time, preferences?.time_format) : ''}
              </Text>
            </TouchableOpacity>
            {showWheel && (
              <TimeWheel
                key={openCount}
                value={time}
                use12Hours={is12HourTimeFormat(preferences?.time_format)}
                onChange={setTime}
                testID="test-time-wheel"
              />
            )}

            {type === 'opk' && (
              <View className="gap-1">
                <Text className="text-text-primary text-sm font-semibold">
                  {t('cycleTests.ratio', {
                    defaultValue: 'T/C ratio (optional)',
                  })}
                </Text>
                <BottomSheetTextInput
                  key={`ratio-${openCount}`}
                  testID="test-ratio"
                  defaultValue={ratio}
                  onChangeText={setRatio}
                  keyboardType="decimal-pad"
                  className={inputClass}
                />
                {ratioInvalid && (
                  <Text className="text-text-danger-subtle text-xs">
                    {t('cycleTests.ratioError', {
                      defaultValue: 'Enter a number from 0 to 10.',
                    })}
                  </Text>
                )}
              </View>
            )}

            <View className="gap-1">
              <Text className="text-text-primary text-sm font-semibold">
                {t('cycleTests.note', { defaultValue: 'Note' })}
              </Text>
              <BottomSheetTextInput
                key={`notes-${openCount}`}
                testID="test-note"
                defaultValue={notes}
                onChangeText={setNotes}
                maxLength={CYCLE_TEST_MAX_NOTE_LENGTH}
                multiline
                className={inputClass}
              />
            </View>

            <TestDisclaimer />

            <Button variant="primary" disabled={!canSave} onPress={handleSave}>
              {t('common.save', { defaultValue: 'Save' })}
            </Button>
            {entry && (
              <Button variant="ghost" disabled={busy} onPress={handleDelete}>
                {t('common.delete', { defaultValue: 'Delete' })}
              </Button>
            )}
          </View>
        </SheetScrollBody>
      </BottomSheetModal>
    );
  }
);

TestEntrySheet.displayName = 'TestEntrySheet';

export default TestEntrySheet;
