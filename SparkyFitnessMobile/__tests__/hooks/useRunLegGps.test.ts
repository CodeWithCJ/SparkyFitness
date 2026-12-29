import { act, renderHook, waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';
import { useRunLegGps } from '../../src/hooks/useRunLegGps';

jest.mock('expo-location', () => ({
  Accuracy: { BestForNavigation: 6 },
  requestForegroundPermissionsAsync: jest.fn(),
  watchPositionAsync: jest.fn(),
}));
jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));

const permission = jest.mocked(Location.requestForegroundPermissionsAsync);
const watch = jest.mocked(Location.watchPositionAsync);

describe('useRunLegGps', () => {
  let emit: (latitude: number, seconds: number) => void;
  const remove = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    permission.mockResolvedValue({ granted: true } as never);
    watch.mockImplementation(async (_options, callback) => {
      emit = (latitude, seconds) =>
        callback({
          timestamp: seconds * 1000,
          coords: { latitude, longitude: 0, accuracy: 5 },
        } as never);
      return { remove };
    });
  });

  it('counts the distance and ends the leg once', async () => {
    const onReached = jest.fn();
    const { result, unmount } = renderHook(() =>
      useRunLegGps('1', 100, onReached)
    );
    await waitFor(() => expect(watch).toHaveBeenCalled());
    // About 55.6 m for each 0.0005 degrees of latitude.
    act(() => emit(0, 0));
    act(() => emit(0.0005, 15));
    expect(onReached).not.toHaveBeenCalled();
    act(() => emit(0.001, 30));
    act(() => emit(0.0015, 45));
    expect(onReached).toHaveBeenCalledTimes(1);
    expect(result.current.meters).toBeGreaterThan(100);
    unmount();
    expect(remove).toHaveBeenCalled();
  });

  it('leaves the leg to be ended by hand without permission', async () => {
    permission.mockResolvedValue({ granted: false } as never);
    const { result } = renderHook(() => useRunLegGps('1', 100, jest.fn()));
    await waitFor(() => expect(result.current.unavailable).toBe(true));
    expect(watch).not.toHaveBeenCalled();
  });
});
