import React from 'react';
import { Dimensions, View } from 'react-native';
import { type render, within } from '@testing-library/react-native';

const stripTestId = 'test-live-daily-totals';

export function mockLiveDailyTotalsStrip() {
  return {
    ...jest.requireActual('../../../src/components/LiveDailyTotalsStrip'),
    __esModule: true,
    default: ({ className }: { className?: string }) => (
      <View testID={stripTestId} className={className} />
    ),
  };
}

export function testLiveDailyTotalsLayout<P>(
  renderScreen: () => ReturnType<typeof render>,
  scrollViewType: React.ComponentType<P>,
  scrollMargins: string
) {
  it.each([
    [1, false],
    [1.15, false],
    [3.571, true],
  ])('places live daily totals at font scale %s', (fontScale, withinScroll) => {
    const dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({
      width: 360,
      height: 800,
      scale: 3,
      fontScale,
    });
    try {
      const screen = renderScreen();
      const totals = screen.getByTestId(stripTestId);
      const [scrollView] = screen.UNSAFE_getAllByType(scrollViewType);
      expect(within(scrollView).queryByTestId(stripTestId)).toBe(
        withinScroll ? totals : null
      );
      if (withinScroll) {
        expect(scrollView.props.keyboardShouldPersistTaps).toBe('handled');
      }
      expect(totals.props.className).toBe(
        withinScroll ? scrollMargins : undefined
      );
    } finally {
      dimensions.mockRestore();
    }
  });
}
