import { renderHook } from '@testing-library/react-native';
import { useAddMenuItemAvailable } from '../../src/hooks/useAddMenuItemAvailable';

let mockTypes: string[] = [];
let mockFeaturesOff = new Set<string>();
jest.mock('../../src/hooks/useManualSyncProviders', () => ({
  useManualSyncProviders: () => ({
    rows: [],
    types: mockTypes,
    isLoading: false,
  }),
}));
let mockAiSetting: { service_type: string } | null = { service_type: 'openai' };
jest.mock('../../src/hooks/useActiveAiServiceSetting', () => ({
  useActiveAiServiceSetting: () => ({ data: mockAiSetting }),
}));
jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({
    isEnabled: (key: string) => !mockFeaturesOff.has(key),
  }),
}));

describe('useAddMenuItemAvailable', () => {
  beforeEach(() => {
    mockTypes = [];
    mockFeaturesOff = new Set();
    mockAiSetting = { service_type: 'openai' };
  });

  it('offers Describe Meal only while an AI service is configured', () => {
    const { result, rerender } = renderHook(() => useAddMenuItemAvailable());
    expect(result.current('describeMeal')).toBe(true);
    mockAiSetting = null;
    rerender({});
    expect(result.current('describeMeal')).toBe(false);
  });

  it('offers a sync item only while its service is connected', () => {
    mockTypes = ['garmin'];
    const { result } = renderHook(() => useAddMenuItemAvailable());
    expect(result.current('sync:garmin')).toBe(true);
    expect(result.current('sync:hevy')).toBe(false);
  });

  it('offers Sync all while at least one service is connected', () => {
    const { result, rerender } = renderHook(() => useAddMenuItemAvailable());
    expect(result.current('syncAll')).toBe(false);
    mockTypes = ['strava'];
    rerender({});
    expect(result.current('syncAll')).toBe(true);
  });

  it('still follows the optional features for the other items', () => {
    mockFeaturesOff = new Set(['oralCare']);
    const { result } = renderHook(() => useAddMenuItemAvailable());
    expect(result.current('oralCare')).toBe(false);
    expect(result.current('mood')).toBe(true);
  });

  it('offers Blood Pressure and Lab Results only while their features are on', () => {
    mockFeaturesOff = new Set(['bloodPressure', 'labResults']);
    const { result } = renderHook(() => useAddMenuItemAvailable());
    expect(result.current('bloodPressure')).toBe(false);
    expect(result.current('labResults')).toBe(false);

    mockFeaturesOff = new Set();
    const { result: enabled } = renderHook(() => useAddMenuItemAvailable());
    expect(enabled.current('bloodPressure')).toBe(true);
    expect(enabled.current('labResults')).toBe(true);
  });
});
