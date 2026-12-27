import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PowerCurveResponse, PowerSample } from '@workspace/shared';
import CyclingPowerCard from '../../../src/components/exerciseStats/CyclingPowerCard';
import { initializeI18n } from '../../../src/localization';

const mockPreferences: { cycling_ftp_watts?: number | null } = {
  cycling_ftp_watts: null,
};
jest.mock('../../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({ preferences: mockPreferences }),
}));
const mockUpdatePreferences = jest.fn().mockResolvedValue({});
jest.mock('../../../src/services/api/preferencesApi', () => ({
  updatePreferences: (...args: unknown[]) => mockUpdatePreferences(...args),
  rememberPreferences: jest.fn().mockResolvedValue(undefined),
}));
let mockCurve: PowerCurveResponse | undefined;
jest.mock('../../../src/hooks/usePowerCurve', () => ({
  usePowerCurve: () => ({ data: mockCurve }),
}));
let mockWeight: number | undefined;
jest.mock('../../../src/hooks/useMeasurements', () => ({
  useLatestMeasurementsOnOrBefore: () => ({
    latestMeasurements: mockWeight ? { weight: mockWeight } : null,
  }),
}));

const START = Date.parse('2026-10-13T07:00:00Z');
const track = (seconds: number, power: number | null): PowerSample[] =>
  Array.from({ length: seconds }, (_, i) => ({
    t: new Date(START + i * 1000).toISOString(),
    power,
  }));

const renderCard = (points: PowerSample[]) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CyclingPowerCard points={points} entryDate="2026-10-13" />
    </QueryClientProvider>
  );

describe('CyclingPowerCard', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  beforeEach(() => {
    mockPreferences.cycling_ftp_watts = null;
    mockCurve = undefined;
    mockWeight = undefined;
    mockUpdatePreferences.mockClear();
  });

  it('renders nothing without power', () => {
    const screen = renderCard(track(600, null));
    expect(screen.queryByTestId('cycling-power-card')).toBeNull();
  });

  it('shows no zones without a threshold', () => {
    const screen = renderCard(track(600, 200));
    expect(screen.getByTestId('ride-power-no-ftp')).toBeTruthy();
    expect(screen.queryByTestId('ride-power-zones')).toBeNull();
    expect(screen.queryByTestId('ride-power-intensity')).toBeNull();
  });

  it('draws zones, intensity and power to weight from the estimate', () => {
    mockCurve = {
      durations: [1200],
      days: 90,
      recent: [
        {
          watts: 263,
          activityId: 'a',
          activityName: 'Ride',
          entryDate: '2026-10-01',
        },
      ],
      allTime: [null],
      recentRides: 1,
      totalRides: 1,
    };
    mockWeight = 80;
    const screen = renderCard(track(600, 200));
    expect(screen.getByTestId('ride-power-zones')).toBeTruthy();
    expect(screen.getByText(/threshold power of 250 W/)).toBeTruthy();
    expect(screen.getByText('Zone 7', { exact: false })).toBeTruthy();
    expect(screen.getByText('0.80')).toBeTruthy();
    expect(screen.getByText('2.50 W/kg')).toBeTruthy();
  });

  it("saves the rider's own threshold, not the running one", async () => {
    const screen = renderCard(track(600, 200));
    fireEvent.press(screen.getByTestId('ride-power-ftp-edit'));
    fireEvent.changeText(screen.getByTestId('ride-power-ftp-input'), '243');
    fireEvent.press(screen.getByTestId('ride-power-ftp-save'));
    await waitFor(() =>
      expect(mockUpdatePreferences.mock.calls[0]?.[0]).toEqual({
        cycling_ftp_watts: 243,
      })
    );
  });

  it('offers the 20 minute result, and saves it only when asked', async () => {
    const screen = renderCard(track(1200, 256));
    expect(mockUpdatePreferences).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId('ride-power-test-use'));
    await waitFor(() =>
      expect(mockUpdatePreferences.mock.calls[0]?.[0]).toEqual({
        cycling_ftp_watts: 243,
      })
    );
  });

  it('offers no editor on a server without the setting', () => {
    delete mockPreferences.cycling_ftp_watts;
    const screen = renderCard(track(600, 200));
    expect(screen.queryByTestId('ride-power-ftp-edit')).toBeNull();
  });
});
