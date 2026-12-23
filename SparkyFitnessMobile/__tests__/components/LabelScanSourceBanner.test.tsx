import React from 'react';
import { Platform } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

import LabelScanSourceBanner from '../../src/components/LabelScanSourceBanner';

describe('LabelScanSourceBanner', () => {
  const originalPlatformOS = Platform.OS;

  beforeEach(() => {
    Platform.OS = originalPlatformOS;
  });

  afterAll(() => {
    Platform.OS = originalPlatformOS;
  });

  it('shows iPhone copy on iOS', () => {
    Platform.OS = 'ios';
    const onRetry = jest.fn();

    const deviceBanner = render(
      <LabelScanSourceBanner source="device" onRetry={onRetry} />
    );
    expect(deviceBanner.getByTestId('label-scan-source').props.children).toBe(
      'Label read on this iPhone'
    );
    expect(
      deviceBanner.getByText('Read again with the server AI')
    ).toBeTruthy();

    const serverBanner = render(
      <LabelScanSourceBanner source="server" onRetry={onRetry} />
    );
    expect(serverBanner.getByTestId('label-scan-source').props.children).toBe(
      'Label read by the server AI'
    );
    expect(serverBanner.getByText('Read again on this iPhone')).toBeTruthy();
    fireEvent.press(serverBanner.getByTestId('label-scan-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('shows device-neutral copy on Android', () => {
    Platform.OS = 'android';
    const onRetry = jest.fn();

    const deviceBanner = render(
      <LabelScanSourceBanner source="device" onRetry={onRetry} />
    );
    expect(deviceBanner.getByTestId('label-scan-source').props.children).toBe(
      'Label read on this device'
    );

    const serverBanner = render(
      <LabelScanSourceBanner source="server" onRetry={onRetry} />
    );
    expect(serverBanner.getByText('Read again on this device')).toBeTruthy();
  });
});
