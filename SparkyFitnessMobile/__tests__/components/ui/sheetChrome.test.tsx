import React from 'react';
import { Platform, Text } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useSheetEdgeInsets } from '../../../src/components/ui/sheetChrome';

jest.mock('react-native-screens', () => ({
  FullWindowOverlay: ({ children }: { children: React.ReactNode }) => children,
}));

const frame = { x: 0, y: 0, width: 951, height: 669 };

function Probe() {
  const { topInset, sheetStyle } = useSheetEdgeInsets();
  return (
    <Text testID="probe">{JSON.stringify({ topInset, ...sheetStyle })}</Text>
  );
}

const renderWith = (insets: {
  top: number;
  bottom: number;
  left: number;
  right: number;
}) =>
  render(
    <SafeAreaProvider initialMetrics={{ insets, frame }}>
      <Probe />
    </SafeAreaProvider>
  );

const setIosVersion = (version: string) =>
  Object.defineProperty(Platform, 'Version', {
    value: version,
    configurable: true,
  });

describe('useSheetEdgeInsets', () => {
  const original = Platform.Version;
  afterEach(() => setIosVersion(String(original)));

  it('moves the whole sheet off the vertical bar strip on the trailing edge in the wide pose', () => {
    setIosVersion('27.2');
    renderWith({ top: 0, bottom: 0, left: 0, right: 96 });
    expect(JSON.parse(screen.getByTestId('probe').props.children)).toEqual({
      topInset: 0,
      marginLeft: 0,
      marginRight: 96,
    });
  });

  it('clears the cutout through the top inset in the tall pose', () => {
    renderWith({ top: 82, bottom: 0, left: 0, right: 0 });
    expect(JSON.parse(screen.getByTestId('probe').props.children)).toEqual({
      topInset: 82,
      marginLeft: 0,
      marginRight: 0,
    });
  });

  it('does not move the sheet for a notched iPhone in landscape (side insets, no vertical bar)', () => {
    // Vertical bars arrived with iOS 27.1; an earlier system never shows them.
    setIosVersion('26.4');
    renderWith({ top: 0, bottom: 21, left: 59, right: 59 });
    expect(JSON.parse(screen.getByTestId('probe').props.children)).toEqual({
      topInset: 0,
      marginLeft: 0,
      marginRight: 0,
    });
  });
});
