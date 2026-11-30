import { renderHook } from '@testing-library/react';
import { useCheckInLogic } from '@/hooks/CheckIn/useCheckInLogic';

// #3848: Garmin syncs store each day's stress readings as one text value of
// the "Raw Stress Data" category, for the stress chart. The check-in must not
// offer it as a field (a value saved there would be a second series for the
// day) nor list it among recent measurements.

const stressCategory = {
  id: 'cat-stress',
  name: 'Raw Stress Data',
  display_name: null,
  measurement_type: 'JSON',
  data_type: 'text',
  frequency: 'Daily',
};
const moodCategory = {
  id: 'cat-mood',
  name: 'Mood notes',
  display_name: null,
  measurement_type: 'N/A',
  data_type: 'text',
  frequency: 'Daily',
};
const hrvCategory = {
  id: 'cat-hrv',
  name: 'HRV',
  display_name: null,
  measurement_type: 'ms',
  data_type: 'numeric',
  frequency: 'Daily',
};
const series = `{${Array.from(
  { length: 20 },
  (_, i) => `"{\\"timestamp\\":${1780000000000 + i * 180000},\\"value\\":30}"`
).join(',')}}`;

const mockCustomCategories = [stressCategory, moodCategory, hrvCategory];
const mockExistingCustom = [
  { id: 'e1', category_id: 'cat-stress', value: series, notes: '' },
  { id: 'e2', category_id: 'cat-mood', value: 'calm', notes: '' },
];
const mockRecentCustom = [
  {
    id: 'r1',
    category_id: 'cat-stress',
    entry_date: '2026-05-15',
    entry_hour: null,
    entry_timestamp: '2026-05-15T12:00:00.000Z',
    value: series,
    custom_categories: stressCategory,
  },
  {
    id: 'r2',
    category_id: 'cat-hrv',
    entry_date: '2026-05-15',
    entry_hour: null,
    entry_timestamp: '2026-05-15T08:00:00.000Z',
    value: '41',
    custom_categories: hrvCategory,
  },
  // A series under a category whose name and unit were changed by hand.
  {
    id: 'r3',
    category_id: 'cat-renamed',
    entry_date: '2026-05-14',
    entry_hour: null,
    entry_timestamp: '2026-05-14T12:00:00.000Z',
    value: series,
    custom_categories: {
      id: 'cat-renamed',
      name: 'My stress',
      measurement_type: 'text',
      data_type: 'text',
      frequency: 'Daily',
    },
  },
];

const mutation = () => ({ mutateAsync: jest.fn(), isPending: false });

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, defaultValue?: string) => defaultValue ?? key,
  }),
}));
jest.mock('react-router-dom', () => ({
  useSearchParams: () => [new URLSearchParams('date=2026-05-15')],
}));
jest.mock('@/hooks/use-toast', () => ({ toast: jest.fn() }));
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'u1', activeUserId: 'u1' } }),
}));
jest.mock('@/hooks/Settings/useWebFeatures', () => ({
  useWebFeatures: () => ({ hiddenCustomCategories: new Set<string>() }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    weightUnit: 'kg',
    measurementUnit: 'cm',
    formatDateInUserTimezone: (date: string) => date,
    bodyFatAlgorithm: 'us_navy',
    timezone: 'UTC',
  }),
}));
jest.mock('@/api/CheckIn/checkInService', () => ({
  getMostRecentMeasurement: jest.fn(),
}));
jest.mock('@/api/Admin/userManagementService', () => ({
  userManagementService: { getUserProfile: jest.fn() },
}));
jest.mock('@/hooks/CheckIn/useCheckIn', () => ({
  useCustomCategories: () => ({ data: mockCustomCategories }),
  useDeleteCustomMeasurementMutation: () => mutation(),
  useCheckInMeasurementsForDate: () => ({ data: undefined }),
  useLatestCheckInMeasurements: () => ({ data: undefined }),
  useExistingCustomMeasurements: () => ({ data: mockExistingCustom }),
  useLatestManualCustomEntriesOnOrBefore: () => ({ data: [] }),
  useRecentCustomMeasurements: () => ({ data: mockRecentCustom }),
  useRecentStandardMeasurements: () => ({ data: [] }),
  useSaveCheckInMeasurementsMutation: () => mutation(),
  useSaveCustomMeasurementMutation: () => mutation(),
  useUpdateCheckInMeasurementFieldMutation: () => mutation(),
}));
jest.mock('@/hooks/CheckIn/useMood', () => ({
  useCreateMoodCheckinMutation: () => mutation(),
  useDeleteMoodCheckinMutation: () => mutation(),
  useMoodCheckinsByDate: () => ({ data: [], isLoading: false }),
  useUpdateMoodCheckinMutation: () => mutation(),
}));
jest.mock('@/hooks/Fasting/useFasting', () => ({
  useFastingHistory: () => ({ data: [] }),
  useDeleteFastMutation: () => mutation(),
}));

describe('useCheckInLogic with a raw data series', () => {
  it('does not offer the series category as a check-in field', () => {
    const { result } = renderHook(() => useCheckInLogic('u1'));

    expect(result.current.customCategories.map((c) => c.id)).toEqual([
      'cat-mood',
      'cat-hrv',
    ]);
    expect(result.current.customValues).toEqual({ 'cat-mood': 'calm' });
  });

  it('leaves series out of the recent measurements', () => {
    const { result } = renderHook(() => useCheckInLogic('u1'));

    expect(result.current.recentMeasurements.map((m) => m.id)).toEqual(['r2']);
  });
});
