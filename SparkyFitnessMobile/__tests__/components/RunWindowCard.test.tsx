import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { programStatus, type WeatherConditionsHour } from '@workspace/shared';
import RunWindowCard from '../../src/components/recording/RunWindowCard';
import { fetchWeatherConditions } from '../../src/services/api/weatherApi';
import { readLastKnownPlace } from '../../src/hooks/useHeatConditions';
import { useRunProgram } from '../../src/services/runProgramService';
import {
  createQueryWrapper,
  createTestQueryClient,
} from '../hooks/queryTestUtils';

jest.mock('../../src/services/runProgramService', () => ({
  useRunProgram: jest.fn(),
}));
jest.mock('../../src/services/api/weatherApi', () => ({
  fetchWeatherConditions: jest.fn(),
}));
jest.mock('../../src/hooks/useHeatConditions', () => ({
  readLastKnownPlace: jest.fn(),
}));
jest.mock('../../src/services/storage', () => ({
  getActiveServerConfig: jest.fn(() => Promise.resolve({ id: 'server' })),
}));
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({ preferences: { time_format: 'HH:mm' } }),
}));
jest.mock('../../src/hooks/useTemperatureUnit', () => ({
  useTemperatureUnit: () => 'celsius',
}));
jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));

const fetchConditions = jest.mocked(fetchWeatherConditions);
const place = jest.mocked(readLastKnownPlace);

const program = (enabled = true): ReturnType<typeof useRunProgram> => ({
  status: programStatus({ programId: 'beginner5k', next: 4 })!,
  enabled,
  lastAdjustment: null,
  schedule: { days: [], startDay: null, endDay: null },
  doneDay: null,
  pendingEffort: null,
  effortSuggestion: null,
  program: null,
  loaded: true,
  isError: false,
  refetch: jest.fn(() => Promise.resolve()),
});

const hour = (h: number): WeatherConditionsHour => ({
  time: new Date(2026, 6, 15, h).toISOString(),
  temperatureCelsius: h < 12 ? 12 : 33,
  dewPointCelsius: h < 12 ? 5 : 23,
  humidityPercent: 60,
  windSpeedMps: 2,
  precipitationProbability: 0,
  weatherCode: 1,
});

const show = () =>
  render(<RunWindowCard />, {
    wrapper: createQueryWrapper(createTestQueryClient()),
  });

beforeEach(async () => {
  jest.useFakeTimers({ advanceTimers: true });
  jest.setSystemTime(new Date(2026, 6, 15, 6, 0));
  jest.clearAllMocks();
  await AsyncStorage.clear();
  jest.mocked(useRunProgram).mockReturnValue(program());
  place.mockResolvedValue({ lat: 29.76, lon: -95.37 });
  fetchConditions.mockResolvedValue({
    configured: true,
    hours: [hour(7), hour(15)],
  });
});

afterEach(() => jest.useRealTimers());

it('says when to run and shows the hours on a tap', async () => {
  show();
  const line = await screen.findByText('Best at 07:00 to 08:00: 12°C, dry.');
  expect(screen.queryByText('15:00')).toBeNull();
  fireEvent.press(line);
  expect(screen.getByText('15:00')).toBeTruthy();
  expect(fetchConditions).toHaveBeenCalledWith(29.76, -95.37, 36);
});

it('says rain or snow, not rain, on a day below freezing', async () => {
  const snowy = (h: number): WeatherConditionsHour => ({
    ...hour(h),
    temperatureCelsius: -5,
    dewPointCelsius: -7,
    precipitationProbability: 80,
    weatherCode: 73,
  });
  fetchConditions.mockResolvedValue({
    configured: true,
    hours: [snowy(7), snowy(15)],
  });
  show();
  expect(await screen.findByText(/Rain or snow likely all day\./)).toBeTruthy();
});

it('does not ask again within the hour', async () => {
  show().unmount();
  await waitFor(() => expect(fetchConditions).toHaveBeenCalledTimes(1));
  await waitFor(async () =>
    expect(await AsyncStorage.getItem('@RunWindow:forecast')).not.toBeNull()
  );
  show();
  await screen.findByTestId('run-window-card');
  expect(fetchConditions).toHaveBeenCalledTimes(1);
});

it.each([
  [
    'no program',
    () => jest.mocked(useRunProgram).mockReturnValue(program(false)),
  ],
  ['no place', () => place.mockResolvedValue(null)],
  [
    'no provider',
    () => fetchConditions.mockResolvedValue({ configured: false }),
  ],
  ['no answer', () => fetchConditions.mockRejectedValue(new Error('offline'))],
  [
    'an older server',
    () =>
      fetchConditions.mockResolvedValue({
        configured: true,
        hours: [{ ...hour(7), weatherCode: undefined }],
      }),
  ],
])('shows nothing with %s', async (_name, arrange) => {
  arrange();
  show();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(screen.queryByTestId('run-window-card')).toBeNull();
});
