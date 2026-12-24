import React from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type {
  OnDeviceAvailabilityStatus,
  OnDeviceDownloadProgressEvent,
} from '../../modules/on-device-nutrition';

type ProgressListener = (event: OnDeviceDownloadProgressEvent) => void;
let progressListeners: ProgressListener[] = [];

jest.mock('../../modules/on-device-nutrition', () => ({
  __esModule: true,
  default: {
    isAvailable: jest.fn(),
    getAvailabilityStatus: jest.fn(),
    downloadModel: jest.fn(),
    addListener: jest.fn(),
    scanLabel: jest.fn(),
    scanSupplementLabel: jest.fn(),
  },
}));
jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));

import mockModuleImport from '../../modules/on-device-nutrition';
import { __resetOnDeviceLabelScanStateForTests } from '../../src/services/onDeviceLabelScan';
import { useOnDeviceLabelScanStatus } from '../../src/hooks/useOnDeviceLabelScanStatus';

const mockModule = mockModuleImport as unknown as {
  isAvailable: jest.Mock<boolean, []>;
  getAvailabilityStatus: jest.Mock<Promise<OnDeviceAvailabilityStatus>, []>;
  downloadModel: jest.Mock<Promise<'available' | 'unavailable'>, []>;
  addListener: jest.Mock<{ remove: jest.Mock }, [string, ProgressListener]>;
  scanLabel: jest.Mock;
  scanSupplementLabel: jest.Mock;
};

describe('useOnDeviceLabelScanStatus', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    __resetOnDeviceLabelScanStateForTests();
    progressListeners = [];
    mockModule.isAvailable.mockReturnValue(false);
    mockModule.getAvailabilityStatus.mockResolvedValue('downloadable');
    mockModule.downloadModel.mockResolvedValue('available');
    mockModule.addListener.mockImplementation((_event, cb) => {
      progressListeners.push(cb);
      return { remove: jest.fn() };
    });
  });

  it('refreshes status on mount and updates through downloadModel', async () => {
    let resolveDownload!: (value: 'available' | 'unavailable') => void;
    mockModule.downloadModel.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveDownload = resolve;
        })
    );

    const { result } = renderHook(() => useOnDeviceLabelScanStatus());

    await waitFor(() => expect(result.current.status).toBe('downloadable'));
    expect(result.current.isAvailable).toBe(false);

    let downloadPromise!: Promise<'available' | 'unavailable'>;
    act(() => {
      downloadPromise = result.current.downloadModel();
    });

    expect(result.current.status).toBe('downloading');

    act(() => {
      progressListeners.forEach((cb) =>
        cb({
          status: 'progress',
          bytesDownloaded: 20,
          totalBytesToDownload: 100,
        })
      );
    });

    expect(result.current.downloadProgress).toEqual({
      status: 'progress',
      bytesDownloaded: 20,
      totalBytesToDownload: 100,
    });

    await act(async () => {
      resolveDownload('available');
      await downloadPromise;
    });

    expect(result.current.status).toBe('available');
    expect(result.current.isAvailable).toBe(true);
    expect(result.current.downloadProgress).toBeNull();
  });

  it('refreshes on navigation focus and app foreground', async () => {
    let focusHandler: (() => void) | undefined;
    let appStateHandler: ((state: AppStateStatus) => void) | undefined;

    const appStateSpy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        appStateHandler = listener;
        return { remove: jest.fn() } as never;
      });

    const mockNav = {
      addListener: jest.fn((event: string, cb: () => void) => {
        if (event === 'focus') focusHandler = cb;
        return jest.fn();
      }),
    };

    mockModule.getAvailabilityStatus
      .mockResolvedValueOnce('unavailable')
      .mockResolvedValueOnce('downloadable')
      .mockResolvedValueOnce('available');

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <NavigationContext.Provider value={mockNav as never}>
        {children}
      </NavigationContext.Provider>
    );

    const { result } = renderHook(() => useOnDeviceLabelScanStatus(), {
      wrapper,
    });

    await waitFor(() => expect(result.current.status).toBe('unavailable'));

    await act(async () => {
      focusHandler?.();
    });
    await waitFor(() => expect(result.current.status).toBe('downloadable'));

    await act(async () => {
      appStateHandler?.('active');
    });
    await waitFor(() => expect(result.current.status).toBe('available'));

    appStateSpy.mockRestore();
  });
});
