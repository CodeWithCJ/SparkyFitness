import { useMemo, type FC } from 'react';
import { View } from 'react-native';
import { timeStringToDate, dateToTimeString } from './TimeSheet';
import TimeWheel from './TimeWheel';

/**
 * Shared large time wheel used by BOTH the dedicated time sheet and the
 * inline Create flow (apedley: "stack the two components").
 *
 * LAYOUT (based on react-native-ui-datepicker 3.1.2 source):
 * - The time view is built from a horizontal `ScrollView (scrollEnabled:false)`
 *   → a `timePickerContainer` that is HARDCODED to width/height 150
 *   (`CONTAINER_HEIGHT / 2`), holding two `flex:1` wheel columns (hours /
 *   minutes). The selected indicator is `width:'100%'` of each column, and the
 *   vertical wheel is an `Animated.FlatList` whose width is inherited from the
 *   parent. In other words EVERY horizontal pixel of the time wheel comes from
 *   the parent width — if the parent doesn't stretch the picker, the columns
 *   collapse and the wheel is invisible.
 * - `containerHeight` is applied only as `height` on the outer Calendar
 *   wrapper around the active view; it does NOT size the time box (which is
 *   the fixed 150 from the CONTAINER_HEIGHT enum). We therefore do not lean on
 *   it to make the wheel visible — the full-width stretch below is what does.
 *
 * WHY the wheel was blank on physical Android (device re-test after removing
 * the old transform-scale *also* stayed blank): the previous wrapper used
 * `alignItems:'center'`, so the picker root was NOT stretched across the
 * available width; it shrank to content width and, because the inner wheels
 * are `flex:1` children inheriting that collapsed width, their columns (and
 * rows) got ~0 width → an empty region. The fix owns an explicit FULL-WIDTH
 * contract on the shared wheel root (same effective layout as the app's
 * existing `TimeSheet`, which renders the picker directly under a
 * full-width `BottomSheetView`).
 */
/** Fixed vertical space the wheel region occupies in the sheets. */
export const TIME_WHEEL_WRAPPER_HEIGHT = 220;

export interface MealTypeTimeWheelProps {
  /** Current HH:MM value; null/'' seeds the wheel with the current time. */
  value: string | null | undefined;
  onChange: (hhmm: string) => void;
  testID?: string;
}

/**
 * The ONE large time wheel shared by the dedicated time sheet and the inline
 * Create flow.
 *
 * Presentation is 24-hour (hours 00–23, minutes 00–59) — no AM/PM third
 * column — matching the maintainer mockup; the persisted value is always
 * canonical "HH:MM". Date handling is centralised here using the SAME
 * conversion helpers as the app's `TimeSheet` (single implementation).
 */
const MealTypeTimeWheel: FC<MealTypeTimeWheelProps> = ({
  value,
  onChange,
  testID,
}) => {
  // Memoized so typing in the Create Name field never re-seeds the wheel:
  // `value` (HH:MM) → canonical HH:MM, ''/null → current time.
  const seededValue = useMemo(
    () => dateToTimeString(timeStringToDate(value ?? '')),
    [value]
  );

  return (
    <View
      style={{
        // Full width + stretch so the wheel columns always get full horizontal space.
        width: '100%',
        alignSelf: 'stretch',
        height: TIME_WHEEL_WRAPPER_HEIGHT,
      }}
      testID={testID}
    >
      <TimeWheel
        value={seededValue}
        use12Hours={false}
        fontSize={28}
        onChange={onChange}
      />
    </View>
  );
};

export default MealTypeTimeWheel;
