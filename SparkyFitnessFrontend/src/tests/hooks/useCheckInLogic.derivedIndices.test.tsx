import { act, renderHook } from '@testing-library/react';
import { toast } from '@/hooks/use-toast';
import { useCheckInLogic } from '@/hooks/CheckIn/useCheckInLogic';
import { calculateBodyFatBmi } from '@workspace/shared';

// Derived indices (#4440): which values, age and pregnancy state the check-in
// hands to the shared calculation for the selected date (2026-05-15).

let mockGender: string | null | undefined;
let mockDateOfBirth: string;
let mockActingOnBehalf: boolean;
let mockAlgorithm: string;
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
    bodyFatAlgorithm: mockAlgorithm,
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
// Nothing recorded on the day itself; weight and height carried forward.
const mockLatestBase = { weight: 90, height: 175 };
let mockLatest: Record<string, number>;
const mockSaveDay = jest.fn();
const mockSaveCustom = jest.fn();
let mockCategories: Array<{
  id: string;
  name: string;
  data_type: string;
  frequency: string;
  measurement_type?: string;
}> = [
  {
    id: 'grip',
    name: 'Grip strength',
    data_type: 'numeric',
    frequency: 'Daily',
  },
];
let mockExistingCustom:
  | Array<{
      category_id: string;
      value: string | number;
      notes?: string;
      custom_categories?: { measurement_type?: string };
    }>
  | undefined;
let mockDay: Record<string, number> | undefined;
jest.mock('@/hooks/CheckIn/useCheckIn', () => {
  const query = () => ({ data: undefined });
  const mutation = () => ({ mutateAsync: jest.fn(), isPending: false });
  return {
    useCustomCategories: () => ({ data: mockCategories }),
    useRecentCustomMeasurements: query,
    useRecentStandardMeasurements: query,
    useLatestCheckInMeasurements: () => ({ data: mockLatest }),
    useCheckInMeasurementsForDate: () => ({ data: mockDay }),
    useExistingCustomMeasurements: () => ({ data: mockExistingCustom }),
    useLatestManualCustomEntriesOnOrBefore: query,
    useDeleteCustomMeasurementMutation: mutation,
    useUpdateCheckInMeasurementFieldMutation: mutation,
    useSaveCheckInMeasurementsMutation: () => ({
      mutateAsync: mockSaveDay,
      isPending: false,
    }),
    useSaveCustomMeasurementMutation: () => ({
      mutateAsync: mockSaveCustom,
      isPending: false,
    }),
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
    mockSaveDay.mockClear();
    mockSaveCustom.mockClear();
    mockGender = 'male';
    mockDateOfBirth = '1990-01-01';
    mockActingOnBehalf = false;
    mockAlgorithm = 'U.S. Navy';
    mockLatest = mockLatestBase;
    mockDay = undefined;
    mockExistingCustom = undefined;
    mockPregnancyOverview = undefined;
    mockCategories = [
      {
        id: 'grip',
        name: 'Grip strength',
        data_type: 'numeric',
        frequency: 'Daily',
      },
    ];
  });

  it.each([
    { scenario: 'an empty day', day: undefined },
    {
      scenario: 'a day with standard measurements',
      day: { weight: 80, body_fat_percentage: 21.17 },
    },
  ])('saves only the custom measurement on $scenario', async ({ day }) => {
    mockDay = day;
    const { result } = renderHook(() => useCheckInLogic('u1'));
    act(() => result.current.setCustomValues({ grip: '42' }));
    await act(async () => {
      await result.current.handleSubmit({ preventDefault: jest.fn() });
    });
    expect(mockSaveDay).not.toHaveBeenCalled();
    expect(mockSaveCustom).toHaveBeenCalledTimes(1);
    expect(mockSaveCustom).toHaveBeenCalledWith(
      expect.objectContaining({
        category_id: 'grip',
        entry_date: '2026-05-15',
        value: '42',
      })
    );
  });

  it('keeps the original source unit on a custom draft across category refreshes', async () => {
    mockCategories = [
      {
        id: 'mass',
        name: 'Fat Free Mass',
        data_type: 'numeric',
        frequency: 'Daily',
        measurement_type: 'kg',
      },
    ];
    const { result, rerender } = renderHook(() => useCheckInLogic('u1'));
    act(() => result.current.setCustomValues({ mass: '60' }));

    // Category refreshes to lb while the user's draft in kg is still unsaved.
    mockCategories = [
      {
        id: 'mass',
        name: 'Fat Free Mass',
        data_type: 'numeric',
        frequency: 'Daily',
        measurement_type: 'lb',
      },
    ];
    rerender();

    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      mockSaveCustom.mockRejectedValueOnce(new Error('Unit changed'));
      await act(async () => {
        await result.current.handleSubmit({ preventDefault: jest.fn() });
      });
    } finally {
      errorSpy.mockRestore();
    }

    expect(mockSaveCustom).toHaveBeenCalledWith(
      expect.objectContaining({
        category_id: 'mass',
        value: '60',
        expected_unit: 'kg',
      })
    );
    // Draft is preserved on failed save; explicitly re-entering under lb captures lb.
    expect(result.current.customValues['mass']).toBe('60');

    act(() => result.current.setCustomValues({ mass: '132' }));
    await act(async () => {
      await result.current.handleSubmit({ preventDefault: jest.fn() });
    });
    expect(mockSaveCustom).toHaveBeenLastCalledWith(
      expect.objectContaining({
        category_id: 'mass',
        value: '132',
        expected_unit: 'lb',
      })
    );
  });

  it('uses the loaded reading unit on notes-only edits when category metadata refreshed first', async () => {
    mockCategories = [
      {
        id: 'mass',
        name: 'Fat Free Mass',
        data_type: 'numeric',
        frequency: 'Daily',
        measurement_type: 'lb',
      },
    ];
    mockExistingCustom = [
      {
        category_id: 'mass',
        value: '60',
        notes: 'morning',
        custom_categories: { measurement_type: 'kg' },
      },
    ];
    const { result } = renderHook(() => useCheckInLogic('u1'));
    act(() => result.current.setCustomNotes({ mass: 'morning note updated' }));
    await act(async () => {
      await result.current.handleSubmit({ preventDefault: jest.fn() });
    });
    expect(mockSaveCustom).toHaveBeenCalledWith(
      expect.objectContaining({
        category_id: 'mass',
        value: '60',
        notes: 'morning note updated',
        expected_unit: 'kg',
      })
    );
  });

  it('preserves source unit metadata for a newer same-unit edit made while a save is pending', async () => {
    mockCategories = [
      {
        id: 'mass',
        name: 'Fat Free Mass',
        data_type: 'numeric',
        frequency: 'Daily',
        measurement_type: 'kg',
      },
    ];
    mockExistingCustom = [
      {
        category_id: 'mass',
        value: '50',
        custom_categories: { measurement_type: 'kg' },
      },
    ];
    let resolveFirstSave!: () => void;
    mockSaveCustom.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveFirstSave = resolve;
        })
    );

    const { result, rerender } = renderHook(() => useCheckInLogic('u1'));
    act(() => result.current.setCustomValues({ mass: '60' }));

    let firstSubmit!: Promise<void>;
    act(() => {
      firstSubmit = result.current.handleSubmit({ preventDefault: jest.fn() });
    });

    // While saving 60 kg, user enters 61 kg under the same kg unit.
    act(() => result.current.setCustomValues({ mass: '61' }));

    // Server returns 60 kg and first save finishes.
    mockExistingCustom = [
      {
        category_id: 'mass',
        value: '60',
        custom_categories: { measurement_type: 'kg' },
      },
    ];
    await act(async () => {
      resolveFirstSave();
      await firstSubmit;
    });
    rerender();

    // Category refreshes to lb before next save; 61 must still submit with expected_unit: 'kg'.
    mockCategories = [
      {
        id: 'mass',
        name: 'Fat Free Mass',
        data_type: 'numeric',
        frequency: 'Daily',
        measurement_type: 'lb',
      },
    ];
    rerender();

    await act(async () => {
      await result.current.handleSubmit({ preventDefault: jest.fn() });
    });
    expect(mockSaveCustom).toHaveBeenLastCalledWith(
      expect.objectContaining({
        category_id: 'mass',
        value: '61',
        expected_unit: 'kg',
      })
    );
  });

  it('releases equivalent numeric input even without a standard POST', async () => {
    mockDay = { bmr: 1600 };
    const { result, rerender } = renderHook(() => useCheckInLogic('u1'));
    const submit = () =>
      result.current.handleSubmit({ preventDefault: jest.fn() });

    act(() => result.current.setBmr('1600.0'));
    await act(submit);
    expect(mockSaveDay).not.toHaveBeenCalled();

    mockDay = { bmr: 1700 };
    rerender();
    expect(result.current.bmr).toBe('1700');
    act(() => result.current.setWaist('85'));
    await act(submit);
    expect(mockSaveDay).toHaveBeenCalledWith({
      entry_date: '2026-05-15',
      waist: 85,
    });
  });

  it('keeps unsaved edits available after a failed standard POST', async () => {
    mockDay = { waist: 90 };
    const { result, rerender } = renderHook(() => useCheckInLogic('u1'));
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      mockSaveDay.mockRejectedValueOnce(new Error('Save failed'));
      act(() => result.current.setWaist('91'));
      await act(() =>
        result.current.handleSubmit({ preventDefault: jest.fn() })
      );
      mockDay = { waist: 92 };
      rerender();
      expect(result.current.waist).toBe('91');
      await act(() =>
        result.current.handleSubmit({ preventDefault: jest.fn() })
      );
      expect(mockSaveDay).toHaveBeenCalledTimes(2);
      expect(mockSaveDay).toHaveBeenLastCalledWith({
        entry_date: '2026-05-15',
        waist: 91,
      });
    } finally {
      error.mockRestore();
    }
  });

  it('keeps a pending edit that matches a newer reading instead of restoring the old one', async () => {
    mockDay = { waist: 90 };
    const { result, rerender } = renderHook(() => useCheckInLogic('u1'));
    const submit = () =>
      result.current.handleSubmit({ preventDefault: jest.fn() });
    let finish!: () => void;
    mockSaveDay.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      })
    );
    act(() => result.current.setWaist('91'));
    const saving = submit();
    mockDay = { waist: 92 };
    rerender();
    act(() => result.current.setWaist('92'));
    await act(async () => {
      finish();
      await saving;
    });

    expect(result.current.waist).toBe('92');
    // The matching reading must also release the field for the next sync.
    mockDay = { waist: 93 };
    rerender();
    expect(result.current.waist).toBe('93');
    await act(submit);
    expect(mockSaveDay).toHaveBeenCalledTimes(1);
  });

  it('does not resubmit a saved edit over a later scale reading', async () => {
    mockDay = { weight: 80, waist: 90 };
    const { result, rerender } = renderHook(() => useCheckInLogic('u1'));
    const submit = () =>
      act(async () => {
        await result.current.handleSubmit({
          preventDefault: jest.fn(),
        });
      });
    await submit();
    expect(mockSaveDay).not.toHaveBeenCalled();
    act(() => result.current.setWeight('81'));
    await submit();
    expect(mockSaveDay).toHaveBeenCalledWith({
      entry_date: '2026-05-15',
      weight: 81,
    });
    mockDay = { weight: 82, waist: 90 };
    rerender();
    expect(result.current.weight).toBe('82');
    act(() => result.current.setWaist('91'));
    await submit();
    expect(mockSaveDay).toHaveBeenLastCalledWith({
      entry_date: '2026-05-15',
      waist: 91,
    });
  });

  it.each([
    ['', null],
    ['90', 90],
  ] as const)(
    'keeps an edit to %s made during a pending save',
    async (edit, expected) => {
      mockDay = { weight: 80, waist: 90 };
      const { result, rerender } = renderHook(() => useCheckInLogic('u1'));
      const submit = () =>
        result.current.handleSubmit({ preventDefault: jest.fn() });
      let finish!: () => void;
      mockSaveDay.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          finish = resolve;
        })
      );
      act(() => result.current.setWaist('91'));
      const saving = submit();
      act(() => result.current.setWaist(edit));
      await act(async () => {
        finish();
        await saving;
      });
      mockDay = { weight: 82, waist: 91 };
      rerender();
      expect(result.current.waist).toBe(edit);
      await act(submit);
      expect(mockSaveDay).toHaveBeenLastCalledWith({
        entry_date: '2026-05-15',
        waist: expected,
      });
    }
  );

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

  describe('Calculate and the body-fat estimate', () => {
    const TAPE = { weight: 90, height: 175, waist: 84, neck: 38 };

    it('gives the same number from typed values over recorded ones', () => {
      mockLatest = TAPE;
      const { result } = renderHook(() => useCheckInLogic('u1'));
      act(() => result.current.handleCalculateBodyFat());
      expect(result.current.bodyFatPercentage).toBe('16.20');
      expect(result.current.derivedIndices.bodyFatEstimate).toBe(16.2);

      act(() => result.current.setWaist('80'));
      act(() => result.current.handleCalculateBodyFat());
      expect(result.current.bodyFatPercentage).toBe('12.80');
      expect(result.current.derivedIndices.bodyFatEstimate).toBe(12.8);
    });

    it('follows the BMI Method, with the age at the selected date', () => {
      mockAlgorithm = 'BMI Method';
      // 29 on 2026-05-15, 30 the day after.
      mockDateOfBirth = '1996-05-16';
      const { result } = renderHook(() => useCheckInLogic('u1'));
      const expected = calculateBodyFatBmi(90, 175, 29, 'male');
      act(() => result.current.handleCalculateBodyFat());
      expect(result.current.bodyFatPercentage).toBe(expected.toFixed(2));
      expect(result.current.derivedIndices.bodyFatEstimate).toBe(expected);
      expect(result.current.derivedIndices.bodyFatEstimateMethod).toBe('bmi');
    });

    it('needs every field filled in when Use Recent is off', () => {
      mockLatest = TAPE;
      const { result } = renderHook(() => useCheckInLogic('u1'));
      act(() => result.current.setUseMostRecentForCalculation(false));
      act(() => result.current.handleCalculateBodyFat());
      expect(result.current.bodyFatPercentage).toBe('');
      expect(toast).toHaveBeenLastCalledWith(
        expect.objectContaining({ variant: 'destructive' })
      );
    });

    it('reports measurements that give no valid result instead of filling in 0', () => {
      mockLatest = { ...TAPE, waist: 38 };
      const { result } = renderHook(() => useCheckInLogic('u1'));
      act(() => result.current.handleCalculateBodyFat());
      expect(result.current.bodyFatPercentage).toBe('');
    });

    it('knows a saved or synced body fat from one only just calculated', () => {
      mockLatest = TAPE;
      const { result } = renderHook(() => useCheckInLogic('u1'));
      act(() => result.current.handleCalculateBodyFat());
      expect(result.current.hasRecordedBodyFat).toBe(false);

      mockDay = { body_fat_percentage: 21 };
      expect(
        renderHook(() => useCheckInLogic('u1')).result.current
          .hasRecordedBodyFat
      ).toBe(true);
    });
  });
});
