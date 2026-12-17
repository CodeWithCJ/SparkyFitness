import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Alert,
  Platform,
  Pressable,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { BottomSheetModal, BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { useCSSVariable } from 'uniwind';
import DateTimePicker, { type DateType } from 'react-native-ui-datepicker';
import Toast from 'react-native-toast-message';

import Icon from './Icon';
import {
  sheetContainer,
  SheetTapGuard,
  useSheetBackdrop,
  useSheetEdgeInsets,
} from './ui/sheetChrome';
import {
  useUpdateFast,
  useDeleteFast,
  useAddManualFast,
} from '../hooks/useFasting';
import {
  emptyFastOutcomeForm,
  fastOutcomeFormFrom,
  fastOutcomePayload,
  isFastOutcomeFormEmpty,
  type FastOutcomeForm,
} from '@workspace/shared';
import FastOutcomeSection from './FastOutcomeSection';
import { usePreferences } from '../hooks/usePreferences';
import { formatHoursMinutes, formatDateTime } from '../utils/fasting';
import { is12HourTimeFormat } from '../utils/entryTimeDisplay';
import { dateToTimeString, dateTypeToDate } from './TimeSheet';
import TimeWheel, { applyTimeToDate, mergeCalendarDate } from './TimeWheel';
import { addLog } from '../services/LogService';
import type { FastingLog } from '../types/fasting';

export interface FastingEditSheetRef {
  present: (fast: FastingLog) => void;
  /** Opens the sheet empty, to add a fast that already happened (#2502). */
  presentCreate: () => void;
  dismiss: () => void;
}

interface FastingEditSheetProps {
  /** Called after a successful save or delete, so the caller can dismiss the parent (history) sheet if desired. */
  onSaved?: () => void;
}

const FastingEditSheet = forwardRef<FastingEditSheetRef, FastingEditSheetProps>(
  ({ onSaved }, ref) => {
    const { t } = useTranslation();
    const { preferences } = usePreferences();
    const bottomSheetRef = useRef<BottomSheetModal>(null);
    const { sheetStyle } = useSheetEdgeInsets();

    const use12Hours = is12HourTimeFormat(preferences?.time_format);

    const [
      surfaceBg,
      textMuted,
      accentPrimary,
      textPrimary,
      textSecondary,
      danger,
    ] = useCSSVariable([
      '--color-surface',
      '--color-text-muted',
      '--color-accent-primary',
      '--color-text-primary',
      '--color-text-secondary',
      '--color-icon-danger',
    ]) as [string, string, string, string, string, string];

    const [fastId, setFastId] = useState<string | null>(null);
    const [startDate, setStartDate] = useState<Date>(() => new Date());
    const [endDate, setEndDate] = useState<Date>(() => new Date());
    const [openPicker, setOpenPicker] = useState<'start' | 'end' | null>(null);
    const [isCreate, setIsCreate] = useState(false);
    const [outcomeForm, setOutcomeForm] =
      useState<FastOutcomeForm>(emptyFastOutcomeForm);
    const [outcomeKey, setOutcomeKey] = useState(0);
    // Only a fast that has ended can say how it ended.
    const [showOutcome, setShowOutcome] = useState(false);

    const { mutate: addManualFast, isPending: isAddPending } =
      useAddManualFast();
    const { mutate: updateFast, isPending: isSavePending } = useUpdateFast();
    const { mutate: deleteFast, isPending: isDeletePending } = useDeleteFast();
    const isPending = isSavePending || isDeletePending || isAddPending;

    useImperativeHandle(ref, () => ({
      present: (fast) => {
        setIsCreate(false);
        setFastId(fast.id);
        const start = new Date(fast.start_time);
        setStartDate(Number.isNaN(start.getTime()) ? new Date() : start);
        const end = fast.end_time ? new Date(fast.end_time) : new Date();
        setEndDate(Number.isNaN(end.getTime()) ? new Date() : end);
        setOpenPicker(null);
        setShowOutcome(fast.status === 'COMPLETED');
        setOutcomeForm(fastOutcomeFormFrom(fast));
        setOutcomeKey((k) => k + 1);
        bottomSheetRef.current?.present();
      },
      presentCreate: () => {
        // A past fast starts from "ended just now, 16 hours long".
        const end = new Date();
        end.setSeconds(0, 0);
        setIsCreate(true);
        setFastId(null);
        setEndDate(end);
        setStartDate(new Date(end.getTime() - 16 * 60 * 60 * 1000));
        setOpenPicker(null);
        setShowOutcome(true);
        setOutcomeForm(emptyFastOutcomeForm);
        setOutcomeKey((k) => k + 1);
        bottomSheetRef.current?.present();
      },
      dismiss: () => bottomSheetRef.current?.dismiss(),
    }));

    const renderBackdrop = useSheetBackdrop();

    const handleStartChange = useCallback(({ date }: { date: DateType }) => {
      const js = dateTypeToDate(date);
      if (js && !Number.isNaN(js.getTime())) setStartDate(js);
    }, []);

    const handleEndChange = useCallback(({ date }: { date: DateType }) => {
      const js = dateTypeToDate(date);
      if (js && !Number.isNaN(js.getTime())) setEndDate(js);
    }, []);

    // The clock as state, so the future-end check follows time while the sheet
    // stays open (and the compiler cannot freeze a render-time Date.now()).
    const [nowMs, setNowMs] = useState(() => Date.now());
    useEffect(() => {
      const id = setInterval(() => setNowMs(Date.now()), 30_000);
      return () => clearInterval(id);
    }, []);
    // A past fast cannot end in the future (a few minutes of clock slack).
    const endsInTime = (now: number) =>
      endDate.getTime() <= now + 5 * 60 * 1000;
    const isValid =
      startDate.getTime() < endDate.getTime() &&
      (!isCreate || endsInTime(nowMs));
    const durationLabel = useMemo(
      () =>
        formatHoursMinutes(
          Math.max(0, endDate.getTime() - startDate.getTime()),
          t
        ),
      [startDate, endDate, t]
    );

    const pickerStyles = useMemo(
      () => ({
        selected: { backgroundColor: accentPrimary },
        selected_label: { color: '#FFFFFF' },
        today: { borderColor: accentPrimary, borderWidth: 1 },
        day_label: { color: textPrimary },
        weekday_label: { color: textSecondary },
        month_selector_label: {
          color: textPrimary,
          fontWeight: '600' as const,
        },
        year_selector_label: { color: textPrimary, fontWeight: '600' as const },
        time_selector_label: { color: textPrimary, fontWeight: '600' as const },
        // Hide the calendar header's time button — we render a dedicated time
        // wheel below the calendar instead (the header toggle is unreliable
        // inside the bottom sheet).
        time_selector: { display: 'none' as const },
        disabled_label: { color: textMuted },
        month_label: { color: textPrimary },
        year_label: { color: textPrimary },
        time_label: { color: textPrimary },
        selected_month: { backgroundColor: accentPrimary },
        selected_month_label: { color: '#FFFFFF' },
        selected_year: { backgroundColor: accentPrimary },
        selected_year_label: { color: '#FFFFFF' },
      }),
      [accentPrimary, textPrimary, textSecondary, textMuted]
    );

    const pickerComponents = useMemo(
      () => ({
        IconPrev: <Icon name="chevron-back" size={18} color={textPrimary} />,
        IconNext: <Icon name="chevron-forward" size={18} color={textPrimary} />,
      }),
      [textPrimary]
    );

    const handleAdd = () => {
      if (!isValid || !endsInTime(Date.now())) return;
      addManualFast(
        {
          startTime: startDate.toISOString(),
          endTime: endDate.toISOString(),
          outcome: isFastOutcomeFormEmpty(outcomeForm)
            ? undefined
            : fastOutcomePayload(outcomeForm),
        },
        {
          onSuccess: () => {
            bottomSheetRef.current?.dismiss();
            Toast.show({
              type: 'success',
              text1: t('fastingEdit.pastFastAdded', {
                defaultValue: 'Past fast added',
              }),
            });
            onSaved?.();
          },
          onError: (error) => {
            addLog(`Failed to add past fast: ${error}`, 'ERROR');
            // The server answers 409 when the fast overlaps another one.
            const overlaps = /overlap|409/i.test(String(error));
            Toast.show({
              type: 'error',
              text1: overlaps
                ? t('fastingEdit.pastFastOverlaps', {
                    defaultValue: 'This overlaps another fast',
                  })
                : t('fastingEdit.failedAdd', {
                    defaultValue: 'Failed to add fast',
                  }),
              text2: overlaps
                ? t('fastingEdit.pastFastOverlapsHint', {
                    defaultValue:
                      'Change the times so the fasts do not overlap.',
                  })
                : t('common.tryAgain', { defaultValue: 'Please try again.' }),
            });
          },
        }
      );
    };

    const handleSave = () => {
      if (isCreate) {
        handleAdd();
        return;
      }
      if (!fastId || !isValid) return;
      updateFast(
        {
          id: fastId,
          updates: {
            start_time: startDate.toISOString(),
            end_time: endDate.toISOString(),
            ...(showOutcome ? fastOutcomePayload(outcomeForm) : {}),
          },
        },
        {
          onSuccess: () => {
            bottomSheetRef.current?.dismiss();
            Toast.show({
              type: 'success',
              text1: t('fastingEdit.updated', { defaultValue: 'Fast updated' }),
            });
            onSaved?.();
          },
          onError: (error) => {
            addLog(`Failed to update fast: ${error}`, 'ERROR');
            Toast.show({
              type: 'error',
              text1: t('fastingEdit.failedUpdate', {
                defaultValue: 'Failed to update fast',
              }),
              text2: t('common.tryAgain', {
                defaultValue: 'Please try again.',
              }),
            });
          },
        }
      );
    };

    const handleDelete = () => {
      if (!fastId) return;
      Alert.alert(
        t('fastingEdit.deleteTitle', { defaultValue: 'Delete fast?' }),
        t('fastingEdit.deleteMessage', {
          defaultValue: 'This cannot be undone.',
        }),
        [
          {
            text: t('common.cancel', { defaultValue: 'Cancel' }),
            style: 'cancel',
          },
          {
            text: t('common.delete', { defaultValue: 'Delete' }),
            style: 'destructive',
            onPress: () => {
              deleteFast(fastId, {
                onSuccess: () => {
                  bottomSheetRef.current?.dismiss();
                  Toast.show({
                    type: 'success',
                    text1: t('fastingEdit.deleted', {
                      defaultValue: 'Fast deleted',
                    }),
                  });
                  onSaved?.();
                },
                onError: (error) => {
                  addLog(`Failed to delete fast: ${error}`, 'ERROR');
                  Toast.show({
                    type: 'error',
                    text1: t('fastingEdit.failedDelete', {
                      defaultValue: 'Failed to delete fast',
                    }),
                    text2: t('common.tryAgain', {
                      defaultValue: 'Please try again.',
                    }),
                  });
                },
              });
            },
          },
        ]
      );
    };

    const togglePicker = (picker: 'start' | 'end') => {
      setOpenPicker((p) => (p === picker ? null : picker));
    };

    const renderRow = (
      label: string,
      value: string,
      picker: 'start' | 'end'
    ) => (
      <TouchableOpacity
        onPress={() => togglePicker(picker)}
        activeOpacity={0.7}
        className="flex-row items-center justify-between py-3 border-b border-border-subtle"
      >
        <Text className="text-base text-text-primary">{label}</Text>
        <View className="flex-row items-center">
          <Text className="text-sm" style={{ color: accentPrimary }}>
            {value}
          </Text>
          <Icon
            name={openPicker === picker ? 'chevron-up' : 'chevron-down'}
            size={16}
            color={accentPrimary}
            style={{ marginLeft: 4 }}
          />
        </View>
      </TouchableOpacity>
    );

    const renderInlinePicker = (
      value: Date,
      onChange: (payload: { date: DateType }) => void
    ) => (
      <View className="mt-2">
        {/* Calendar for the date; preserve the selected time-of-day when tapping a day. */}
        <DateTimePicker
          mode="single"
          date={value}
          onChange={({ date }) => {
            const picked = dateTypeToDate(date);
            if (picked && !Number.isNaN(picked.getTime())) {
              onChange({ date: mergeCalendarDate(value, picked) });
            }
          }}
          components={pickerComponents}
          styles={pickerStyles}
        />
        {/* Dedicated wrapping time wheel below the calendar, sharing the same value. */}
        <View className="border-t border-border-subtle mt-1 pt-2">
          <Text className="text-xs font-semibold uppercase text-text-muted tracking-wide mb-1 px-1">
            {t('fastingEdit.time', { defaultValue: 'Time' })}
          </Text>
          <TimeWheel
            value={dateToTimeString(value)}
            use12Hours={use12Hours}
            onChange={(hhmm) =>
              onChange({ date: applyTimeToDate(value, hhmm) })
            }
          />
        </View>
      </View>
    );

    return (
      <BottomSheetModal
        ref={bottomSheetRef}
        style={sheetStyle}
        enableDynamicSizing
        // On Android the sheet's content pan gesture steals vertical drags from
        // the time picker's wheels (plain FlatLists), so content panning stays
        // off there. Must be static: toggling this prop swaps the sheet's
        // content wrapper component, remounting the content and dismissing the
        // modal.
        enableContentPanningGesture={Platform.OS !== 'android'}
        backdropComponent={renderBackdrop}
        containerComponent={sheetContainer}
        backgroundStyle={{ backgroundColor: surfaceBg }}
        handleIndicatorStyle={{ backgroundColor: textMuted }}
      >
        <BottomSheetScrollView contentContainerClassName="bg-surface">
          <SheetTapGuard>
            <View className="px-5 pb-safe-or-8">
              <Text className="text-lg font-semibold text-text-primary text-center mb-1">
                {isCreate
                  ? t('fastingEdit.addPastTitle', {
                      defaultValue: 'Add a past fast',
                    })
                  : t('fastingEdit.editTitle', { defaultValue: 'Edit fast' })}
              </Text>
              <Text className="text-center text-text-secondary mb-4">
                {t('fastingEdit.fasted', {
                  defaultValue: '{{duration}} fasted',
                  duration: durationLabel,
                })}
              </Text>

              {renderRow(
                t('fastingEdit.started', { defaultValue: 'Started' }),
                formatDateTime(startDate, preferences?.time_format),
                'start'
              )}
              {openPicker === 'start' &&
                renderInlinePicker(startDate, handleStartChange)}

              {renderRow(
                t('fastingEdit.ended', { defaultValue: 'Ended' }),
                formatDateTime(endDate, preferences?.time_format),
                'end'
              )}
              {openPicker === 'end' &&
                renderInlinePicker(endDate, handleEndChange)}

              {showOutcome && (
                <FastOutcomeSection
                  key={outcomeKey}
                  value={outcomeForm}
                  onChange={setOutcomeForm}
                  defaultOpen={
                    !isCreate && !isFastOutcomeFormEmpty(outcomeForm)
                  }
                />
              )}

              {!isValid && (
                <Text className="text-text-danger-subtle text-sm mt-3 text-center">
                  {t('fastingEdit.beforeEnd', {
                    defaultValue: 'Start time must be before the end time.',
                  })}
                </Text>
              )}

              <Pressable
                onPress={handleSave}
                disabled={isPending || !isValid}
                className={`flex-row items-center justify-center rounded-xl py-3.5 mt-4 bg-accent-primary ${
                  isPending || !isValid ? 'opacity-50' : ''
                }`}
              >
                <Text className="text-white text-base font-semibold">
                  {isSavePending || isAddPending
                    ? t('fastingEdit.saving', { defaultValue: 'Saving...' })
                    : isCreate
                      ? t('fastingEdit.addPastAction', {
                          defaultValue: 'Add fast',
                        })
                      : t('fastingEdit.saveChanges', {
                          defaultValue: 'Save changes',
                        })}
                </Text>
              </Pressable>

              {!isCreate && (
                <Pressable
                  onPress={handleDelete}
                  disabled={isPending}
                  className={`flex-row items-center justify-center rounded-xl py-3.5 mt-3 mb-2 ${
                    isPending ? 'opacity-50' : ''
                  }`}
                >
                  <Icon name="trash" size={15} color={danger} />
                  <Text className="text-icon-danger text-base font-semibold ml-2">
                    {isDeletePending
                      ? t('fastingEdit.deleting', {
                          defaultValue: 'Deleting...',
                        })
                      : t('fastingEdit.deleteAction', {
                          defaultValue: 'Delete fast',
                        })}
                  </Text>
                </Pressable>
              )}
            </View>
          </SheetTapGuard>
        </BottomSheetScrollView>
      </BottomSheetModal>
    );
  }
);

FastingEditSheet.displayName = 'FastingEditSheet';

export default FastingEditSheet;
