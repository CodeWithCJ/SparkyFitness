import React from 'react';
import { mockWindowSize } from '../helpers/mockWindowSize';
import { Alert } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import DiaryCalorieMacroSummary from '../../src/components/DiaryCalorieMacroSummary';
import {
  useAppPreferencesStore,
  __resetAppPreferencesStoreForTests,
} from '../../src/stores/appPreferencesStore';
import type { DailySummary } from '../../src/types/dailySummary';
import type { UserCustomNutrient } from '../../src/hooks/useCustomNutrients';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));

function buildSummary(overrides: Partial<DailySummary> = {}): DailySummary {
  return {
    date: '2026-07-10',
    calorieGoal: 2000,
    caloriesConsumed: 0,
    caloriesBurned: 0,
    activeCalories: 0,
    otherExerciseCalories: 0,
    netCalories: 0,
    remainingCalories: 2000,
    protein: { consumed: 0, goal: 100 },
    carbs: { consumed: 50, goal: 250 },
    fat: { consumed: 0, goal: 67 },
    fiber: { consumed: 15, goal: 30 },
    stepCalories: 0,
    exerciseMinutes: 0,
    exerciseMinutesGoal: 0,
    exerciseCaloriesGoal: 0,
    waterConsumed: 0,
    waterGoal: 2500,
    foodEntries: [],
    exerciseEntries: [],
    calorieBalance: {
      eaten: 0,
      burned: 0,
      remaining: 2000,
      goal: 2000,
      net: 0,
      progress: 0,
      bmr: 0,
      bmrSource: 'formula',
      exerciseSource: 'none',
      tdeeProjection: null,
    },
    customNutrientTotals: {},
    customNutrientGoals: {},
    goals: {} as DailySummary['goals'],
    ...overrides,
  };
}

function renderWidget(
  props: Partial<React.ComponentProps<typeof DiaryCalorieMacroSummary>> = {}
) {
  return render(
    <DiaryCalorieMacroSummary
      summary={buildSummary()}
      showNetCarbs={false}
      customNutrientKeys={[]}
      customNutrients={[]}
      {...props}
    />
  );
}

describe('DiaryCalorieMacroSummary', () => {
  beforeEach(() => {
    __resetAppPreferencesStoreForTests();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    [320, 288, 1, '23%'],
    [320, 288, 1.15, '23%'],
    [360, 328, 1.12, '23%'],
    [360, 328, 1.15, '23%'],
    [360, 328, 1.35, '48%'],
    [360, 328, 3.2, '100%'],
    [402, 370, 3.571, '100%'],
    [1024, 688, 1.3, '23%'],
    [1024, 288, 3.571, '100%'],
  ])(
    'sizes nutrient pills at window %i, grid %i and scale %f',
    (width, gridWidth, fontScale, expected) => {
      mockWindowSize(width, fontScale);
      useAppPreferencesStore.setState({
        diarySummaryVisible: true,
        diarySummaryExpanded: true,
      });
      const { getByTestId, getByText, getAllByTestId } = renderWidget({
        customNutrientKeys: ['Magnesium'],
        customNutrients: [{ id: '1', name: 'Magnesium', unit: 'mg' }],
      });
      fireEvent(getByTestId('diary-nutrient-grid'), 'layout', {
        nativeEvent: { layout: { width: gridWidth } },
      });
      fireEvent.press(getByText('Show full nutrient breakdown'));
      const pills = getAllByTestId('diary-nutrient-pill');
      expect(pills).toHaveLength(19);
      for (const pill of pills) expect(pill).toHaveStyle({ width: expected });
    }
  );

  it('shows the food budget including credited activity beside eaten calories', () => {
    useAppPreferencesStore.setState({ diarySummaryVisible: true });
    const { getByText } = renderWidget({
      summary: buildSummary({
        calorieBalance: {
          ...buildSummary().calorieBalance,
          eaten: 1225,
          goal: 1800,
          burned: 681,
          remaining: 1256,
          progress: 49,
        },
      }),
    });
    expect(getByText(/1,225 \/ 2,481 kcal/)).toBeTruthy();
    expect(getByText(/1,256/)).toBeTruthy();
  });

  it('labels a calorie cycling high day, and nothing when cycling is off', () => {
    useAppPreferencesStore.setState({ diarySummaryVisible: true });
    const high = renderWidget({
      summary: buildSummary({
        calorieCycling: {
          status: 'active',
          baseTarget: 2000,
          target: 2250,
          delta: 250,
          dayType: 'high',
          floor: 1500,
          clampedToFloor: false,
        },
      }),
    });
    expect(high.getByTestId('calorie-cycling-label')).toHaveTextContent(
      'High day +250 kcal'
    );
    high.unmount();

    const off = renderWidget();
    expect(off.queryByTestId('calorie-cycling-label')).toBeNull();
  });

  it('shows the breastfeeding extra or that it is already counted (#1929)', () => {
    useAppPreferencesStore.setState({ diarySummaryVisible: true });
    const added = renderWidget({
      summary: buildSummary({
        breastfeeding: {
          status: 'added',
          calculatedKcal: 500,
          addedKcal: 500,
          source: 'calculated',
          stage: 'months0to6',
        },
      }),
    });
    expect(added.getByTestId('breastfeeding-label')).toHaveTextContent(
      '+500 kcal breastfeeding'
    );
    added.unmount();

    const measured = renderWidget({
      summary: buildSummary({
        breastfeeding: {
          status: 'included_in_measured',
          calculatedKcal: 500,
          addedKcal: 0,
          source: 'calculated',
          stage: 'months0to6',
        },
      }),
    });
    expect(measured.getByTestId('breastfeeding-label')).toHaveTextContent(
      /included in measured expenditure/
    );
  });

  it('renders nothing when diarySummaryVisible is off', () => {
    useAppPreferencesStore.setState({ diarySummaryVisible: false });
    const { toJSON } = renderWidget();
    expect(toJSON()).toBeNull();
  });

  it('renders only the calorie row when collapsed (default)', () => {
    useAppPreferencesStore.setState({
      diarySummaryVisible: true,
      diarySummaryExpanded: false,
    });
    const { getByText, queryByText } = renderWidget({
      summary: buildSummary({
        calorieBalance: {
          ...buildSummary().calorieBalance,
          eaten: 500,
          goal: 2000,
          remaining: 1500,
        },
      }),
    });
    expect(getByText('Summary')).toBeTruthy();
    expect(getByText(/500 \/ 2,000 kcal/)).toBeTruthy();
    expect(getByText(/1,500/)).toBeTruthy();
    expect(getByText(/remaining/)).toBeTruthy();
    expect(queryByText('Protein')).toBeNull();
  });

  it('reveals the macro pill grid when diarySummaryExpanded is true', () => {
    useAppPreferencesStore.setState({
      diarySummaryVisible: true,
      diarySummaryExpanded: true,
    });
    const { getByText } = renderWidget();
    expect(getByText('Protein')).toBeTruthy();
    expect(getByText('Carbs')).toBeTruthy();
    expect(getByText('Fat')).toBeTruthy();
    expect(getByText('Fiber')).toBeTruthy();
  });

  it('shows "over" instead of "remaining" when remaining is negative', () => {
    useAppPreferencesStore.setState({
      diarySummaryVisible: true,
      diarySummaryExpanded: false,
    });
    const { getByText } = renderWidget({
      summary: buildSummary({
        calorieBalance: {
          ...buildSummary().calorieBalance,
          eaten: 2500,
          goal: 2000,
          remaining: -500,
        },
      }),
    });
    expect(getByText(/over/)).toBeTruthy();
  });

  it('uses calorieBalance.remaining rather than deriving goal - eaten, so exercise/BMR-aware calorie modes stay correct', () => {
    // Simulates a dynamic/TDEE calorie mode where remaining includes an
    // exercise credit, so it diverges from a naive goal - eaten calculation
    // (2000 - 500 would be 1500, but the server-computed remaining is 1800).
    useAppPreferencesStore.setState({
      diarySummaryVisible: true,
      diarySummaryExpanded: false,
    });
    const { getByText, queryByText } = renderWidget({
      summary: buildSummary({
        calorieBalance: {
          ...buildSummary().calorieBalance,
          eaten: 500,
          goal: 2000,
          remaining: 1800,
        },
      }),
    });
    expect(getByText(/1,800/)).toBeTruthy();
    expect(queryByText(/1,500/)).toBeNull();
  });

  it('shows the projected device TDEE and Goal Mode target', () => {
    useAppPreferencesStore.setState({
      diarySummaryVisible: true,
      diarySummaryExpanded: false,
    });
    const { getByText } = renderWidget({
      summary: buildSummary({
        calorieBalance: {
          ...buildSummary().calorieBalance,
          goal: 2160,
          remaining: 1660,
          tdeeProjection: {
            projectedBurn: 2400,
            baselineBurn: 2400,
            adjustment: 160,
            targetCalories: 2160,
            source: 'health_connect_total',
          },
        },
      }),
    });

    expect(getByText('Projected TDEE: 2,400 kcal')).toBeTruthy();
    expect(getByText('Goal Mode target: 2,160 kcal')).toBeTruthy();
    expect(getByText('Device total calories')).toBeTruthy();
  });

  it('supports the prior-server projection shape during rolling upgrades', () => {
    useAppPreferencesStore.setState({
      diarySummaryVisible: true,
      diarySummaryExpanded: false,
    });
    const { getByText } = renderWidget({
      summary: buildSummary({
        calorieBalance: {
          ...buildSummary().calorieBalance,
          goal: 2160,
          tdeeProjection: {
            projectedBurn: 2400,
            baselineBurn: 2200,
            adjustment: 160,
          } as unknown as NonNullable<
            DailySummary['calorieBalance']['tdeeProjection']
          >,
        },
      }),
    });

    expect(getByText('Goal Mode target: 2,160 kcal')).toBeTruthy();
    expect(getByText('Device projection')).toBeTruthy();
  });

  it('still renders the calorie row (without a goal bar/suffix) when no goal is configured', () => {
    useAppPreferencesStore.setState({
      diarySummaryVisible: true,
      diarySummaryExpanded: false,
    });
    const { getByText, queryByText, toJSON } = renderWidget({
      summary: buildSummary({
        calorieGoal: 0,
        calorieBalance: {
          ...buildSummary().calorieBalance,
          eaten: 300,
          goal: 0,
        },
      }),
    });
    expect(toJSON()).not.toBeNull();
    expect(getByText(/300/)).toBeTruthy();
    expect(queryByText(/2,000/)).toBeNull();
  });

  it('shows total carbs labeled "Carbs" when showNetCarbs is false', () => {
    useAppPreferencesStore.setState({
      diarySummaryVisible: true,
      diarySummaryExpanded: true,
    });
    const { getByText, queryByText } = renderWidget({
      summary: buildSummary({
        carbs: { consumed: 50, goal: 250 },
        fiber: { consumed: 15, goal: 30 },
      }),
      showNetCarbs: false,
    });
    expect(getByText('Carbs')).toBeTruthy();
    expect(queryByText('Net Carbs')).toBeNull();
  });

  it('swaps to Net Carbs (carbs - fiber) when showNetCarbs is true', () => {
    useAppPreferencesStore.setState({
      diarySummaryVisible: true,
      diarySummaryExpanded: true,
    });
    const { getByText, queryByText } = renderWidget({
      summary: buildSummary({
        carbs: { consumed: 50, goal: 250 },
        fiber: { consumed: 15, goal: 30 },
      }),
      showNetCarbs: true,
    });
    expect(getByText('Net Carbs')).toBeTruthy();
    expect(queryByText('Carbs')).toBeNull();
  });

  it('renders custom nutrient pills up to the provided customNutrientKeys list', () => {
    useAppPreferencesStore.setState({
      diarySummaryVisible: true,
      diarySummaryExpanded: true,
    });
    const customNutrients: UserCustomNutrient[] = [
      { id: '1', name: 'Omega-3', unit: 'mg' },
      { id: '2', name: 'Magnesium', unit: 'mg' },
    ];
    const { getByText } = renderWidget({
      summary: buildSummary({
        customNutrientTotals: { 'Omega-3': 200, Magnesium: 50 },
        customNutrientGoals: { 'Omega-3': 500, Magnesium: 400 },
      }),
      customNutrientKeys: ['Omega-3', 'Magnesium'],
      customNutrients,
    });
    expect(getByText('Omega-3')).toBeTruthy();
    expect(getByText('Magnesium')).toBeTruthy();
  });

  it('shows the deficit and puts the explanation behind the info button (#1992)', () => {
    useAppPreferencesStore.setState({
      diarySummaryVisible: true,
      diarySummaryExpanded: false,
    });
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const { getByTestId, getByText, queryByText } = renderWidget({
      summary: buildSummary({
        calorieBalance: {
          ...buildSummary().calorieBalance,
          fatLossEstimate: {
            deficitKcal: 500,
            fatChangeGrams: 83,
            kcalPerKg: 6000,
            isPartialDay: false,
          },
        },
      }),
    });
    expect(getByTestId('fat-loss-estimate')).toBeTruthy();
    expect(
      getByText(/Estimated deficit: 500 kcal · ≈ 83 g body fat/)
    ).toBeTruthy();
    expect(queryByText(/Includes resting burn/)).toBeNull();

    fireEvent.press(getByTestId('fat-loss-estimate-info'));
    expect(alertSpy).toHaveBeenCalledWith(
      'About this estimate',
      'Includes resting burn. Rough estimate using 6,000 kcal per kg. Not medical advice.'
    );
    alertSpy.mockRestore();
  });

  it('explains that today is a full-day estimate via the info button', () => {
    useAppPreferencesStore.setState({
      diarySummaryVisible: true,
      diarySummaryExpanded: false,
    });
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const { getByTestId, queryByText } = renderWidget({
      summary: buildSummary({
        calorieBalance: {
          ...buildSummary().calorieBalance,
          fatLossEstimate: {
            deficitKcal: 500,
            fatChangeGrams: 83,
            kcalPerKg: 6000,
            isPartialDay: true,
          },
        },
      }),
    });
    expect(queryByText(/Full-day estimate/)).toBeNull();
    fireEvent.press(getByTestId('fat-loss-estimate-info'));
    expect(alertSpy).toHaveBeenCalledWith(
      'About this estimate',
      expect.stringContaining(
        'Full-day estimate if you eat nothing more today.'
      )
    );
    alertSpy.mockRestore();
  });

  it('shows only the surplus on a surplus day', () => {
    useAppPreferencesStore.setState({
      diarySummaryVisible: true,
      diarySummaryExpanded: false,
    });
    const { getByText, queryByText } = renderWidget({
      summary: buildSummary({
        calorieBalance: {
          ...buildSummary().calorieBalance,
          fatLossEstimate: {
            deficitKcal: -300,
            fatChangeGrams: -50,
            kcalPerKg: 6000,
            isPartialDay: false,
          },
        },
      }),
    });
    expect(getByText(/Estimated surplus: 300 kcal/)).toBeTruthy();
    expect(queryByText(/body fat/)).toBeNull();
  });

  it('hides the fat-loss estimate when the server omits it', () => {
    useAppPreferencesStore.setState({
      diarySummaryVisible: true,
      diarySummaryExpanded: false,
    });
    const { queryByTestId } = renderWidget();
    expect(queryByTestId('fat-loss-estimate')).toBeNull();
  });

  it('renders no custom nutrient pills when customNutrientKeys is empty', () => {
    useAppPreferencesStore.setState({
      diarySummaryVisible: true,
      diarySummaryExpanded: true,
    });
    const { queryByText } = renderWidget({
      customNutrientKeys: [],
      customNutrients: [],
    });
    expect(queryByText('Omega-3')).toBeNull();
  });

  it('shows the day amount and goal of a pinned built-in nutrient (#4581)', () => {
    useAppPreferencesStore.setState({
      diarySummaryVisible: true,
      diarySummaryExpanded: true,
    });
    const { getByText, queryByText } = renderWidget({
      customNutrientKeys: ['caffeine_mg', 'alcohol_g', 'Creatine'],
      customNutrients: [
        { id: '1', name: 'Creatine', unit: 'g' },
      ] as UserCustomNutrient[],
      summary: buildSummary({
        foodEntries: [
          { quantity: 2, serving_size: 1, caffeine_mg: 75 },
          { quantity: 500, serving_size: 250, alcohol_g: 16 },
        ] as DailySummary['foodEntries'],
        goals: { caffeine_mg: 400 } as DailySummary['goals'],
        customNutrientTotals: { Creatine: 5 },
      }),
    });
    expect(getByText('150mg / 400mg')).toBeTruthy();
    expect(getByText('32g')).toBeTruthy();
    expect(getByText('5g')).toBeTruthy();
    expect(queryByText('0mg')).toBeNull();
  });

  it('counts supplement doses in pinned nutrients and the full breakdown alike', () => {
    useAppPreferencesStore.setState({
      diarySummaryVisible: true,
      diarySummaryExpanded: true,
    });
    const { getAllByText, getByText } = renderWidget({
      customNutrientKeys: ['caffeine_mg'],
      summary: buildSummary({
        foodEntries: [
          { quantity: 1, serving_size: 1, caffeine_mg: 80 },
        ] as DailySummary['foodEntries'],
        supplementTotals: {
          caffeine_mg: 100,
        } as DailySummary['supplementTotals'],
      }),
    });
    fireEvent.press(getByText('Show full nutrient breakdown'));
    expect(getAllByText('180mg')).toHaveLength(2);
  });
});
