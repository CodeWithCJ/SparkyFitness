import { renderHook, waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';
import { useHeatConditions } from '../../src/hooks/useHeatConditions';
import { fetchWeatherConditions } from '../../src/services/api/weatherApi';
import { createTestQueryClient, createQueryWrapper } from './queryTestUtils';

jest.mock('expo-location', () => ({
  getForegroundPermissionsAsync: jest.fn(),
  getLastKnownPositionAsync: jest.fn(),
}));
jest.mock('../../src/services/api/weatherApi', () => ({
  fetchWeatherConditions: jest.fn(),
}));
jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));

const permission = jest.mocked(Location.getForegroundPermissionsAsync);
const lastKnown = jest.mocked(Location.getLastKnownPositionAsync);
const fetchConditions = jest.mocked(fetchWeatherConditions);

const hour = (
  temperatureCelsius: number | null,
  dewPointCelsius: number | null
) => ({
  time: '2026-07-15T14:00:00.000Z',
  temperatureCelsius,
  dewPointCelsius,
  humidityPercent: 60,
});

const renderHeat = (enabled = true) =>
  renderHook(() => useHeatConditions(enabled), {
    wrapper: createQueryWrapper(createTestQueryClient()),
  });

beforeEach(() => {
  jest.clearAllMocks();
  permission.mockResolvedValue({ granted: true } as never);
  lastKnown.mockResolvedValue({
    coords: { latitude: 48.137, longitude: 11.575 },
  } as never);
  fetchConditions.mockResolvedValue({
    configured: true,
    hours: [hour(29, 21)],
  });
});

describe('useHeatConditions', () => {
  it('turns the current hour into a pace adjustment', async () => {
    const { result } = renderHeat();
    await waitFor(() => expect(result.current).not.toBeNull());
    expect(result.current).toEqual({
      temperatureCelsius: 29,
      dewPointCelsius: 21,
      adjustment: { kind: 'adjust', percent: 6, sumF: 154 },
    });
    expect(fetchConditions).toHaveBeenCalledWith(48.137, 11.575);
  });

  it('never asks for location access and stays empty without it', async () => {
    permission.mockResolvedValue({ granted: false } as never);
    const { result } = renderHeat();
    await waitFor(() => expect(permission).toHaveBeenCalled());
    expect(lastKnown).not.toHaveBeenCalled();
    expect(fetchConditions).not.toHaveBeenCalled();
    expect(result.current).toBeNull();
  });

  it('stays empty with no last known place', async () => {
    lastKnown.mockResolvedValue(null);
    const { result } = renderHeat();
    await waitFor(() => expect(lastKnown).toHaveBeenCalled());
    expect(fetchConditions).not.toHaveBeenCalled();
    expect(result.current).toBeNull();
  });

  it('is null without a weather provider or a dew point', async () => {
    fetchConditions.mockResolvedValue({ configured: false });
    const none = renderHeat();
    await waitFor(() => expect(fetchConditions).toHaveBeenCalled());
    expect(none.result.current).toBeNull();

    fetchConditions.mockResolvedValue({
      configured: true,
      hours: [hour(29, null)],
    });
    const noDew = renderHeat();
    await waitFor(() => expect(fetchConditions).toHaveBeenCalledTimes(2));
    expect(noDew.result.current).toBeNull();
  });

  it('does nothing while switched off', async () => {
    const { result } = renderHeat(false);
    expect(result.current).toBeNull();
    expect(permission).not.toHaveBeenCalled();
  });
});
