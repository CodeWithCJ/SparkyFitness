import { useState } from 'react';
import { type LayoutChangeEvent, useWindowDimensions } from 'react-native';
import { READABLE_CONTENT_MAX_WIDTH } from '../ReadableWidthLayout';

export function useFoodResultLayout() {
  const { width, fontScale } = useWindowDimensions();
  const [rowWidth, setRowWidth] = useState(0);
  // Measure the whole row, including its thumbnail. The navigator's column
  // is the best estimate before layout; an inset list can be narrower.
  const availableWidth =
    rowWidth || Math.min(width, READABLE_CONTENT_MAX_WIDTH);
  return {
    stacked: availableWidth / fontScale < 270,
    onLayout: (event: LayoutChangeEvent) =>
      setRowWidth(event.nativeEvent.layout.width),
  };
}
