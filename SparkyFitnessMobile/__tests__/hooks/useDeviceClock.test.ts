import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';

import {
  useDeviceTimezone,
  useNowMs,
  useToday,
} from '../../src/hooks/useDeviceClock';
import { getDeviceTimezone, getTodayDate } from '../../src/utils/dateUtils';

jest.mock('../../src/utils/dateUtils', () => ({
  getTodayDate: jest.fn(),
  getDeviceTimezone: jest.fn(),
}));

const mockToday = getTodayDate as jest.Mock;
const mockZone = getDeviceTimezone as jest.Mock;

describe('useDeviceClock', () => {
  let appStateHandler: ((state: string) => void) | undefined;
  const remove = jest.fn();

  beforeEach(() => {
    jest.useFakeTimers();
    mockToday.mockReturnValue('2026-11-30');
    mockZone.mockReturnValue('America/New_York');
    remove.mockClear();
    appStateHandler = undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((
      _type: string,
      handler: (state: string) => void
    ) => {
      appStateHandler = handler;
      return { remove };
    }) as never);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('moves to the new day after the 30 s poll', () => {
    const { result } = renderHook(() => useToday());
    expect(result.current).toBe('2026-11-30');

    mockToday.mockReturnValue('2026-12-01');
    act(() => {
      jest.advanceTimersByTime(30_000);
    });

    expect(result.current).toBe('2026-12-01');
  });

  it('moves the clock on past a minute after the poll', () => {
    jest.setSystemTime(new Date('2026-11-30T10:00:10Z'));
    const { result } = renderHook(() => useNowMs());
    expect(result.current).toBe(Date.parse('2026-11-30T10:00:00Z'));

    act(() => {
      jest.advanceTimersByTime(60_000);
    });

    expect(result.current).toBe(Date.parse('2026-11-30T10:01:00Z'));
  });

  it('picks up a changed time zone', () => {
    const { result } = renderHook(() => useDeviceTimezone());

    mockZone.mockReturnValue('America/Chicago');
    act(() => {
      jest.advanceTimersByTime(30_000);
    });

    expect(result.current).toBe('America/Chicago');
  });

  it('reads again at once when the app returns to the foreground, and not while away', () => {
    const { result } = renderHook(() => useToday());

    act(() => appStateHandler?.('background'));
    mockToday.mockReturnValue('2026-12-01');
    act(() => {
      jest.advanceTimersByTime(120_000);
    });
    expect(result.current).toBe('2026-11-30');

    act(() => appStateHandler?.('active'));
    expect(result.current).toBe('2026-12-01');
  });

  it('shares one listener and cleans up when the last hook unmounts', () => {
    const addListener = AppState.addEventListener as jest.Mock;
    addListener.mockClear();
    const a = renderHook(() => useToday());
    const b = renderHook(() => useDeviceTimezone());
    expect(addListener.mock.calls.length).toBe(1);

    a.unmount();
    expect(remove).not.toHaveBeenCalled();
    b.unmount();
    expect(remove).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });
});
