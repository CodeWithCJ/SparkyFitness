import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { HeartRateZonesResponse } from '@workspace/shared';
import { useResolvedHeartRateZones } from '@/hooks/Settings/useHeartRateZones';
import { getHeartRateZones } from '@/api/Settings/heartRateZones';
import { getProfileData } from '@/api/Settings/profileService';
import { useAuth } from '@/hooks/useAuth';
import { preferencesKeys } from '@/api/keys/settings';
import { estimateMaxHrFromAge } from '@workspace/shared';

jest.mock('@/api/Settings/heartRateZones', () => ({
  getHeartRateZones: jest.fn(),
  updateHeartRateZones: jest.fn(),
}));
jest.mock('@/api/Settings/profileService', () => ({
  getProfileData: jest.fn(),
}));
jest.mock('@/hooks/useAuth', () => ({
  useAuth: jest.fn(),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, fallback: string) => fallback }),
}));

const response: HeartRateZonesResponse = {
  settings: {
    max_heart_rate: 188,
    resting_heart_rate: 77,
    method: 'custom',
    custom_floors: [30, 140, 152, 164, 176],
    display_zones: 4,
  },
  resolved: {
    max_hr: 188,
    max_hr_source: 'user',
    resting_hr: 77,
    method: 'custom',
    effective_method: 'custom',
    zones: [
      { zone: 1, lower_bpm: 30, upper_bpm: 139 },
      { zone: 2, lower_bpm: 140, upper_bpm: 151 },
      { zone: 3, lower_bpm: 152, upper_bpm: 163 },
      { zone: 4, lower_bpm: 164, upper_bpm: 175 },
      { zone: 5, lower_bpm: 176, upper_bpm: null },
    ],
  },
};

const setup = (timezone?: string, existingClient?: QueryClient) => {
  const client =
    existingClient ??
    new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return {
    client,
    ...renderHook(() => useResolvedHeartRateZones(timezone), { wrapper }),
  };
};

describe('useResolvedHeartRateZones', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useAuth).mockReturnValue({
      user: { id: 'u1', activeUserId: 'u1' },
    } as ReturnType<typeof useAuth>);
  });

  it('uses the shared defaults until the person zones load', () => {
    jest.mocked(getHeartRateZones).mockReturnValue(new Promise(() => {}));
    const { result } = setup();
    expect(result.current.isDefault).toBe(true);
    expect(result.current.displayZones).toBe(5);
    expect(result.current.bands).toHaveLength(5);
  });

  it('follows the saved zones and the four-tier choice', async () => {
    jest.mocked(getHeartRateZones).mockResolvedValue(response);
    const { result } = setup();
    await waitFor(() => expect(result.current.isDefault).toBe(false));
    expect(result.current.bands.map((b) => b.tier)).toEqual([
      'light',
      'moderate',
      'vigorous',
      'peak',
    ]);
    expect(result.current.bands[0]?.lowerBpm).toBe(30);
  });

  it('keeps the person zones when a background refetch fails', async () => {
    jest.mocked(getHeartRateZones).mockResolvedValueOnce(response);
    const { result, client } = setup();
    await waitFor(() => expect(result.current.isDefault).toBe(false));

    jest.mocked(getHeartRateZones).mockRejectedValueOnce(new Error('offline'));
    await client.refetchQueries({ queryKey: ['preferences'] }).catch(() => {});
    await waitFor(() =>
      expect(
        client.getQueryState(['preferences', 'heart-rate-zones'])?.status
      ).toBe('error')
    );
    expect(result.current.isDefault).toBe(false);
    expect(result.current.resolved.maxHr).toBe(188);
  });

  it('resolves target user zones from profile when acting on behalf and skips owner-only HR zones endpoint', async () => {
    jest.mocked(useAuth).mockReturnValue({
      user: { id: 'delegate-1', activeUserId: 'target-2' },
    } as ReturnType<typeof useAuth>);
    jest.mocked(getProfileData).mockResolvedValue({
      id: 'target-2',
      full_name: 'Family Member',
      phone_number: null,
      date_of_birth: '1986-01-01',
      bio: null,
      avatar_url: null,
      gender: null,
      menstruation_status: null,
      target_weight: null,
      target_body_fat_percentage: null,
      target_weight_date: null,
    });

    // Seed cache with the delegate's own custom zones to verify they are never
    // leaked onto the target user's view.
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    client.setQueryData(preferencesKeys.heartRateZones(), response);

    const { result } = setup('UTC', client);
    await waitFor(() => expect(result.current.isDefault).toBe(false));

    expect(getHeartRateZones).not.toHaveBeenCalled();
    expect(getProfileData).toHaveBeenCalledTimes(1);
    // 1986-01-01 -> age-derived max HR (not delegate's custom 188 / floor 30)
    const nowYear = new Date().getUTCFullYear();
    expect(result.current.resolved.maxHrSource).toBe('age');
    expect(result.current.resolved.maxHr).toBe(
      estimateMaxHrFromAge(nowYear - 1986)
    );
    expect(result.current.resolved.effectiveMethod).toBe('percent_max');
    expect(result.current.displayZones).toBe(5);
    expect(result.current.bands[0]?.lowerBpm).not.toBe(30);
  });

  it('resolves fallback 190 bpm zones when target user profile has no date_of_birth', async () => {
    jest.mocked(useAuth).mockReturnValue({
      user: { id: 'delegate-1', activeUserId: 'target-3' },
    } as ReturnType<typeof useAuth>);
    jest.mocked(getProfileData).mockResolvedValue({
      id: 'target-3',
      full_name: 'No DOB User',
      phone_number: null,
      date_of_birth: null,
      bio: null,
      avatar_url: null,
      gender: null,
      menstruation_status: null,
      target_weight: null,
      target_body_fat_percentage: null,
      target_weight_date: null,
    });

    const { result } = setup('UTC');
    await waitFor(() => expect(result.current.isDefault).toBe(false));

    expect(getHeartRateZones).not.toHaveBeenCalled();
    expect(result.current.resolved.maxHr).toBe(190);
    expect(result.current.resolved.maxHrSource).toBe('fallback');
  });
});
