import { useState } from 'react';
import { useWindowDimensions, type LayoutChangeEvent } from 'react-native';

// A tablet can still show the table inside a narrow card. Use the window
// only until the table has reported its own width.
export function useWorkoutTableWidth(hasPrevious = false) {
  const { width, fontScale } = useWindowDimensions();
  const [tableWidth, setTableWidth] = useState(0);
  const onLayout = ({ nativeEvent }: LayoutChangeEvent) =>
    setTableWidth(nativeEvent.layout.width);
  const effectiveWidth = (tableWidth || width - 64) / fontScale;
  // The set, effort, action and padding use 140pt. Keep 64pt for a
  // decimal weight, with at least 32 scaled points each for Prev and Reps.
  const cramped = hasPrevious && tableWidth < 140 + 64 + 2 * 32 * fontScale;
  return {
    effectiveWidth,
    // Once laid out, fixed set and effort cells constrain even a wide tablet.
    stackSets:
      effectiveWidth < 220 || (tableWidth > 0 && (fontScale > 1.3 || cramped)),
    fontScale,
    onLayout,
  };
}
