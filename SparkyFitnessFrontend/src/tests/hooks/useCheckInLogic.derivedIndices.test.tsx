import { act, renderHook } from '@testing-library/react';
import { useCheckInLogic } from '@/hooks/CheckIn/useCheckInLogic';

// Derived indices (#4440): which values, age and pregnancy state the check-in
// hands to the shared calculation for the selected date (2026-05-15).

let mockGender: string | null | undefined;
let mockDateOfBirth: string;
let mockActingOnBehalf: boolean;
let mockPregnancyOverview:
  | { pregnancy: { due_date: string; ended_on: string | null } | null }
  | undefined;
const mockUsePregnancyOverview = jest.fn(
  (_date?: string, _options?: { enabled?: boolean; silent?: boolean }) => ({
    data: mockPregnancyOverview,
  })
);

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
  useActiveUser: () => ({
    activeUserId: 'u1',
    isActingOnBehalf: mockActingOnBehalf,
  }),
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
    bodyFatAlgorithm: 'U.S. Navy',
    timezone: 'UTC',
  }),
}));
jest.mock('@/hooks/Settings/useProfile', () => ({
  useProfileQuery: () => ({
    data:
      mockGender === undefined
        ? undefined
        : { gender: mockGender, date_of_birth: mockDateOfBirth },
  }),
}));
jest.mock('@/hooks/usePregnancy', () => ({
  usePregnancyOverview: (
    date?: string,
    options?: { enabled?: boolean; silent?: boolean }
  ) => mockUsePregnancyOverview(date, options),
}));
jest.mock('@/api/CheckIn/checkInService', () => ({
  getMostRecentMeasurement: jest.fn(),
}));
jest.mock('@/api/Admin/userManagementService', () => ({
  userManagementService: { getUserProfile: jest.fn() },
}));
// Nothing recorded on the day itself; weight and height carried forward.
const mockLatest = { weight: 90, height: 175 };
jest.mock('@/hooks/CheckIn/useCheckIn', () => {
  const query = () => ({ data: undefined });
  const mutation = () => ({ mutateAsync: jest.fn(), isPending: false });
  return {
    useCustomCategories: query,
    useRecentCustomMeasurements: query,
    useRecentStandardMeasurements: query,
    useLatestCheckInMeasurements: () => ({ data: mockLatest }),
    useCheckInMeasurementsForDate: query,
    useExistingCustomMeasurements: query,
    useLatestManualCustomEntriesOnOrBefore: query,
    useDeleteCustomMeasurementMutation: mutation,
    useUpdateCheckInMeasurementFieldMutation: mutation,
    useSaveCheckInMeasurementsMutation: mutation,
    useSaveCustomMeasurementMutation: mutation,
  };
});
jest.mock('@/hooks/CheckIn/useMood', () => {
  const mutation = () => ({ mutateAsync: jest.fn(), isPending: false });
  return {
    useMoodCheckinsByDate: () => ({ data: undefined, isLoading: false }),
    useCreateMoodCheckinMutation: mutation,
    useUpdateMoodCheckinMutation: mutation,
    useDeleteMoodCheckinMutation: mutation,
  };
});
jest.mock('@/hooks/Fasting/useFasting', () => ({
  useFastingHistory: () => ({ data: [] }),
  useDeleteFastMutation: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));

const derived = () =>
  renderHook(() => useCheckInLogic('u1')).result.current.derivedIndices;

describe('useCheckInLogic derived indices', () => {
  beforeEach(() => {
    mockUsePregnancyOverview.mockClear();
    mockGender = 'male';
    mockDateOfBirth = '1990-01-01';
    mockActingOnBehalf = false;
    mockPregnancyOverview = undefined;
  });

  it('uses the last recorded value for an empty field, and the typed one otherwise', () => {
    const { result } = renderHook(() => useCheckInLogic('u1'));
    expect(result.current.derivedIndices.bmi).toBeCloseTo(90 / 1.75 ** 2, 6);

    act(() => result.current.setWeight('70'));
    expect(result.current.derivedIndices.bmi).toBeCloseTo(70 / 1.75 ** 2, 6);
    expect(result.current.derivedIndices.waistToHeight).toBeNull();
  });

  it('works out the age at the selected date, not today', () => {
    // 17 on 2026-05-15, 18 the day after.
    mockDateOfBirth = '2008-05-16';
    expect(derived().bmiCategory).toBeNull();
    mockDateOfBirth = '2008-05-15';
    expect(derived().bmiCategory).toBe('overweight');
  });

  it('never asks about pregnancy for a male profile', () => {
    expect(derived().bmiCategory).toBe('overweight');
    expect(mockUsePregnancyOverview).toHaveBeenLastCalledWith('2026-05-15', {
      enabled: false,
      silent: true,
    });
  });

  it.each(['female', 'other', null])(
    'hides the category until pregnancy is ruled out for gender %s',
    (gender) => {
      mockGender = gender;
      const unknown = derived();
      expect(unknown.bmi).not.toBeNull();
      expect(unknown.bmiCategory).toBeNull();
      expect(mockUsePregnancyOverview).toHaveBeenLastCalledWith('2026-05-15', {
        enabled: true,
        silent: true,
      });

      mockPregnancyOverview = { pregnancy: null };
      expect(derived().bmiCategory).toBe('overweight');
    }
  );

  it('hides the category only on dates inside the pregnancy', () => {
    mockGender = 'female';
    mockPregnancyOverview = {
      pregnancy: { due_date: '2026-10-08', ended_on: null },
    };
    expect(derived().bmiCategory).toBeNull();

    // Counted from 2026-05-27, after the selected date.
    mockPregnancyOverview = {
      pregnancy: { due_date: '2027-03-03', ended_on: null },
    };
    expect(derived().bmiCategory).toBe('overweight');
  });

  it('hides the category from someone acting for a person who is not male', () => {
    // The server answers a delegate with no pregnancy even when there is one.
    mockGender = 'female';
    mockActingOnBehalf = true;
    mockPregnancyOverview = { pregnancy: null };
    expect(derived().bmiCategory).toBeNull();
    expect(mockUsePregnancyOverview).toHaveBeenLastCalledWith('2026-05-15', {
      enabled: false,
      silent: true,
    });
  });

  it('hides the category while the profile is not loaded', () => {
    mockGender = undefined;
    expect(derived().bmi).not.toBeNull();
    expect(derived().bmiCategory).toBeNull();
  });
});
