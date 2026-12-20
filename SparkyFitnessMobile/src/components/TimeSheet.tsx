import {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, View } from 'react-native';
import { BottomSheetModal } from '@gorhom/bottom-sheet';
import { useCSSVariable } from 'uniwind';
import { type DateType } from 'react-native-ui-datepicker';
import TimeWheel from './TimeWheel';
import Button from './ui/Button';
import {
  sheetContainer,
  useSheetBackdrop,
  useSheetEdgeInsets,
  useSheetHardwareBack,
  SheetScrollBody,
} from './ui/sheetChrome';
import { usePreferences } from '../hooks/usePreferences';
import {
  is12HourTimeFormat,
  type EntryTimeFormat,
} from '../utils/entryTimeDisplay';

/** Normalizes the picker's 6-way `DateType` into a JS `Date`. */
export function dateTypeToDate(date: DateType): Date | null {
  if (!date) return null;
  if (date instanceof Date) return date;
  if (typeof date === 'object' && 'toDate' in date) return date.toDate();
  if (typeof date === 'string') return new Date(date);
  return new Date(date);
}

/** Builds a `Date` seeded with today's date and the given 'HH:MM' (or now if empty/invalid).
 * Exported so the shared MealTypeTimeWheel uses the same conversion (single
 * implementation of HH:MM → Date across the app). */
export function timeStringToDate(value: string): Date {
  const now = new Date();
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return now;
  const [hours, minutes] = value.split(':').map(Number);
  const date = new Date(now);
  date.setHours(hours, minutes, 0, 0);
  return date;
}

/** Formats a `Date` as canonical 'HH:MM'. Exported for the shared time wheel. */
export function dateToTimeString(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export interface TimeSheetRef {
  present: (initialTime?: string) => void;
  dismiss: () => void;
}

interface TimeSheetProps {
  value: string; // '' or 'HH:MM'
  onSelectTime: (time: string) => void;
  timeFormat?: EntryTimeFormat | null;
  /**
   * 'change' (default) reports every wheel movement; 'done' reports only when
   * Done is pressed, for callers that validate the value and must not react to
   * intermediate positions mid-scroll.
   */
  commitOn?: 'change' | 'done';
}

const TimeSheet = forwardRef<TimeSheetRef, TimeSheetProps>(
  ({ value, onSelectTime, timeFormat, commitOn = 'change' }, ref) => {
    const { t } = useTranslation();
    const { preferences } = usePreferences();
    const bottomSheetRef = useRef<BottomSheetModal>(null);
    const { sheetStyle } = useSheetEdgeInsets();

    const use12Hours = is12HourTimeFormat(
      timeFormat !== undefined ? timeFormat : preferences?.time_format
    );

    const [surfaceBg, textMuted] = useCSSVariable([
      '--color-surface',
      '--color-text-muted',
    ]) as [string, string];

    // The time the wheel is showing, committed by Done even if never scrolled.
    // Seeded at present() so an open sheet doesn't re-seed to "now" on parent
    // re-renders while the value is still empty.
    const [displayed, setDisplayed] = useState('');
    const [presentNonce, setPresentNonce] = useState(0);
    const [isOpen, setIsOpen] = useState(false);

    const dismissSheet = useCallback(() => {
      bottomSheetRef.current?.dismiss();
    }, []);

    useImperativeHandle(ref, () => ({
      present: (initialTime?: string) => {
        const timeToSeed = initialTime !== undefined ? initialTime : value;
        setDisplayed(dateToTimeString(timeStringToDate(timeToSeed)));
        setPresentNonce((n) => n + 1);
        bottomSheetRef.current?.present();
      },
      dismiss: dismissSheet,
    }));

    useSheetHardwareBack(isOpen, dismissSheet);

    const handleAnimate = useCallback((_fromIndex: number, toIndex: number) => {
      if (toIndex >= 0) {
        setIsOpen(true);
      }
    }, []);

    const handleSheetChange = useCallback((index: number) => {
      if (index >= 0) {
        setIsOpen(true);
      }
    }, []);

    const handleDismiss = useCallback(() => {
      setIsOpen(false);
    }, []);

    const renderBackdrop = useSheetBackdrop();

    const handleWheelChange = useCallback(
      (time: string) => {
        setDisplayed(time);
        if (commitOn === 'change') onSelectTime(time);
      },
      [commitOn, onSelectTime]
    );

    const handleDone = useCallback(() => {
      if (displayed) onSelectTime(displayed);
      bottomSheetRef.current?.dismiss();
    }, [displayed, onSelectTime]);

    return (
      <BottomSheetModal
        ref={bottomSheetRef}
        style={sheetStyle}
        enableDynamicSizing
        enableContentPanningGesture={Platform.OS !== 'android'}
        backdropComponent={renderBackdrop}
        containerComponent={sheetContainer}
        backgroundStyle={{ backgroundColor: surfaceBg }}
        handleIndicatorStyle={{ backgroundColor: textMuted }}
        onAnimate={handleAnimate}
        onChange={handleSheetChange}
        onDismiss={handleDismiss}
      >
        <SheetScrollBody className="pb-safe-or-5 px-2">
          <TimeWheel
            key={presentNonce}
            value={displayed || dateToTimeString(timeStringToDate(value))}
            use12Hours={use12Hours}
            onChange={handleWheelChange}
            testID="time-wheel"
          />
          <View className="px-2 pt-2">
            <Button variant="primary" onPress={handleDone}>
              {t('common.done', { defaultValue: 'Done' })}
            </Button>
          </View>
        </SheetScrollBody>
      </BottomSheetModal>
    );
  }
);

TimeSheet.displayName = 'TimeSheet';

export default TimeSheet;
