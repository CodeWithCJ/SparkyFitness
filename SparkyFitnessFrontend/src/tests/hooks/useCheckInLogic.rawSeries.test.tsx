import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { checkInKeys } from '@/api/keys/checkin';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useCheckInLogic } from '@/hooks/CheckIn/useCheckInLogic';
import { toast } from '@/hooks/use-toast';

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
let mockCustomCategories: Array<
  Omit<typeof hrvCategory, 'display_name'> & {
    display_name: string | null;
    is_archived?: boolean;
  }
> = allCategories;
let mockExistingCustom = [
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

const mockReadDay = jest.fn().mockResolvedValue(null);
const mockUpdateField = jest.fn();
const mockSave = jest.fn();
const mockSaveCustom = jest.fn();
const mockDeleteCustom = jest.fn();
let mockFasts: Record<string, unknown>[] = [];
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
    formatDateInUserTimezone: (date: string | Date, pattern: string) =>
      jest.requireActual('date-fns').format(new Date(date), pattern),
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
  loadCheckInMeasurementsForDate: (day: string) => mockReadDay(day),
  updateCheckInMeasurementField: (payload: unknown) => mockUpdateField(payload),
}));
jest.mock('@/api/Admin/userManagementService', () => ({
  userManagementService: { getUserProfile: jest.fn() },
}));
jest.mock('@/hooks/CheckIn/useCheckIn', () => ({
  useCustomCategories: () => ({ data: mockCustomCategories }),
  useDeleteCustomMeasurementMutation: () => ({
    ...mutation(),
    mutateAsync: mockDeleteCustom,
  }),
  useCheckInMeasurementsForDate: jest.requireActual(
    '@/hooks/CheckIn/useCheckIn'
  ).useCheckInMeasurementsForDate,
  useLatestCheckInMeasurements: () => ({ data: undefined }),
  useExistingCustomMeasurements: () => ({ data: mockExistingCustom }),
  useLatestManualCustomEntriesOnOrBefore: () => ({ data: [] }),
  useRecentCustomMeasurements: () => ({ data: mockRecentCustom }),
  useRecentStandardMeasurements: () => ({ data: mockRecentStandard }),
  useSaveCheckInMeasurementsMutation: () => ({
    ...mutation(),
    mutateAsync: mockSave,
  }),
  useSaveCustomMeasurementMutation: () => ({
    ...mutation(),
    mutateAsync: mockSaveCustom,
  }),
  useUpdateCheckInMeasurementFieldMutation: jest.requireActual(
    '@/hooks/CheckIn/useCheckIn'
  ).useUpdateCheckInMeasurementFieldMutation,
}));
jest.mock('@/hooks/CheckIn/useMood', () => ({
  useCreateMoodCheckinMutation: () => mutation(),
  useDeleteMoodCheckinMutation: () => mutation(),
  useMoodCheckinsByDate: () => ({ data: [], isLoading: false }),
  useUpdateMoodCheckinMutation: () => mutation(),
}));
jest.mock('@/hooks/Fasting/useFasting', () => ({
  useFastingHistory: () => ({ data: mockFasts }),
  useDeleteFastMutation: () => mutation(),
}));

const dayKey = checkInKeys.dayCheckIn('2026-05-15');

function renderCheckIn(row?: object) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  if (row) client.setQueryData(dayKey, row);
  const hook = renderHook(() => useCheckInLogic('u1'), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  return { ...hook, client };
}

describe('useCheckInLogic with a raw data series', () => {
  beforeEach(() => {
    mockCustomCategories = allCategories;
  });

  it('keeps the current label and unit in recent history for a hidden field', () => {
    mockCustomCategories = [
      moodCategory,
      { ...hrvCategory, display_name: 'Morning HRV', is_archived: true },
    ];
    const { result } = renderCheckIn();
    expect(result.current.customCategories).toEqual([moodCategory]);
    expect(
      result.current.recentMeasurements.find((m) => m.id === 'r2')
    ).toMatchObject({
      display_name: 'Morning HRV',
      display_unit: 'ms',
      value: '41',
    });
  });

  it('clearing an hourly Yes / No answer removes only the one shown', async () => {
    const flossed = {
      ...moodCategory,
      id: 'cat-floss',
      data_type: 'boolean',
      frequency: 'Hourly',
    };
    mockCustomCategories = [flossed];
    const earlier = mockExistingCustom;
    mockExistingCustom = [
      { id: 'h1', category_id: 'cat-floss', value: 'true', notes: '' },
      { id: 'h2', category_id: 'cat-floss', value: 'true', notes: '' },
    ];
    mockDeleteCustom.mockClear();
    const { result } = renderCheckIn();

    mockSaveCustom.mockClear();
    act(() => {
      result.current.setCustomValues({ 'cat-floss': '' });
      result.current.setCustomNotes({ 'cat-floss': 'after lunch' });
    });
    await act(() => result.current.handleSubmit({ preventDefault: jest.fn() }));

    expect(mockDeleteCustom.mock.calls).toEqual([['h2']]);
    // The other entry holds the same answer: it shows again and a second
    // Save leaves it alone.
    expect(result.current.customValues['cat-floss']).toBe('true');
    await act(() => result.current.handleSubmit({ preventDefault: jest.fn() }));
    expect(mockDeleteCustom).toHaveBeenCalledTimes(1);
    expect(mockSaveCustom).not.toHaveBeenCalled();
    mockExistingCustom = earlier;
  });

  it('forgets the note sent with the only answer that was cleared', async () => {
    mockCustomCategories = [{ ...moodCategory, data_type: 'boolean' }];
    mockDeleteCustom.mockClear();
    const { result } = renderCheckIn();

    act(() => {
      result.current.setCustomValues({ 'cat-mood': '' });
      result.current.setCustomNotes({ 'cat-mood': 'after lunch' });
    });
    await act(() => result.current.handleSubmit({ preventDefault: jest.fn() }));

    expect(mockDeleteCustom.mock.calls).toEqual([['e2']]);
    expect(result.current.customNotes['cat-mood']).toBe('');
  });

  it('asks for Yes or No when only a note was typed, and keeps it', async () => {
    mockCustomCategories = [
      { ...moodCategory, id: 'cat-new', data_type: 'boolean' },
    ];
    mockSaveCustom.mockClear();
    jest.mocked(toast).mockClear();
    const { result } = renderCheckIn();

    act(() => result.current.setCustomNotes({ 'cat-new': 'after lunch' }));
    await act(() => result.current.handleSubmit({ preventDefault: jest.fn() }));

    expect(mockSaveCustom).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        description: 'Choose Yes or No to save the note.',
      })
    );
    expect(result.current.customNotes['cat-new']).toBe('after lunch');
  });

  it('does not offer the series category as a check-in field', () => {
    const { result } = renderCheckIn();

    expect(result.current.customCategories.map((c) => c.id)).toEqual([
      'cat-mood',
      'cat-hrv',
    ]);
    expect(result.current.customValues).toEqual({ 'cat-mood': 'calm' });
  });

  it('lists a manual copy of the series, not the synced series, among recent measurements', () => {
    const { result } = renderCheckIn();

    const recent = result.current.recentMeasurements;
    expect(recent.map((m) => m.id).sort()).toEqual(['r2', 'r3', 'r4']);
    // The copy keeps its category, which RecentActivity summarises.
    expect(recent.find((m) => m.id === 'r4')?.custom_categories?.name).toBe(
      'Raw Stress Data'
    );
  });

  it('keeps the copy summarised while the category list is not loaded', () => {
    mockCustomCategories = [];
    const { result } = renderCheckIn();

    const copy = result.current.recentMeasurements.find((m) => m.id === 'r4');
    expect(copy?.custom_categories?.name).toBe('Raw Stress Data');
    expect(copy?.custom_categories?.measurement_type).toBe('JSON');
    expect(copy?.custom_categories?.id).toBe('cat-stress');
  });
});

describe('standard check-ins in Recent Measurements', () => {
  afterEach(() => {
    mockRecentStandard = [];
    mockReadDay.mockReset().mockResolvedValue(null);
    mockUpdateField.mockReset();
    mockSave.mockClear();
    mockFasts = [];
  });

  const saved = {
    id: 'check-in',
    entry_date: '2026-05-15',
    updated_at: '2026-05-15T10:00:00Z',
    bmr: 1500,
  };

  it('clears the recorded BMR and its draft before the day refresh finishes', async () => {
    const recorded = { ...saved, body_water_percentage: 50 };
    mockRecentStandard = [recorded];
    let refresh!: () => void;
    mockReadDay.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        refresh = resolve;
      }).then(() => ({ ...recorded, bmr: null }))
    );
    const { result, client } = renderCheckIn(recorded);
    expect(result.current.bmr).toBe('1500');
    act(() => result.current.setBmr('1600'));
    const entry = result.current.recentMeasurements.find(
      (m) => m.standardField === 'bmr'
    )!;
    await act(() => result.current.handleDeleteMeasurementClick(entry));
    expect(client.getQueryData(dayKey)).toEqual({ ...recorded, bmr: null });
    await waitFor(() => expect(result.current.bmr).toBe(''));
    expect(result.current.bodyWaterPercentage).toBe('50');
    act(() => result.current.setBodyWaterPercentage('51'));
    await act(() => result.current.handleSubmit({ preventDefault: jest.fn() }));
    expect(mockSave).toHaveBeenCalledWith({
      entry_date: saved.entry_date,
      body_water_percentage: 51,
    });
    await act(async () => refresh());
  });

  it('saves a note with the value that arrived while the check-in saved', async () => {
    // An earlier test leaves the category list empty.
    mockCustomCategories = allCategories;
    const stored = mockExistingCustom;
    let finish!: () => void;
    mockSave.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      })
    );
    const { result, rerender } = renderCheckIn(saved);
    act(() => result.current.setBmr('1600'));
    act(() => result.current.setCustomNotes({ 'cat-mood': 'note' }));
    let first!: Promise<void>;
    let second!: Promise<void>;
    act(() => {
      first = result.current.handleSubmit({ preventDefault: jest.fn() });
    });
    act(() => {
      second = result.current.handleSubmit({ preventDefault: jest.fn() });
    });
    mockExistingCustom = [
      { id: 'e2', category_id: 'cat-mood', value: 'happy', notes: '' },
    ];
    rerender();
    await act(async () => {
      finish();
      await first;
      await second;
    });
    expect(mockSaveCustom).toHaveBeenCalledTimes(1);
    expect(mockSaveCustom).toHaveBeenCalledWith(
      expect.objectContaining({ value: 'happy', notes: 'note' })
    );
    mockExistingCustom = stored;
  });

  it('ignores a late initial day read after deleting a recent measurement', async () => {
    mockRecentStandard = [saved];
    let finish!: (row: typeof saved) => void;
    mockReadDay
      .mockClear()
      .mockReturnValueOnce(
        new Promise<typeof saved>((resolve) => {
          finish = resolve;
        })
      )
      .mockResolvedValueOnce({ ...saved, bmr: null, waist: 91 });
    const { result } = renderCheckIn();
    const entry = result.current.recentMeasurements.find(
      (m) => m.standardField === 'bmr'
    )!;
    await act(() => result.current.handleDeleteMeasurementClick(entry));
    await act(async () => finish(saved));
    expect(mockReadDay).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(result.current.waist).toBe('91'));
    expect(result.current.bmr).toBe('');
  });

  it.each(['1600', '1500'])(
    'keeps a later edit back to %s during deletion',
    async (value) => {
      mockRecentStandard = [saved];
      const { result } = renderCheckIn(saved);
      const entry = result.current.recentMeasurements.find(
        (m) => m.standardField === 'bmr'
      )!;
      act(() => result.current.setBmr('1600'));
      await act(async () => {
        const deleting = result.current.handleDeleteMeasurementClick(entry);
        result.current.setBmr('1700');
        result.current.setBmr(value);
        await deleting;
      });
      expect(result.current.bmr).toBe(value);
    }
  );

  it('keeps other dates and edits made during deletion', async () => {
    mockRecentStandard = [saved];
    const { result } = renderCheckIn();
    const entry = result.current.recentMeasurements.find(
      (m) => m.standardField === 'bmr'
    )!;
    act(() => result.current.setBmr('1500'));
    await act(async () => {
      const deleting = result.current.handleDeleteMeasurementClick(entry);
      result.current.setBmr('1600');
      await deleting;
    });
    expect(result.current.bmr).toBe('1600');
    act(() => result.current.setSelectedDate('2026-05-16'));
    act(() => result.current.setBmr('1500'));
    await act(() => result.current.handleDeleteMeasurementClick(entry));
    expect(result.current.bmr).toBe('1500');
  });

  it('keeps recent fasts visible when measurements fill all 20 slots', () => {
    mockFasts = [
      { id: 'fast', end_time: '2026-05-09T12:00:00Z', duration_minutes: 720 },
    ];
    mockRecentStandard = Array.from({ length: 5 }, (_, i) => ({
      ...saved,
      id: String(i),
      entry_date: `2026-05-${15 - i}`,
      weight: 80,
      muscle_mass_kg: 32,
      bone_mass_kg: 3,
      body_water_percentage: 51,
    }));
    const { result } = renderCheckIn();
    const rows = result.current.recentMeasurements;
    expect(rows.filter((m) => m.type === 'fasting')).toHaveLength(1);
    expect(rows.filter((m) => m.type !== 'fasting')).toHaveLength(20);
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
      const { result } = renderCheckIn();
      const rows = result.current.recentMeasurements.filter(
        (m) => m.type === 'standard'
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ value, display_unit: unit });
      await act(() =>
        result.current.handleDeleteMeasurementClick({
          ...rows[0]!,
          display_name: 'Translated label',
        })
      );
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
