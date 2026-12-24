import { useEffect, useMemo, useRef, useState, type FC } from 'react';
import { useTranslation } from 'react-i18next';
import { I18nManager, Text, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import { formatLocalizedNumber, useAppLocale } from '../localization';
import WheelPicker, {
  type PickerOption as WheelPickerOption,
} from './ui/wheel-picker';

export const TIME_WHEEL_ITEM_HEIGHT = 44;
export const TIME_WHEEL_VISIBLE_REST = 2;

// Repeat hours and minutes 10×–20× so the user can spin past 00↔23, 01↔12,
// and 00↔59 without hitting an edge. Displayed text wraps via modulo; onChange
// strips the loop offset back to canonical 24-hour "HH:MM". Start position is
// anchored in the middle repetition so equal runway exists in both directions.
export const HOUR24_LOOP = 10;
export const HOUR24_TOTAL = 24 * HOUR24_LOOP; // 240
export const HOUR24_MID_OFFSET = Math.floor(HOUR24_LOOP / 2) * 24; // 120

export const HOUR12_LOOP = 20;
export const HOUR12_TOTAL = 12 * HOUR12_LOOP; // 240
export const HOUR12_MID_OFFSET = Math.floor(HOUR12_LOOP / 2) * 12; // 120

export const MINUTE_LOOP = 10;
export const MINUTE_TOTAL = 60 * MINUTE_LOOP; // 600
export const MINUTE_MID_OFFSET = Math.floor(MINUTE_LOOP / 2) * 60; // 300

const TWO_DIGIT_FORMAT_OPTIONS: Intl.NumberFormatOptions = {
  minimumIntegerDigits: 2,
  useGrouping: false,
};

const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Parses canonical 'HH:MM' into 24-hour components (falling back to `fallback` or now). */
export function parseTimeHHMM(
  value: string,
  fallback?: Date
): { hour24: number; minute: number } {
  if (HHMM_RE.test(value)) {
    const [hour24, minute] = value.split(':').map(Number);
    return { hour24, minute };
  }
  const ref = fallback ?? new Date();
  return { hour24: ref.getHours(), minute: ref.getMinutes() };
}

/** Formats 24-hour components into canonical 'HH:MM'. */
export function formatTimeHHMM(hour24: number, minute: number): string {
  return `${String(hour24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** Returns a copy of `baseDate` with its time-of-day replaced by `hhmm` (seconds/ms zeroed). */
export function applyTimeToDate(baseDate: Date, hhmm: string): Date {
  const { hour24, minute } = parseTimeHHMM(hhmm, baseDate);
  const next = new Date(baseDate);
  next.setHours(hour24, minute, 0, 0);
  return next;
}

/** Returns `pickedDate`'s calendar day with `prevDate`'s time-of-day preserved. */
export function mergeCalendarDate(prevDate: Date, pickedDate: Date): Date {
  const next = new Date(pickedDate);
  next.setHours(prevDate.getHours(), prevDate.getMinutes(), 0, 0);
  return next;
}

export interface TimeWheelProps {
  /** Canonical 24-hour 'HH:MM' value. */
  value: string;
  onChange: (hhmm: string) => void;
  use12Hours?: boolean;
  fontSize?: number;
  itemHeight?: number;
  testID?: string;
}

/**
 * Shared clock time wheel with continuous wrap-around on hours and minutes.
 * AM/PM remains a bounded 2-item wheel in 12-hour mode, and crossing 00 ↔ 59
 * on minutes leaves the hour untouched (independent columns).
 */
const TimeWheel: FC<TimeWheelProps> = ({
  value,
  onChange,
  use12Hours = false,
  fontSize = 24,
  itemHeight = TIME_WHEEL_ITEM_HEIGHT,
  testID,
}) => {
  const { t } = useTranslation();
  const appLocale = useAppLocale();
  const [textPrimary, borderSubtle] = useCSSVariable([
    '--color-text-primary',
    '--color-border-subtle',
  ]) as [string, string];

  const { hour24, minute } = parseTimeHHMM(value);
  const isPM = hour24 >= 12;
  const hourSlot = use12Hours ? hour24 % 12 : hour24;
  const hourMidOffset = use12Hours ? HOUR12_MID_OFFSET : HOUR24_MID_OFFSET;

  const periodOptions = useMemo<WheelPickerOption[]>(
    () => [
      { value: 'AM', text: t('time.am', { defaultValue: 'AM' }) },
      { value: 'PM', text: t('time.pm', { defaultValue: 'PM' }) },
    ],
    [t]
  );

  const hourOptions = useMemo<WheelPickerOption[]>(() => {
    const fmt = (n: number) =>
      appLocale
        ? formatLocalizedNumber(n, TWO_DIGIT_FORMAT_OPTIONS)
        : String(n).padStart(2, '0');
    if (use12Hours) {
      const labels = Array.from({ length: 12 }, (_, slot) =>
        fmt(slot === 0 ? 12 : slot)
      );
      return Array.from({ length: HOUR12_TOTAL }, (_, i) => ({
        value: i,
        text: labels[i % 12],
      }));
    }
    const labels = Array.from({ length: 24 }, (_, h) => fmt(h));
    return Array.from({ length: HOUR24_TOTAL }, (_, i) => ({
      value: i,
      text: labels[i % 24],
    }));
  }, [use12Hours, appLocale]);

  const minuteOptions = useMemo<WheelPickerOption[]>(() => {
    const fmt = (n: number) =>
      appLocale
        ? formatLocalizedNumber(n, TWO_DIGIT_FORMAT_OPTIONS)
        : String(n).padStart(2, '0');
    const labels = Array.from({ length: 60 }, (_, m) => fmt(m));
    return Array.from({ length: MINUTE_TOTAL }, (_, i) => ({
      value: i,
      text: labels[i % 60],
    }));
  }, [appLocale]);

  // Keep raw looped indices in state rather than rebasing on every render so
  // scrolling across a repetition boundary (e.g. 59 → 00) never snaps back.
  // Track the last seen prop values separately from last emitted values so an
  // internal re-render before the parent echoes `value` never reverts the wheel.
  const [hourIndex, setHourIndex] = useState(() => hourMidOffset + hourSlot);
  const [minuteIndex, setMinuteIndex] = useState(
    () => MINUTE_MID_OFFSET + minute
  );
  const [prevPropHour24, setPrevPropHour24] = useState(hour24);
  const [prevPropMinute, setPrevPropMinute] = useState(minute);
  const [lastEmittedHour24, setLastEmittedHour24] = useState(hour24);
  const [lastEmittedMinute, setLastEmittedMinute] = useState(minute);
  const [lastUse12Hours, setLastUse12Hours] = useState(use12Hours);

  if (use12Hours !== lastUse12Hours) {
    setLastUse12Hours(use12Hours);
    setPrevPropHour24(hour24);
    setLastEmittedHour24(hour24);
    setHourIndex(hourMidOffset + hourSlot);
  } else if (hour24 !== prevPropHour24) {
    setPrevPropHour24(hour24);
    if (hour24 !== lastEmittedHour24) {
      setLastEmittedHour24(hour24);
      setHourIndex(hourMidOffset + hourSlot);
    }
  }

  if (minute !== prevPropMinute) {
    setPrevPropMinute(minute);
    if (minute !== lastEmittedMinute) {
      setLastEmittedMinute(minute);
      setMinuteIndex(MINUTE_MID_OFFSET + minute);
    }
  }

  // Keep the latest {hour24, minute} in a ref for event handlers so rapid or
  // simultaneous hour + minute scrolls in the same frame compose cleanly.
  const latestTimeRef = useRef({ hour24, minute });
  useEffect(() => {
    latestTimeRef.current = { hour24, minute };
  }, [hour24, minute]);

  const indicatorStyle = useMemo(
    () => ({ backgroundColor: borderSubtle, borderRadius: 10 }),
    [borderSubtle]
  );

  const itemTextStyle = useMemo(
    () => ({ color: textPrimary, fontSize, fontWeight: '500' as const }),
    [textPrimary, fontSize]
  );

  const handleHourChange = (v: number | string) => {
    const index = Number(v);
    const current = latestTimeRef.current;
    const currentIsPM = current.hour24 >= 12;
    const nextHour24 = use12Hours
      ? (currentIsPM ? 12 : 0) + (index % 12)
      : index % 24;
    latestTimeRef.current = { ...current, hour24: nextHour24 };
    setLastEmittedHour24(nextHour24);
    setHourIndex(index);
    onChange(formatTimeHHMM(nextHour24, current.minute));
  };

  const handleMinuteChange = (v: number | string) => {
    const index = Number(v);
    const current = latestTimeRef.current;
    const nextMinute = index % 60;
    latestTimeRef.current = { ...current, minute: nextMinute };
    setLastEmittedMinute(nextMinute);
    setMinuteIndex(index);
    onChange(formatTimeHHMM(current.hour24, nextMinute));
  };

  const handlePeriodChange = (v: number | string) => {
    const current = latestTimeRef.current;
    const nextIsPM = v === 'PM';
    const nextHour24 = (nextIsPM ? 12 : 0) + (current.hour24 % 12);
    latestTimeRef.current = { ...current, hour24: nextHour24 };
    setLastEmittedHour24(nextHour24);
    onChange(formatTimeHHMM(nextHour24, current.minute));
  };

  const totalHeight = itemHeight * (1 + TIME_WHEEL_VISIBLE_REST * 2);

  return (
    <View
      testID={testID}
      style={{
        width: '100%',
        alignSelf: 'stretch',
        height: totalHeight,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <View
        style={{
          flexDirection: I18nManager.isRTL ? 'row-reverse' : 'row',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View style={{ width: 78 }}>
          <WheelPicker
            key={use12Hours ? 'hours-12' : 'hours-24'}
            value={hourIndex}
            options={hourOptions}
            onChange={handleHourChange}
            selectedIndicatorStyle={indicatorStyle}
            itemTextStyle={itemTextStyle}
            itemHeight={itemHeight}
            visibleRest={TIME_WHEEL_VISIBLE_REST}
            decelerationRate="fast"
            containerProps={{ testID: 'time-wheel-hours' }}
            flatListProps={{ testID: 'time-wheel-hours-list' }}
          />
        </View>

        <Text
          style={{
            color: textPrimary,
            fontSize,
            fontWeight: '500',
            marginHorizontal: 6,
          }}
        >
          :
        </Text>

        <View style={{ width: 78 }}>
          <WheelPicker
            value={minuteIndex}
            options={minuteOptions}
            onChange={handleMinuteChange}
            selectedIndicatorStyle={indicatorStyle}
            itemTextStyle={itemTextStyle}
            itemHeight={itemHeight}
            visibleRest={TIME_WHEEL_VISIBLE_REST}
            decelerationRate="fast"
            containerProps={{ testID: 'time-wheel-minutes' }}
            flatListProps={{ testID: 'time-wheel-minutes-list' }}
          />
        </View>
      </View>

      {use12Hours ? (
        <View style={{ width: 72, marginLeft: 10 }}>
          <WheelPicker
            value={isPM ? 'PM' : 'AM'}
            options={periodOptions}
            onChange={handlePeriodChange}
            selectedIndicatorStyle={indicatorStyle}
            itemTextStyle={itemTextStyle}
            itemHeight={itemHeight}
            visibleRest={TIME_WHEEL_VISIBLE_REST}
            decelerationRate="fast"
            containerProps={{ testID: 'time-wheel-period' }}
            flatListProps={{ testID: 'time-wheel-period-list' }}
          />
        </View>
      ) : null}
    </View>
  );
};

export default TimeWheel;
