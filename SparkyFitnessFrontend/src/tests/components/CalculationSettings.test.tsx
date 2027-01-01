import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import '@testing-library/jest-dom';
import CalculationSettings from '@/pages/Settings/CalculationSettings';
import DailyProgress from '@/pages/Diary/DailyProgress';
import { MemoryRouter } from 'react-router-dom';
import {
  addMonths,
  CALORIE_RULE_DEFAULTS,
  todayInZone,
} from '@workspace/shared';
import type { CalorieInputs } from '@workspace/shared';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import en from '../../../public/locales/en/translation.json';

const mockSave = jest.fn().mockResolvedValue(undefined);
const mockConvert = (value: number) => value;
let mockEnergyUnit: 'kcal' | 'kJ' = 'kcal';
const mockConvertEnergy = (
  value: number,
  from: 'kcal' | 'kJ',
  to: 'kcal' | 'kJ'
) => (from === to ? value : from === 'kcal' ? value * 4.184 : value / 4.184);
let mockMode = 'dynamic';
let mockAdaptiveFallback = false;
let mockMethod = 'adaptive';
let mockSeparate = false;
let mockExerciseMacros = false;
let mockCalorieBurnDedupMode: 'off' | 'prefer_wearable' | 'prefer_sparky' =
  'off';
const mockSplit = [0, 100, 0];
let mockBreastfeedingMode = 'off';
let mockBabyBirthDate: string | null = null;
const mockWorkoutRefuel = 0;
let mockCyclingMode = 'off';
let mockCyclingOffsets = [0, 0, 0, 0, 0, 0, 0];
let mockCalorieCycling: unknown = undefined;
let mockRemaining = 1300;
let mockBurned = 0;
let mockBmr = 1800;
let mockFatLossEstimate:
  | {
      deficitKcal: number;
      fatChangeGrams: number;
      kcalPerKg: number;
      isPartialDay: boolean;
    }
  | undefined;
const defaultCalorieInputs: CalorieInputs = {
  rules: CALORIE_RULE_DEFAULTS,
  age: 36,
  gender: 'male',
  weightKg: 80,
  heightCm: 180,
  bodyFatPercentage: null,
  waistCm: null,
  neckCm: null,
  hipsCm: null,
};
let mockCalorieInputs: CalorieInputs | undefined = defaultCalorieInputs;

jest.mock('@/hooks/Settings/useHiddenWebTabs', () => ({
  useHiddenWebTabs: () => ({ hidden: new Set(), editState: 'ready' }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    energyUnit: mockEnergyUnit,
    setEnergyUnit: jest.fn(),
    bmrAlgorithm: 'Mifflin-St Jeor',
    bodyFatAlgorithm: 'U.S. Navy',
    useExternalBmr: false,
    calorieGoalAdjustmentMode: mockMode,
    goalMode: 'maintain',
    goalModeCalculationMethod: mockMethod,
    adaptiveActivitySeparate: mockSeparate,
    adjustMacrosWithExercise: mockExerciseMacros,
    exerciseMacroSplitMode: 'goal',
    exerciseMacroSplit: mockSplit,
    calorieBurnDedupMode: mockCalorieBurnDedupMode,
    workoutRefuelPercentage: mockWorkoutRefuel,
    breastfeedingMode: mockBreastfeedingMode,
    breastfeedingBabyBirthDate: mockBabyBirthDate,
    breastfeedingKcalOverride: null,
    calorieCyclingMode: mockCyclingMode,
    calorieCyclingOffsets: mockCyclingOffsets,
    firstDayOfWeek: 1,
    activityLevel: 'not_much',
    weightUnit: 'kg',
    timezone: 'UTC',
    loggingLevel: 'SILENT',
    saveAllPreferences: mockSave,
    convertEnergy: mockConvertEnergy,
    convertWeight: mockConvert,
    getEnergyUnitString: () => mockEnergyUnit,
  }),
}));
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ isActingOnBehalf: false }),
}));
jest.mock('@/hooks/useInvalidateKeys', () => ({
  useDiaryInvalidation: () => jest.fn(),
  useDailyProgressInvalidation: () => jest.fn(),
}));
let mockIsChild = false;
jest.mock('@/hooks/Account/useAccount', () => ({
  useChildAccounts: () => ({ data: { isChild: mockIsChild } }),
}));
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'test-user' } }),
}));
jest.mock('@/hooks/Settings/useProfile', () => ({
  useProfileQuery: () => ({ data: { gender: 'male' } }),
}));
jest.mock('@/hooks/Diary/useDailyProgress', () => ({
  useCalculatedBMR: () => ({
    bmr: mockBmr,
    weight: mockBmr > 0 ? 80 : 0,
    height: mockBmr > 0 ? 180 : 0,
  }),
  useAdaptiveTdee: () => ({
    data: {
      tdee: 2800,
      activityAdjustedTdee: 2300,
      rawActivityAdjustedTdee: 2300,
      rawTdee: 2800,
      averageActivityCalories: 500,
      activityDaysOfData: 28,
      isFallback: mockAdaptiveFallback,
      daysOfData: 28,
    },
  }),
  useMostRecentBodyFatQuery: () => ({ data: undefined }),
  useMostRecentWeightQuery: () => ({ data: { weight: 80 } }),
  useMostRecentHeightQuery: () => ({ data: { height: 180 } }),
  useDailyExerciseStats: () => ({
    data: { otherCalories: 0, activeCalories: 0, activitySteps: 0 },
    isLoading: false,
  }),
  useDailySteps: () => ({ data: { steps: 0 }, isLoading: false }),
  useDailySummary: () => ({
    data: {
      goals: { calories: 2000 },
      stepCalories: 0,
      calorieBalance: {
        bmr: 1800,
        goal: 2300,
        eaten: 1000,
        burned: mockBurned,
        net: 1000,
        remaining: mockRemaining,
        progress: 43,
        exerciseSource: 'none',
        ...(mockFatLossEstimate
          ? { fatLossEstimate: mockFatLossEstimate }
          : {}),
      },
      calorieInputs: mockCalorieInputs,
      calorieCycling: mockCalorieCycling,
    },
    isLoading: false,
    isError: false,
  }),
}));
jest.mock('@/hooks/Settings/useNutrientGoalPreferences', () => ({
  useNutrientGoalPreferences: () => ({ data: {} }),
}));
jest.mock('@/hooks/Diary/useFoodEntries', () => ({
  useDiaryGoals: () => ({ data: { calories: 2000 } }),
}));
let mockWeeklyGoalPlans: unknown[] = [];
jest.mock('@/hooks/Goals/useGoals', () => ({
  useWeeklyGoalPlans: () => ({ data: mockWeeklyGoalPlans }),
  useDietPhases: () => ({ data: undefined }),
}));
jest.mock('@/hooks/CheckIn/useCheckIn', () => ({
  useMostRecentMeasurement: () => ({ data: undefined }),
}));

beforeEach(() => {
  mockSave.mockClear();
  mockEnergyUnit = 'kcal';
  mockMode = 'dynamic';
  mockAdaptiveFallback = false;
  mockMethod = 'adaptive';
  mockSeparate = false;
  mockCalorieInputs = defaultCalorieInputs;
  mockExerciseMacros = false;
  mockCalorieBurnDedupMode = 'off';
  mockBreastfeedingMode = 'off';
  mockBabyBirthDate = null;
  mockCyclingMode = 'off';
  mockCyclingOffsets = [0, 0, 0, 0, 0, 0, 0];
  mockCalorieCycling = undefined;
  mockRemaining = 1300;
  mockBurned = 0;
  mockBmr = 1800;
  mockFatLossEstimate = undefined;
  mockWeeklyGoalPlans = [];
});

describe('daily calorie goal adjustment cards', () => {
  it('keeps the adaptive calculation footnote cautious when an older translation promises accuracy', async () => {
    mockMode = 'adaptive';
    const i18n = createInstance();
    await i18n.init({
      lng: 'de',
      fallbackLng: 'en',
      resources: {
        en: { translation: en },
        de: {
          translation: {
            settings: {
              calculationExplanation: {
                adaptiveFootnote:
                  '* Uses your actual metabolism with high accuracy.',
              },
            },
          },
        },
      },
      interpolation: { escapeValue: false },
    });
    render(
      <I18nextProvider i18n={i18n}>
        <CalculationSettings />
      </I18nextProvider>
    );

    expect(
      screen.getByText('How your calories will be calculated')
    ).toBeVisible();
    expect(screen.queryByText(/actual metabolism|high accuracy/i)).toBeNull();
    const footnote = screen.getByText(/^\*.*estimat/i);
    expect(footnote).toBeVisible();
    expect(footnote).toHaveTextContent(/gradual/i);
    expect(footnote).toHaveTextContent(/uncertainty/i);
  });

  it('avoids an accuracy guarantee in the visible fallback requirements', () => {
    mockMode = 'adaptive';
    mockAdaptiveFallback = true;
    render(<CalculationSettings />);
    expect(
      screen.getByText(/Awaiting Adaptive TDEE Calibration/)
    ).toBeVisible();
    expect(
      screen.queryByText(/calculate your metabolism accurately/i)
    ).toBeNull();
    expect(
      screen.getByText(/incomplete days.*weight fluctuations.*uncertainty/i)
    ).toBeVisible();
  });

  it('makes whole-chain synthetic timing and both logging-bias directions visible in Adaptive settings', async () => {
    mockMode = 'adaptive';
    const i18n = createInstance();
    await i18n.init({
      lng: 'de',
      fallbackLng: 'en',
      resources: {
        en: { translation: en },
        de: {
          translation: {
            settings: {
              goalMode: {
                adaptiveGoalFromEvidence:
                  '<span>Adaptive Goal:</span> An old translated20-day response claim.',
              },
            },
            diary: {
              calculateExplanation: {
                adaptiveHistoryCaveat: 'Averaging adds20days of lag.',
              },
            },
          },
        },
      },
      interpolation: { escapeValue: false },
    });
    render(
      <I18nextProvider i18n={i18n}>
        <CalculationSettings />
      </I18nextProvider>
    );
    expect(
      screen.getByTestId('adjustment-mode-description')
    ).not.toHaveTextContent(/old translated|20-day/i);
    const limitations = within(
      screen.getByTestId('adaptive-calculation-limitations')
    );
    const timing = limitations.getByText(/synthetic.*6 weeks.*8 weeks/i);
    expect(timing).toBeVisible();
    expect(timing).toHaveTextContent(/consistent daily/i);
    expect(timing).toHaveTextContent(/gaps|sparse/i);
    expect(timing).toHaveTextContent(/limits|capp/i);
    expect(limitations.getByText(/unlogged higher intake/i)).toHaveTextContent(
      /too low/i
    );
    expect(limitations.getByText(/unmarked fasting/i)).toHaveTextContent(
      /too high/i
    );
  });

  it('replaces obsolete translated calibration claims with an uncertainty-aware explanation', async () => {
    mockMode = 'adaptive';
    const i18n = createInstance();
    await i18n.init({
      lng: 'de',
      fallbackLng: 'en',
      resources: {
        en: { translation: en },
        de: {
          translation: {
            settings: {
              goalMode: {
                adaptiveGoalTheGoldStandard:
                  '<span>Adaptive Goal:</span> Gold Standard: uses the last 35 days and learns your unique metabolism.',
              },
            },
          },
        },
      },
      interpolation: { escapeValue: false },
    });
    render(
      <I18nextProvider i18n={i18n}>
        <CalculationSettings />
      </I18nextProvider>
    );

    const explanation = screen.getByTestId('adjustment-mode-description');
    expect(explanation).not.toHaveTextContent(
      /35\s*days|gold\s*standard|unique\s*metabolism/i
    );
    expect(explanation).toHaveTextContent(/gradual/i);
    expect(explanation).toHaveTextContent(/uncertainty/i);
  });

  it.each([
    { unit: 'kcal' as const, band: 500 },
    { unit: 'kJ' as const, band: 2092 },
  ])(
    'shows the adaptive plausibility band as $band $unit',
    async ({ unit, band }) => {
      mockMode = 'adaptive';
      mockEnergyUnit = unit;
      const i18n = createInstance();
      await i18n.init({
        lng: 'en',
        resources: { en: { translation: en } },
        interpolation: { escapeValue: false },
      });
      render(
        <I18nextProvider i18n={i18n}>
          <CalculationSettings />
        </I18nextProvider>
      );
      expect(
        screen.getByText(/plausibility band for each complete estimate/)
      ).toHaveTextContent(`±${band} ${unit}`);
    }
  );

  it('uses the unit-aware English fallback when an older translation has a literal kcal hint', async () => {
    mockMode = 'adaptive';
    mockEnergyUnit = 'kJ';
    const i18n = createInstance();
    await i18n.init({
      lng: 'de',
      fallbackLng: 'en',
      resources: {
        en: { translation: en },
        de: {
          translation: {
            settings: {
              goalMode: {
                inAdaptiveModeThisIs: 'Stale literal hint: ±500 kcal.',
              },
            },
          },
        },
      },
      interpolation: { escapeValue: false },
    });
    render(
      <I18nextProvider i18n={i18n}>
        <CalculationSettings />
      </I18nextProvider>
    );
    expect(
      screen.getByText(/plausibility band for each complete estimate/)
    ).toHaveTextContent('±2092 kJ');
    expect(screen.queryByText(/Stale literal hint/)).toBeNull();
  });

  it('explains the chosen mode in full and keeps its own controls', () => {
    render(<CalculationSettings />);
    expect(screen.getByRole('radio', { name: /Dynamic/ })).toHaveAttribute(
      'aria-checked',
      'true'
    );
    expect(screen.getByTestId('adjustment-mode-description')).toHaveTextContent(
      /^Dynamic Goal: With the Adaptive calculation method/
    );

    fireEvent.click(
      screen.getByRole('radio', { name: /Percentage earn-back/ })
    );
    expect(screen.getByTestId('adjustment-mode-description')).toHaveTextContent(
      /^Percentage Earn-Back: Only earn back a set percentage/
    );
    // The separate-activity switch is a Dynamic-only control.
    expect(
      screen.getByText(/choose Dynamic and turn on "Count activity calories/)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: /Device projection/ }));
    expect(
      screen.getByText('Allow the fallback projection to lower the target')
    ).toBeInTheDocument();
  });
});

describe('Dynamic goal with the Adaptive calculation method (#3689)', () => {
  it('says activity is already in the target and shows the activity level it falls back on', () => {
    render(<CalculationSettings />);
    expect(screen.getByRole('radio', { name: /Dynamic/ })).toHaveTextContent(
      'Activity is already in your Adaptive target'
    );
    expect(screen.getByLabelText('Activity level:')).toBeInTheDocument();
    expect(
      screen.getByText(/your workouts are not added on top/)
    ).toBeInTheDocument();
    expect(screen.queryByText('Eaten - Total Burned')).toBeNull();
    expect(
      screen.getByText(/Shown for reference\. Your Adaptive target/)
    ).toBeInTheDocument();
  });

  it('keeps the earn-back wording and hides the activity level with a Manual target', () => {
    mockMethod = 'manual';
    render(<CalculationSettings />);
    expect(screen.getByRole('radio', { name: /Dynamic/ })).toHaveTextContent(
      'Adds your daily activity to your goal'
    );
    expect(screen.getByTestId('adjustment-mode-description')).toHaveTextContent(
      /^Dynamic Goal: Your calorie goal will dynamically adjust/
    );
    expect(screen.queryByLabelText('Activity level:')).toBeNull();
    expect(screen.getByText('Eaten - Total Burned')).toBeInTheDocument();
  });
});

describe('calorie cycling', () => {
  it('is disabled while exercise calories are added back', () => {
    mockMethod = 'manual';
    render(<CalculationSettings />);
    expect(
      screen.getByText(/Not available while exercise calories are added back/)
    ).toBeInTheDocument();
    expect(
      screen.getByRole('radio', { name: 'Training / rest' })
    ).toBeDisabled();
  });

  it('previews a training week that adds up and saves the pattern', async () => {
    mockMode = 'fixed';
    render(<CalculationSettings />);
    fireEvent.click(screen.getByRole('radio', { name: 'Training / rest' }));

    // Mon, Wed and Fri start as training days at +15%.
    expect(screen.getByTestId('calorie-cycling-toggle-1')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    const preview = within(screen.getByTestId('calorie-cycling-settings'));
    expect(preview.getByTestId('calorie-cycling-week-total')).toHaveTextContent(
      /^Week: [\d,]+ of [\d,]+ kcal \(your daily target [\d,]+ × 7\)$/
    );
    expect(preview.getByTestId('calorie-cycling-day-card')).toBeInTheDocument();
    // Every day differs from the base under this pattern, so the live preview
    // adds a cycling step for the shown day (today until one is picked).
    expect(screen.getByTestId('calorie-cycling-today')).toHaveTextContent(
      /^Calorie cycling \(\w+\): [+−]\d+ kcal$/
    );

    // Picking Wednesday on the chart moves the preview to Wednesday, a
    // training day, without changing the pattern.
    fireEvent.click(screen.getByTestId('calorie-cycling-bar-3'));
    expect(screen.getByTestId('calorie-cycling-today')).toHaveTextContent(
      /^Calorie cycling \(Wednesday\): \+\d+ kcal$/
    );
    expect(screen.getByTestId('calorie-cycling-day-card')).toHaveTextContent(
      /Wednesday · Training|Today · Training/
    );

    fireEvent.click(screen.getByRole('button', { name: /Save Preferences/ }));
    await waitFor(() =>
      expect(mockSave).toHaveBeenCalledWith(
        expect.objectContaining({
          calorieCyclingMode: 'training_rest',
          calorieCyclingOffsets: [0, 15, 0, 15, 0, 15, 0],
        })
      )
    );
  });

  it('blocks saving a training pattern with no training days', () => {
    mockMode = 'fixed';
    mockCyclingMode = 'training_rest';
    mockCyclingOffsets = [0, 15, 0, 0, 0, 0, 0];
    render(<CalculationSettings />);
    fireEvent.click(screen.getByTestId('calorie-cycling-toggle-1'));

    expect(
      screen.getByText(/Choose between 1 and 6 training days/)
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Save Preferences/ })
    ).toBeDisabled();
  });

  it('says cycling is paused while a weekly goal plan is in force', () => {
    mockMode = 'fixed';
    mockCyclingMode = 'training_rest';
    mockCyclingOffsets = [0, 15, 0, 15, 0, 15, 0];
    mockWeeklyGoalPlans = [
      {
        id: 'plan',
        plan_name: 'Plan',
        is_active: true,
        start_date: '2020-01-01',
        end_date: null,
      },
    ];
    render(<CalculationSettings />);
    expect(
      screen.getByText(/A weekly goal plan is active/)
    ).toBeInTheDocument();
  });

  it('labels a high day in the Diary', () => {
    mockCalorieCycling = {
      status: 'active',
      baseTarget: 2000,
      target: 2300,
      delta: 300,
      dayType: 'high',
      floor: 1500,
      clampedToFloor: false,
    };
    render(
      <MemoryRouter>
        <DailyProgress selectedDate="2026-10-19" />
      </MemoryRouter>
    );
    expect(screen.getByTestId('calorie-cycling-badge')).toHaveTextContent(
      'High day +300'
    );
  });
});

it('keeps exercise macro adjustment off by default and saves the explicit choice', async () => {
  render(<CalculationSettings />);
  const toggle = screen.getByRole('switch', {
    name: 'Adjust macro goals with exercise calories',
  });
  expect(toggle).not.toBeChecked();
  fireEvent.click(toggle);
  expect(toggle).toBeChecked();
  expect(mockSave).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /Save Preferences/ }));
  await waitFor(() =>
    expect(mockSave).toHaveBeenCalledWith(
      expect.objectContaining({ adjustMacrosWithExercise: true })
    )
  );
});

it('loads and allows disabling saved exercise macro adjustment', async () => {
  mockExerciseMacros = true;
  render(<CalculationSettings />);
  const toggle = screen.getByRole('switch', {
    name: 'Adjust macro goals with exercise calories',
  });
  expect(toggle).toBeChecked();
  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole('button', { name: /Save Preferences/ }));
  await waitFor(() =>
    expect(mockSave).toHaveBeenCalledWith(
      expect.objectContaining({ adjustMacrosWithExercise: false })
    )
  );
});

it('shows calorie burn deduplication off by default and saves it (#2613)', async () => {
  render(<CalculationSettings />);
  expect(screen.getByText('Calorie burn deduplication')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Save Preferences/ }));
  await waitFor(() =>
    expect(mockSave).toHaveBeenCalledWith(
      expect.objectContaining({ calorieBurnDedupMode: 'off' })
    )
  );
});

it('saves a previously chosen calorie burn deduplication mode (#2613)', async () => {
  mockCalorieBurnDedupMode = 'prefer_wearable';
  render(<CalculationSettings />);
  fireEvent.click(screen.getByRole('button', { name: /Save Preferences/ }));
  await waitFor(() =>
    expect(mockSave).toHaveBeenCalledWith(
      expect.objectContaining({ calorieBurnDedupMode: 'prefer_wearable' })
    )
  );
});

it('offers the split only while macros follow exercise (#1955)', async () => {
  render(<CalculationSettings />);
  expect(screen.queryByText('Split extra calories')).toBeNull();
  fireEvent.click(
    screen.getByRole('switch', {
      name: 'Adjust macro goals with exercise calories',
    })
  );
  fireEvent.click(screen.getByRole('radio', { name: 'Custom split' }));
  fireEvent.click(screen.getByRole('button', { name: 'All carbs' }));

  const save = screen.getByRole('button', { name: /Save Preferences/ });
  const protein = screen.getByLabelText('Protein (% of extra calories)');
  fireEvent.change(protein, { target: { value: '30' } });
  expect(screen.getByRole('alert')).toHaveTextContent('Total: 130%');
  expect(save).toBeDisabled();

  fireEvent.change(protein, { target: { value: '0' } });
  fireEvent.click(save);
  await waitFor(() =>
    expect(mockSave).toHaveBeenCalledWith(
      expect.objectContaining({
        exerciseMacroSplitMode: 'custom',
        exerciseMacroSplit: [0, 100, 0],
      })
    )
  );
});

it('locks the calorie safety floor for a child account', () => {
  mockIsChild = true;
  render(<CalculationSettings />);
  expect(
    screen.getByText('Child accounts always keep the standard safety floor.')
  ).toBeInTheDocument();
  mockIsChild = false;
});

describe('exercise split status', () => {
  it('warns when Adaptive does not count activity separately', () => {
    mockMode = 'dynamic';
    mockMethod = 'adaptive';
    mockSeparate = false;
    mockExerciseMacros = true;
    render(<CalculationSettings />);
    expect(screen.getByTestId('exercise-macro-split-status')).toHaveTextContent(
      /nothing to split.*Count activity calories separately/s
    );
  });

  it('says it is active once activity is counted separately', () => {
    mockMode = 'dynamic';
    mockMethod = 'adaptive';
    mockSeparate = true;
    mockExerciseMacros = true;
    render(<CalculationSettings />);
    expect(screen.getByTestId('exercise-macro-split-status')).toHaveTextContent(
      'Active: exercise calories added to your goal are split as set below.'
    );
  });
});

describe('exercise split explanation', () => {
  it('names the option and explains how the pieces fit', () => {
    mockMode = 'dynamic';
    mockExerciseMacros = true;
    render(<CalculationSettings />);
    expect(screen.getByLabelText('Same proportions as my goals')).toBeTruthy();
    expect(
      screen.getByTestId('exercise-macro-split-same-hint')
    ).toHaveTextContent(
      'Percentage goals grow in the same proportions. Gram goals stay fixed. Use Custom split to grow them.'
    );
    expect(screen.queryByText(/1\. The Calorie goal card/)).toBeNull();
    fireEvent.click(screen.getByText('How this works'));
    expect(screen.getByText(/1\. The Calorie goal card/)).toBeTruthy();
    expect(screen.getByText(/\+25 g carbs and \+11\.1 g fat/)).toBeTruthy();
  });

  it('says calorie cycling follows the goal setting, not workout days', () => {
    render(<CalculationSettings />);
    expect(
      screen.getByTestId('calorie-cycling-earn-back-note')
    ).toHaveTextContent(
      /paused on every day, whether or not you log a workout/
    );
  });
});

describe('breastfeeding (#1929)', () => {
  const monthsAgo = (months: number) => addMonths(todayInZone('UTC'), -months);

  it('hides the fields while off', () => {
    render(<CalculationSettings />);
    expect(screen.queryByLabelText("Baby's date of birth")).toBeNull();
  });

  it('adds nothing when the goal rests on measured expenditure', () => {
    mockBreastfeedingMode = 'exclusive';
    mockBabyBirthDate = monthsAgo(2);
    render(<CalculationSettings />);
    expect(screen.getByTestId('breastfeeding-extra')).toHaveTextContent(
      'Already included in your measured expenditure'
    );
  });

  it('still reads the measured state when the profile has no height or weight', () => {
    // The server estimates from default weight and height, so it knows the
    // goal rests on measured expenditure where the preview's own BMR is 0.
    mockBmr = 0;
    mockBreastfeedingMode = 'exclusive';
    mockBabyBirthDate = monthsAgo(2);
    render(<CalculationSettings />);
    expect(screen.getByTestId('breastfeeding-extra')).toHaveTextContent(
      'Already included in your measured expenditure'
    );
  });

  it.each([
    ['a full profile', 1800],
    ['no height or weight', 0],
  ])(
    'leaves the preview target unchanged by breastfeeding with a mature adaptive TDEE and %s',
    (_name, bmr) => {
      mockBmr = bmr;
      if (bmr === 0) mockCalorieInputs = undefined;
      mockBreastfeedingMode = 'exclusive';
      mockBabyBirthDate = monthsAgo(2);
      const { container } = render(<CalculationSettings />);
      // The 2800 kcal measured TDEE is the target; no 500 kcal is added.
      expect(container.textContent).toContain(
        'Daily Calorie Target: 2800 kcal'
      );
      expect(container.textContent).toContain(
        'Final Energy Budget Target:2800 kcal'
      );
      expect(container.textContent).not.toContain('3300');
    }
  );

  it('hints at the calculated amount in the own-number box instead of a number', () => {
    mockMethod = 'manual';
    mockBreastfeedingMode = 'exclusive';
    mockBabyBirthDate = monthsAgo(2);
    render(<CalculationSettings />);
    expect(screen.getByLabelText(/Use my own number/)).toHaveAttribute(
      'placeholder',
      'Use the calculated amount'
    );
  });

  it('shows the extra calories and saves the own number', async () => {
    mockMethod = 'manual';
    mockBreastfeedingMode = 'partial';
    mockBabyBirthDate = monthsAgo(8);
    render(<CalculationSettings />);
    expect(screen.getByTestId('breastfeeding-extra')).toHaveTextContent(
      'Extra calories: +200 kcal/day'
    );

    fireEvent.change(screen.getByLabelText(/Use my own number/), {
      target: { value: '350' },
    });
    expect(screen.getByTestId('breastfeeding-extra')).toHaveTextContent(
      '+350 kcal/day'
    );
    fireEvent.click(screen.getByRole('button', { name: /Save Preferences/ }));
    await waitFor(() =>
      expect(mockSave).toHaveBeenCalledWith(
        expect.objectContaining({ breastfeedingKcalOverride: 350 })
      )
    );
    expect(mockSave.mock.calls[0][0]).not.toHaveProperty(
      'breastfeedingBabyBirthDate'
    );
  });
});

it('saves the opt-in only when Save Preferences is pressed', async () => {
  render(<CalculationSettings />);
  const toggle = screen.getByRole('switch', {
    name: 'Count activity calories separately',
  });

  expect(toggle).not.toBeChecked();
  fireEvent.click(toggle);
  expect(toggle).toBeChecked();
  expect(mockSave).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /Save Preferences/ }));

  await waitFor(() =>
    expect(mockSave).toHaveBeenCalledWith(
      expect.objectContaining({ adaptiveActivitySeparate: true })
    )
  );
});

it('previews the saved separate baseline while retaining full measured TDEE', () => {
  mockSeparate = true;
  render(<CalculationSettings />);

  expect(screen.getAllByText('2300 kcal').length).toBeGreaterThan(0);
  expect(screen.getByText(/Measured Adaptive TDEE:/)).toHaveTextContent(
    '2800 kcal'
  );
  expect(screen.getByText(/from your saved settings/)).toBeInTheDocument();
});

it('shows the separate baseline in the Diary target calculation', () => {
  mockCalorieInputs = {
    ...defaultCalorieInputs,
    rules: {
      ...CALORIE_RULE_DEFAULTS,
      goal_mode_calculation_method: 'adaptive',
      adaptive_activity_separate: true,
    },
  };
  render(
    <MemoryRouter>
      <DailyProgress selectedDate="2026-10-22" />
    </MemoryRouter>
  );
  fireEvent.click(
    screen.getByRole('button', { name: /How today's target is calculated/ })
  );

  expect(
    screen.getByText('Adaptive baseline (activity excluded):')
  ).toBeInTheDocument();
  expect(
    screen.getByText(/Raw full-day TDEE − average activity/)
  ).toHaveTextContent('2800 − 500 = 2300 kcal');
  expect(screen.getByText('Adaptive baseline = 2300 kcal')).toBeInTheDocument();
});

it('explains a past day with the settings and weight it was calculated from', () => {
  const dayRules = {
    ...CALORIE_RULE_DEFAULTS,
    goal_mode: 'cut' as const,
    bmr_algorithm: 'Oxford',
  };
  mockCalorieInputs = {
    ...defaultCalorieInputs,
    rules: dayRules,
    weightKg: 92,
  };
  render(
    <MemoryRouter>
      <DailyProgress selectedDate="2026-10-01" />
    </MemoryRouter>
  );
  fireEvent.click(
    screen.getByRole('button', { name: /How today's target is calculated/ })
  );

  // Today's settings are Maintain with Mifflin-St Jeor at 80 kg.
  expect(screen.getByText(/0\.0592 × 92 \+ 2\.48/)).toBeInTheDocument();
  expect(screen.getByText(/Cut Deficit \(-15%\)/)).toBeInTheDocument();
  expect(screen.queryByText('Maintain (0% change)')).not.toBeInTheDocument();
});

it('explains an unset past setting with its default, not with today', () => {
  // Today: Percentage Earn-Back, which never separates activity.
  mockMode = 'percentage';
  mockSeparate = true;
  mockCalorieInputs = {
    ...defaultCalorieInputs,
    rules: {
      ...CALORIE_RULE_DEFAULTS,
      goal_mode_calculation_method: 'adaptive',
      adaptive_activity_separate: true,
      // Unset on that day, so the server used Dynamic, which does.
      calorie_goal_adjustment_mode: null,
    },
  };
  render(
    <MemoryRouter>
      <DailyProgress selectedDate="2026-10-01" />
    </MemoryRouter>
  );
  fireEvent.click(
    screen.getByRole('button', { name: /How today's target is calculated/ })
  );

  expect(
    screen.getByText('Adaptive baseline (activity excluded):')
  ).toBeInTheDocument();
});

it('shows the summary error, not a crash, when an older server sends no calorie inputs', () => {
  mockCalorieInputs = undefined;
  render(
    <MemoryRouter>
      <DailyProgress selectedDate="2026-10-22" />
    </MemoryRouter>
  );

  expect(screen.getByText('Daily summary unavailable')).toBeInTheDocument();
});

it('uses full-day TDEE for an unsaved move away from Dynamic while preserving the opt-in', async () => {
  mockSeparate = true;
  render(<CalculationSettings />);
  fireEvent.click(screen.getByRole('radio', { name: /Percentage earn-back/ }));

  for (const label of screen.getAllByText('Adaptive TDEE (Expenditure):')) {
    expect(label.parentElement).toHaveTextContent('2800 kcal');
  }
  fireEvent.click(screen.getByRole('button', { name: /Save Preferences/ }));
  await waitFor(() =>
    expect(mockSave).toHaveBeenCalledWith(
      expect.objectContaining({
        calorieGoalAdjustmentMode: 'percentage',
        adaptiveActivitySeparate: true,
      })
    )
  );
});

it.each([
  ['dynamic', 'manual'],
  ['percentage', 'adaptive'],
  ['adaptive', 'adaptive'],
  ['fixed', 'adaptive'],
  ['tdee', 'adaptive'],
])('keeps the stored option dormant for %s with %s', (mode, method) => {
  mockMode = mode;
  mockMethod = method;
  mockSeparate = true;
  render(<CalculationSettings />);

  expect(
    screen.queryByRole('switch', {
      name: 'Count activity calories separately',
    })
  ).not.toBeInTheDocument();
});

describe('DailyProgress effective goal (#2752)', () => {
  it('shows the goal plus calories earned back, with the parts beneath', () => {
    // Goal 2300, eaten 1000: 1462 remaining means 162 was earned back.
    mockRemaining = 1462;
    mockBurned = 162;
    render(
      <MemoryRouter>
        <DailyProgress selectedDate="2026-10-22" />
      </MemoryRouter>
    );
    expect(screen.getByTestId('daily-progress-goal')).toHaveTextContent('2462');
    expect(
      screen.getByTestId('daily-progress-goal-breakdown')
    ).toHaveTextContent('2300 + 162 burned');
  });

  it('does not show a rounding residual as burned calories', () => {
    // Nothing burned: a one-calorie gap is the server's rounding.
    mockRemaining = 1301;
    render(
      <MemoryRouter>
        <DailyProgress selectedDate="2026-10-22" />
      </MemoryRouter>
    );
    expect(screen.getByTestId('daily-progress-goal')).toHaveTextContent('2300');
    expect(screen.queryByTestId('daily-progress-goal-breakdown')).toBeNull();
  });

  it('shows the plain goal when no exercise is earned back', () => {
    render(
      <MemoryRouter>
        <DailyProgress selectedDate="2026-10-22" />
      </MemoryRouter>
    );
    expect(screen.getByTestId('daily-progress-goal')).toHaveTextContent('2300');
    expect(screen.queryByTestId('daily-progress-goal-breakdown')).toBeNull();
  });
});

describe('DailyProgress fat-loss estimate (#1992)', () => {
  it('shows the deficit and rough body-fat estimate', async () => {
    mockFatLossEstimate = {
      deficitKcal: 500,
      fatChangeGrams: 83,
      kcalPerKg: 6000,
      isPartialDay: false,
    };
    render(
      <MemoryRouter>
        <DailyProgress selectedDate="2026-10-22" />
      </MemoryRouter>
    );
    expect(screen.getByTestId('daily-fat-loss-estimate')).toHaveTextContent(
      'Estimated deficit: 500 kcal · ≈ 83 g body fat'
    );
    expect(screen.queryByText(/Includes resting burn/)).toBeNull();
    const infoButton = screen.getByRole('button', {
      name: 'About this estimate',
    });
    fireEvent.click(infoButton);
    await waitFor(() =>
      expect(screen.getByText(/Includes resting burn/)).toBeInTheDocument()
    );
    expect(
      screen.getByText(
        'Includes resting burn. Rough estimate using 6,000 kcal per kg. Not medical advice.'
      )
    ).toBeInTheDocument();
  });

  it('keeps the explanation behind the info button on today too', async () => {
    mockFatLossEstimate = {
      deficitKcal: 500,
      fatChangeGrams: 83,
      kcalPerKg: 6000,
      isPartialDay: true,
    };
    render(
      <MemoryRouter>
        <DailyProgress selectedDate="2026-10-22" />
      </MemoryRouter>
    );
    expect(screen.queryByText(/Full-day estimate/)).toBeNull();
    const infoButton = screen.getByRole('button', {
      name: 'About this estimate',
    });
    fireEvent.click(infoButton);
    await waitFor(() =>
      expect(
        screen.getByText(/Full-day estimate if you eat nothing more today/)
      ).toBeInTheDocument()
    );
  });

  it('shows only the surplus on a surplus day', () => {
    mockFatLossEstimate = {
      deficitKcal: -300,
      fatChangeGrams: -50,
      kcalPerKg: 6000,
      isPartialDay: false,
    };
    render(
      <MemoryRouter>
        <DailyProgress selectedDate="2026-10-22" />
      </MemoryRouter>
    );
    const box = screen.getByTestId('daily-fat-loss-estimate');
    expect(box).toHaveTextContent('Estimated surplus: 300 kcal');
    expect(box).not.toHaveTextContent('body fat');
  });

  it('hides the estimate when the server omits it', () => {
    render(
      <MemoryRouter>
        <DailyProgress selectedDate="2026-10-22" />
      </MemoryRouter>
    );
    expect(screen.queryByTestId('daily-fat-loss-estimate')).toBeNull();
  });
});

it('offers workout refuel for an Adaptive goal and saves 50% when turned on', async () => {
  mockMode = 'adaptive';
  render(<CalculationSettings />);
  expect(screen.getByTestId('workout-refuel-effect')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('switch', { name: 'Workout refuel' }));
  fireEvent.click(screen.getByRole('button', { name: /Save Preferences/ }));
  await waitFor(() =>
    expect(mockSave).toHaveBeenCalledWith(
      expect.objectContaining({ workoutRefuelPercentage: 50 })
    )
  );
});

it('says workout refuel does nothing with a Percentage goal', () => {
  mockMode = 'percentage';
  mockMethod = 'manual';
  render(<CalculationSettings />);
  expect(screen.getByTestId('workout-refuel-status')).toBeInTheDocument();
});
