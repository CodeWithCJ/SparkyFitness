import { useState } from 'react';
import { useWindowDimensions, type LayoutChangeEvent } from 'react-native';

// A tablet can still show the table inside a narrow card. Use the window
// only until the table has reported its own width.
export function useWorkoutTableWidth(hasPrevious = false) {
  const { width, fontScale } = useWindowDimensions();
  const [tableWidth, setTableWidth] = useState(0);
  const onLayout = ({ nativeEvent }: LayoutChangeEvent) =>
    setTableWidth(nativeEvent.layout.width);
  const cardWidth = (width - 64) / fontScale;
  const effectiveWidth = tableWidth > 0 ? tableWidth / fontScale : cardWidth;
  const needsStack = (space: number) => fontScale > 1.3 || space < 220;
  // The set, effort, action and padding use 140pt. Keep 64pt for a
  // decimal weight, with at least 32 scaled points each for Prev and Reps.
  const cramped =
    hasPrevious && tableWidth > 0 && tableWidth < 140 + 64 + 2 * 32 * fontScale;
  return {
    effectiveWidth,
    stackSummary: needsStack(cardWidth),
    stackSets: needsStack(effectiveWidth) || cramped,
    fontScale,
    onLayout,
  };
}
