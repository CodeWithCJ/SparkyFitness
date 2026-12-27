import { renderHook } from '@testing-library/react';
import { useCheckInLogic } from '@/hooks/CheckIn/useCheckInLogic';

// #3848: Garmin syncs store each day's stress readings as one text value of
// the "Raw Stress Data" category, for the stress chart. The check-in must not
// offer it as a field (a value saved there would be a second series for the
// day) nor list the synced series among recent measurements, but a manual
// copy an older check-in saved stays listed so it can be deleted.

// A recent row carries its category as the server joins it: without an id.
const stressJoined = {
  name: 'Raw Stress Data',
  display_name: null,
  measurement_type: 'JSON',
  data_type: 'text',
  frequency: 'Daily',
};
const stressCategory = { id: 'cat-stress', ...stressJoined };
const moodCategory = {
  id: 'cat-mood',
  name: 'Mood notes',
  display_name: null,
  measurement_type: 'N/A',
  data_type: 'text',
  frequency: 'Daily',
};
const hrvJoined = {
  name: 'HRV',
  display_name: null,
  measurement_type: 'ms',
  data_type: 'numeric',
  frequency: 'Daily',
};
const hrvCategory = { id: 'cat-hrv', ...hrvJoined };
const series = `{${Array.from(
  { length: 20 },
  (_, i) =>
    `"{\\"time\\":\\"2026-05-15T00:${String(i).padStart(2, '0')}:00+00:00\\",\\"stress_level\\":30}"`
).join(',')}}`;

const allCategories = [stressCategory, moodCategory, hrvCategory];
let mockCustomCategories: typeof allCategories = allCategories;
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
    source: 'garmin',
    custom_categories: stressJoined,
  },
  // The manual copy the old check-in form saved next to Garmin's series.
  {
    id: 'r4',
    category_id: 'cat-stress',
    entry_date: '2026-05-15',
    entry_hour: null,
    entry_timestamp: '2026-05-15T10:00:00.000Z',
    value: series,
    source: 'manual',
    custom_categories: stressJoined,
  },
  {
    id: 'r2',
    category_id: 'cat-hrv',
    entry_date: '2026-05-15',
    entry_hour: null,
    entry_timestamp: '2026-05-15T08:00:00.000Z',
    value: '41',
    source: 'manual',
    custom_categories: hrvJoined,
  },
  // A long text that starts with a bracket, in a category of the person's
  // own: screens decide by category, so it is shown like any other value.
  {
    id: 'r3',
    category_id: 'cat-renamed',
    entry_date: '2026-05-14',
    entry_hour: null,
    entry_timestamp: '2026-05-14T12:00:00.000Z',
    value: series,
    source: 'manual',
    custom_categories: {
      name: 'My stress',
      measurement_type: 'text',
      data_type: 'text',
      frequency: 'Daily',
    },
  },
];

const mockUpdateField = jest.fn();
let mockRecentStandard: Record<string, unknown>[] = [];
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
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ activeUserId: 'u1', isActingOnBehalf: false }),
}));
jest.mock('@/hooks/Settings/useWebFeatures', () => ({
  useWebFeatures: () => ({
    hiddenCustomCategories: new Set<string>(),
    isShown: () => true,
  }),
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
jest.mock('@/hooks/Settings/useProfile', () => ({
  useProfileQuery: () => ({ data: undefined }),
}));
jest.mock('@/hooks/usePregnancy', () => ({
  usePregnancyOverview: () => ({ data: undefined }),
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
  useRecentStandardMeasurements: () => ({ data: mockRecentStandard }),
  useSaveCheckInMeasurementsMutation: () => mutation(),
  useSaveCustomMeasurementMutation: () => mutation(),
  useUpdateCheckInMeasurementFieldMutation: () => ({
    ...mutation(),
    mutateAsync: mockUpdateField,
  }),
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
  beforeEach(() => {
    mockCustomCategories = allCategories;
  });

  it('does not offer the series category as a check-in field', () => {
    const { result } = renderHook(() => useCheckInLogic('u1'));

    expect(result.current.customCategories.map((c) => c.id)).toEqual([
      'cat-mood',
      'cat-hrv',
    ]);
    expect(result.current.customValues).toEqual({ 'cat-mood': 'calm' });
  });

  it('lists a manual copy of the series, not the synced series, among recent measurements', () => {
    const { result } = renderHook(() => useCheckInLogic('u1'));

    const recent = result.current.recentMeasurements;
    expect(recent.map((m) => m.id).sort()).toEqual(['r2', 'r3', 'r4']);
    // The copy keeps its category, which RecentActivity summarises.
    expect(recent.find((m) => m.id === 'r4')?.custom_categories?.name).toBe(
      'Raw Stress Data'
    );
  });

  it('keeps the copy summarised while the category list is not loaded', () => {
    mockCustomCategories = [];
    const { result } = renderHook(() => useCheckInLogic('u1'));

    const copy = result.current.recentMeasurements.find((m) => m.id === 'r4');
    expect(copy?.custom_categories?.name).toBe('Raw Stress Data');
    expect(copy?.custom_categories?.measurement_type).toBe('JSON');
    expect(copy?.custom_categories?.id).toBe('cat-stress');
  });
});

describe('standard check-ins in Recent Measurements', () => {
  afterEach(() => {
    mockRecentStandard = [];
    mockUpdateField.mockClear();
  });

  it.each([
    ['muscle_mass_kg', 30, 'kg'],
    ['bone_mass_kg', 3, 'kg'],
    ['body_water_percentage', 51.5, '%'],
    ['bmr', 1550, 'kcal'],
    ['steps', 0, 'steps'],
  ] as const)(
    'shows and clears only the selected %s field',
    async (field, value, unit) => {
      const row = {
        id: 'check-in',
        entry_date: '2026-05-15',
        updated_at: '2026-05-15T10:00:00Z',
        [field]: value,
      };
      mockRecentStandard = [row];
      const { result } = renderHook(() => useCheckInLogic('u1'));
      const rows = result.current.recentMeasurements.filter(
        (m) => m.type === 'standard'
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ value, display_unit: unit });
      await result.current.handleDeleteMeasurementClick({
        ...rows[0]!,
        display_name: 'Translated label',
      });
      expect(mockUpdateField).toHaveBeenCalledTimes(1);
      expect(mockUpdateField).toHaveBeenCalledWith({
        id: row.id,
        entry_date: row.entry_date,
        field,
        value: null,
      });
    }
  );
});
