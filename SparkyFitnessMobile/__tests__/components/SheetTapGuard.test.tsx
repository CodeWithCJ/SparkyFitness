import React from 'react';
import { Platform, Text } from 'react-native';
import { render } from '@testing-library/react-native';
import { Gesture } from 'react-native-gesture-handler';
import { SheetTapGuard } from '../../src/components/ui/sheetChrome';

jest.mock('uniwind', () => ({ useUniwind: () => ({ theme: 'light' }) }));

describe('SheetTapGuard', () => {
  const originalOS = Platform.OS;
  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { value: originalOS });
    jest.restoreAllMocks();
  });

  it('puts a gesture on the sheet content on Android, so a tap on a gap does not reach the backdrop', () => {
    Object.defineProperty(Platform, 'OS', { value: 'android' });
    const manual = jest.spyOn(Gesture, 'Manual');
    const { getByText } = render(
      <SheetTapGuard>
        <Text>Sheet body</Text>
      </SheetTapGuard>
    );
    expect(getByText('Sheet body')).toBeTruthy();
    expect(manual).toHaveBeenCalledTimes(1);
  });

  it('leaves iOS sheets alone (their content panning already holds the tap)', () => {
    Object.defineProperty(Platform, 'OS', { value: 'ios' });
    const manual = jest.spyOn(Gesture, 'Manual');
    const { getByText } = render(
      <SheetTapGuard>
        <Text>Sheet body</Text>
      </SheetTapGuard>
    );
    expect(getByText('Sheet body')).toBeTruthy();
    expect(manual).not.toHaveBeenCalled();
  });
});
