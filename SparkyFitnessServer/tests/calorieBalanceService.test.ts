import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { ExerciseSessionResponse } from '@workspace/shared';
import {
  computeCalorieBalance,
  computeExerciseMacroCredit,
  extractExerciseStats,
  resolveDeviceProjectionSnapshot,
  resolveDayFraction,
  sumFoodEntryCalories,
  type CalorieBalanceInputs,
} from '../services/calorieBalanceService.js';
import bmrService from '../services/bmrService.js';
import { ageOnDay } from '../utils/dateHelpers.js';

vi.mock('../services/bmrService.js', () => ({
  default: { calculateBmr: vi.fn() },
}));

const BMR = 2000;

describe('weekly goal on device projection', () => {
  test('applies the configured floor to a weekly goal with a manual calculation baseline', () => {
    const balance = computeCalorieBalance(
      inputs({
        adjustedGoalCalories: 2200,
        deviceTotalCalories: 2200,
        deviceTotalDayFraction: 1,
        userPreferences: {
          calorie_goal_adjustment_mode: 'tdee',
          goal_mode: 'weekly',
          goal_mode_calculation_method: 'manual',
          goal_mode_weekly_change_kg: -2,
          calorie_safety_floor_mode: 'custom',
          calorie_safety_floor_value: 1500,
        },
      })
    );
    expect(balance.goal).toBe(1500);
  });

  test.each([-0.5, 0, 0.25])(
    'applies %s kg/week once to device TDEE',
    (rate) => {
      const balance = computeCalorieBalance(
        inputs({
          adjustedGoalCalories: 2200,
          eatenCalories: 1000,
          deviceTotalCalories: 3000,
          deviceTotalDayFraction: 1,
          userPreferences: {
            calorie_goal_adjustment_mode: 'tdee',
            goal_mode: 'weekly',
            goal_mode_weekly_change_kg: rate,
          },
        })
      );
      const expectedTarget = Math.round(3000 + (rate * 6000) / 7);
      expect(balance.goal).toBe(expectedTarget);
      expect(balance.remaining).toBe(expectedTarget - 1000);
    }
  );
});

beforeEach(() => {
  vi.mocked(bmrService.calculateBmr).mockReturnValue(BMR);
});

const inputs = (
  overrides: Partial<CalorieBalanceInputs> = {}
): CalorieBalanceInputs => ({
  date: '2026-10-01',
  eatenCalories: 2000,
  exercise: { activeCalories: 0, otherCalories: 0, activitySteps: 0 },
  backgroundStepCalories: 0,
  adjustedGoalCalories: 1962,
  userProfile: { date_of_birth: '1990-01-01', gender: 'male' },
  userPreferences: {
    timezone: 'UTC',
    activity_level: 'not_much',
    calorie_goal_adjustment_mode: 'dynamic',
    include_bmr_in_net_calories: false,
  },
  measurements: { weight: 80, height: 180 },
  dayFraction: 1,
  ...overrides,
});

describe('ageOnDay', () => {
  test.each([
    ['1990-06-15', '2026-06-14', 35],
    ['1990-06-15', '2026-06-15', 36],
    ['2000-02-29', '2026-02-28', 25],
    ['2000-02-29', '2026-03-01', 26],
    ['1990-12-31', '2026-12-31', 36],
    ['1990-12-31', '2027-01-01', 36],
  ])('born %s is the right age on %s', (dob, day, age) => {
    expect(ageOnDay(dob, day)).toBe(age);
  });

  // pg reads a DATE column as local midnight.
  test('takes a date of birth read from the database', () => {
    expect(ageOnDay(new Date(1990, 5, 15), '2026-06-14')).toBe(35);
    expect(ageOnDay(new Date(1990, 5, 15), '2026-06-15')).toBe(36);
  });

  test('is null without a date of birth', () => {
    expect(ageOnDay(null, '2026-06-15')).toBeNull();
  });
});

describe('age in the BMR formula', () => {
  test.each([
    ['2026-06-14', 35],
    ['2026-06-15', 36],
  ])('on %s is the age that day', (date, age) => {
    computeCalorieBalance(
      inputs({
        date,
        userProfile: { date_of_birth: '1990-06-15', gender: 'male' },
      })
    );

    expect(bmrService.calculateBmr).toHaveBeenCalledWith(
      expect.any(String),
      80,
      180,
      age,
      'male',
      undefined
    );
  });
});

describe('food budget progress', () => {
  test.each([
    ['dynamic', 100, 1256, 49],
    ['percentage', 50, 915.5, 57],
    ['fixed', 100, 575, 68],
    ['adaptive', 100, 575, 68],
  ] as const)(
    '%s credits only the configured activity in progress',
    (mode, percentage, remaining, progress) => {
      const balance = computeCalorieBalance(
        inputs({
          adjustedGoalCalories: 1800,
          eatenCalories: 1225,
          backgroundStepCalories: 681,
          userPreferences: {
            calorie_goal_adjustment_mode: mode,
            exercise_calorie_percentage: percentage,
          },
        })
      );

      expect(balance.eaten).toBe(1225);
      expect(balance.burned).toBe(681);
      expect(balance.remaining).toBe(Math.round(remaining));
      expect(balance.goal).toBe(1800);
      expect(balance.progress).toBe(progress);
    }
  );

  test('activity cannot erase food progress when burn exceeds intake', () => {
    const balance = computeCalorieBalance(
      inputs({
        adjustedGoalCalories: 1800,
        eatenCalories: 500,
        backgroundStepCalories: 1000,
      })
    );
    expect(balance.remaining).toBe(2300);
    expect(balance.progress).toBe(18);
  });

  test('preserves overflow after the activity-adjusted budget is exceeded', () => {
    const balance = computeCalorieBalance(
      inputs({
        adjustedGoalCalories: 1800,
        eatenCalories: 3000,
        backgroundStepCalories: 600,
      })
    );
    expect(balance.remaining).toBe(-600);
    expect(balance.progress).toBe(125);
  });
});

describe('resolveExerciseCalories via computeCalorieBalance', () => {
  /**
   * Aug 11 from issue #2094: a 641 kcal logged workout, a 774 kcal device summary, and
   * 138 kcal of background steps. The correct credit is max(774, 641 + 138) = 779.
   * The Reports page used to sum them and credit 1415.
   */
  test('caps background step fallback at the device active-calories summary (#3612)', () => {
    const balance = computeCalorieBalance(
      inputs({
        exercise: { activeCalories: 774, otherCalories: 641, activitySteps: 0 },
        backgroundStepCalories: 138,
      })
    );

    expect(balance.burned).toBe(774);
    expect(balance.burned).not.toBe(1415);
    expect(balance.exerciseSource).toBe('active');
  });

  test('does not let step-calorie fallback exceed active calories when workouts omit steps (#3612)', () => {
    const balance = computeCalorieBalance(
      inputs({
        exercise: { activeCalories: 634, otherCalories: 318, activitySteps: 0 },
        backgroundStepCalories: 410,
      })
    );

    expect(balance.burned).toBe(634);
    expect(balance.exerciseSource).toBe('active');
  });

  /**
   * Aug 8 from issue #2094: no exercise entries at all, only steps. The Reports page
   * could not see step calories, so it credited zero.
   */
  test('credits a steps-only day', () => {
    const balance = computeCalorieBalance(
      inputs({ backgroundStepCalories: 174 })
    );

    expect(balance.burned).toBe(174);
    expect(balance.exerciseSource).toBe('steps');
  });

  test('takes the device summary when it exceeds logged + steps', () => {
    const balance = computeCalorieBalance(
      inputs({
        exercise: {
          activeCalories: 1200,
          otherCalories: 641,
          activitySteps: 0,
        },
        backgroundStepCalories: 138,
      })
    );

    expect(balance.burned).toBe(1200);
    expect(balance.burned).not.toBe(1979);
    expect(balance.exerciseSource).toBe('active');
  });

  test('a tie goes to the device summary', () => {
    const balance = computeCalorieBalance(
      inputs({
        exercise: { activeCalories: 779, otherCalories: 641, activitySteps: 0 },
        backgroundStepCalories: 138,
      })
    );

    expect(balance.burned).toBe(779);
    expect(balance.exerciseSource).toBe('active');
  });

  test('an empty day credits nothing', () => {
    const balance = computeCalorieBalance(inputs());
    expect(balance.burned).toBe(0);
    expect(balance.exerciseSource).toBe('none');
  });
});

describe('include_bmr_in_net_calories', () => {
  test('folds BMR into burned and remaining when enabled', () => {
    const withBmr = computeCalorieBalance(
      inputs({
        backgroundStepCalories: 174,
        userPreferences: {
          timezone: 'UTC',
          activity_level: 'not_much',
          calorie_goal_adjustment_mode: 'dynamic',
          include_bmr_in_net_calories: true,
        },
      })
    );

    expect(withBmr.burned).toBe(174 + BMR);
    // dynamic: remaining = goal - (eaten - burned)
    expect(withBmr.remaining).toBe(1962 - (2000 - (174 + BMR)));
  });

  test('excludes BMR when disabled', () => {
    const withoutBmr = computeCalorieBalance(
      inputs({ backgroundStepCalories: 174 })
    );
    expect(withoutBmr.burned).toBe(174);
  });
});

describe('adjustment modes', () => {
  const modes = [
    'dynamic',
    'percentage',
    'tdee',
    'smart',
    'adaptive',
    'fixed',
  ] as const;

  test.each(modes)('%s produces a coherent balance', (mode) => {
    const balance = computeCalorieBalance(
      inputs({
        exercise: { activeCalories: 0, otherCalories: 500, activitySteps: 0 },
        userPreferences: {
          timezone: 'UTC',
          activity_level: 'not_much',
          calorie_goal_adjustment_mode: mode,
          include_bmr_in_net_calories: false,
          exercise_calorie_percentage: 100,
        },
      })
    );

    // The identity the Reports chart relies on to turn `remaining` back into a goal.
    expect(balance.eaten + balance.remaining).toBeGreaterThan(0);
    expect(balance.burned).toBe(500);
  });

  test('dynamic credits the full exercise arm, fixed credits none', () => {
    const exercise = {
      activeCalories: 0,
      otherCalories: 500,
      activitySteps: 0,
    };
    const base = {
      timezone: 'UTC',
      activity_level: 'not_much',
      include_bmr_in_net_calories: false,
    };

    const dynamic = computeCalorieBalance(
      inputs({
        exercise,
        userPreferences: {
          ...base,
          calorie_goal_adjustment_mode: 'dynamic',
        },
      })
    );
    const fixed = computeCalorieBalance(
      inputs({
        exercise,
        userPreferences: { ...base, calorie_goal_adjustment_mode: 'fixed' },
      })
    );

    expect(dynamic.eaten + dynamic.remaining).toBe(1962 + 500);
    expect(fixed.eaten + fixed.remaining).toBe(1962);
  });

  test('percentage credits only the configured share', () => {
    const balance = computeCalorieBalance(
      inputs({
        exercise: { activeCalories: 0, otherCalories: 500, activitySteps: 0 },
        userPreferences: {
          timezone: 'UTC',
          activity_level: 'not_much',
          include_bmr_in_net_calories: false,
          calorie_goal_adjustment_mode: 'percentage',
          exercise_calorie_percentage: 50,
        },
      })
    );

    expect(balance.eaten + balance.remaining).toBe(1962 + 250);
  });
});

describe('adaptive calculation with activity earn-back', () => {
  test.each(['dynamic', 'percentage'] as const)(
    '%s does not add activity or BMR to a target based on full-day TDEE',
    (mode) => {
      const balance = computeCalorieBalance(
        inputs({
          adjustedGoalCalories: 2400,
          eatenCalories: 2100,
          exercise: { activeCalories: 0, otherCalories: 600, activitySteps: 0 },
          backgroundStepCalories: 200,
          userPreferences: {
            ...inputs().userPreferences,
            calorie_goal_adjustment_mode: mode,
            goal_mode_calculation_method: 'adaptive',
            include_bmr_in_net_calories: true,
            exercise_calorie_percentage: 50,
          },
        })
      );

      expect(balance.goal).toBe(2400);
      expect(balance.remaining).toBe(300);
      expect(balance.progress).toBe(88);
      // Activity still belongs in the burn/net statistics, even though the
      // full-day target already includes it.
      expect(balance.burned).toBe(2800);
      expect(balance.net).toBe(-700);
    }
  );

  test('the default dynamic mode also respects the adaptive baseline', () => {
    const balance = computeCalorieBalance(
      inputs({
        backgroundStepCalories: 300,
        userPreferences: { goal_mode_calculation_method: 'adaptive' },
      })
    );
    expect(balance.remaining).toBe(1962 - 2000);
  });

  test.each([
    ['dynamic', 700],
    ['percentage', 450],
  ] as const)(
    '%s preserves manual-target credit when BMR is unavailable',
    (mode, expectedRemaining) => {
      vi.mocked(bmrService.calculateBmr).mockReturnValue(0);
      const balance = computeCalorieBalance(
        inputs({
          adjustedGoalCalories: 2000,
          eatenCalories: 1800,
          exercise: { activeCalories: 0, otherCalories: 500, activitySteps: 0 },
          userPreferences: {
            ...inputs().userPreferences,
            calorie_goal_adjustment_mode: mode,
            goal_mode_calculation_method: 'adaptive',
            exercise_calorie_percentage: 50,
          },
        })
      );
      // goalService cannot replace the stored target when BMR is zero.
      expect(balance.remaining).toBe(expectedRemaining);
    }
  );
});

describe('dayFraction / tdee projection', () => {
  const tdeePrefs = {
    timezone: 'UTC',
    activity_level: 'not_much',
    include_bmr_in_net_calories: false,
    calorie_goal_adjustment_mode: 'tdee' as const,
    tdee_allow_negative_adjustment: true,
  };

  test('a completed day is not extrapolated', () => {
    const balance = computeCalorieBalance(
      inputs({
        exercise: { activeCalories: 0, otherCalories: 500, activitySteps: 0 },
        userPreferences: tdeePrefs,
        dayFraction: 1,
      })
    );

    expect(balance.tdeeProjection?.projectedBurn).toBe(BMR + 500);
  });

  test('keeps the breastfeeding extra on the projected target (#1929)', () => {
    const projected = (extraGoalKcal: number) =>
      computeCalorieBalance(
        inputs({
          adjustedGoalCalories: 2000 + extraGoalKcal,
          deviceTotalCalories: 2400,
          userPreferences: { ...tdeePrefs, goal_mode: 'maintain' },
          dayFraction: 1,
          extraGoalKcal,
        })
      ).goal;

    expect(projected(500)).toBe(projected(0) + 500);
  });

  test('keeps the weekly budget change on the projected target', () => {
    const projected = (weeklyBudgetShiftKcal: number) =>
      computeCalorieBalance(
        inputs({
          adjustedGoalCalories: 2000 + weeklyBudgetShiftKcal,
          deviceTotalCalories: 2400,
          userPreferences: { ...tdeePrefs, goal_mode: 'maintain' },
          dayFraction: 1,
          weeklyBudgetShiftKcal,
        })
      ).goal;

    expect(projected(-150)).toBe(projected(0) - 150);
  });

  test('leaves the exercise macro credit unchanged with the extra', () => {
    const credit = (extraGoalKcal: number) =>
      computeExerciseMacroCredit(
        inputs({
          adjustedGoalCalories: 2000 + extraGoalKcal,
          exercise: {
            activeCalories: 500,
            otherCalories: 0,
            activitySteps: 0,
          },
          userPreferences: { ...tdeePrefs, goal_mode: 'maintain' },
          dayFraction: 1,
          extraGoalKcal,
        })
      );

    expect(credit(500)).toBe(credit(0));
  });

  test("macro credit keeps the device's resting burn when the workouts pass its total", () => {
    // 1000 by noon is below the 1200 kcal of workouts, so it isn't the floor,
    // but its 750 resting still scales to 1500: 1500 + 1200 + the usual 400.
    // Without the workouts it is 1500 + 400, so only they earn credit.
    const credit = computeExerciseMacroCredit(
      inputs({
        eatenCalories: 0,
        adjustedGoalCalories: 1800,
        exercise: {
          activeCalories: 250,
          otherCalories: 1200,
          activitySteps: 0,
        },
        userPreferences: { ...tdeePrefs, goal_mode: 'maintain' },
        deviceTotalCalories: 1000,
        deviceRestingCalories: 750,
        deviceTotalDayFraction: 0.5,
        dayFraction: 0.5,
        usualActivityCalories: 400,
      })
    );

    expect(credit).toBe(1200);
  });

  test('macro credit keeps the device floor without its activity', () => {
    // 2500 resting by noon scales to an implausible 5000, so resting is BMR,
    // but the 2600 the device has counted is the floor. Without the 100 of
    // activity the floor is 2500, so only that 100 earns credit.
    const credit = computeExerciseMacroCredit(
      inputs({
        eatenCalories: 0,
        adjustedGoalCalories: 2000,
        exercise: { activeCalories: 100, otherCalories: 0, activitySteps: 0 },
        userPreferences: { ...tdeePrefs, goal_mode: 'maintain' },
        deviceTotalCalories: 2600,
        deviceRestingCalories: 2500,
        deviceTotalDayFraction: 0.5,
        dayFraction: 0.5,
        usualActivityCalories: 400,
      })
    );

    expect(credit).toBe(100);
  });

  test('macro credit on a finished day counts only the activity inside the device total', () => {
    // The device counted 300 active of its 2600, so 2300 was resting. The 200
    // kcal of logged workouts it never saw did not raise the target either.
    const credit = (deviceRestingCalories: number | null) =>
      computeExerciseMacroCredit(
        inputs({
          eatenCalories: 0,
          adjustedGoalCalories: 2000,
          exercise: {
            activeCalories: 300,
            otherCalories: 500,
            activitySteps: 0,
          },
          userPreferences: { ...tdeePrefs, goal_mode: 'maintain' },
          deviceTotalCalories: 2600,
          deviceRestingCalories,
          deviceTotalDayFraction: 1,
          dayFraction: 1,
        })
      );

    expect(credit(2300)).toBe(300);
    // Without its own resting part, the day's Active Calories (maybe another
    // source's) don't stand in: the total less all the activity does.
    expect(credit(null)).toBe(500);
  });

  test('macro credit on a finished day earns nothing for everyday movement the device counted', () => {
    // 2400 is 1400 resting and 1000 the device counted as active, only 200 of
    // it a logged workout. The other 800 is walking about, not exercise.
    const credit = computeExerciseMacroCredit(
      inputs({
        eatenCalories: 0,
        adjustedGoalCalories: 1800,
        exercise: { activeCalories: 0, otherCalories: 200, activitySteps: 0 },
        userPreferences: { ...tdeePrefs, goal_mode: 'maintain' },
        deviceTotalCalories: 2400,
        deviceRestingCalories: 1400,
        deviceTotalDayFraction: 1,
        dayFraction: 1,
      })
    );

    expect(credit).toBe(200);
  });

  test('a day in progress counts its workout once and expects the usual activity still to come (#3933)', () => {
    const balance = computeCalorieBalance(
      inputs({
        exercise: { activeCalories: 0, otherCalories: 500, activitySteps: 0 },
        userPreferences: tdeePrefs,
        dayFraction: 0.5,
      })
    );

    // 'not_much' expects BMR × 0.2 of everyday activity.
    expect(balance.tdeeProjection?.projectedBurn).toBe(BMR + 500 + 400);
    expect(balance.tdeeProjection?.dayInProgress).toEqual({
      resting: BMR,
      restingSource: 'bmr',
      workouts: 500,
      activity: 0,
      usualActivity: 400,
      usualActivitySource: 'activity_level',
    });
  });

  test("a day in progress uses the person's usual activity when it's known", () => {
    const balance = computeCalorieBalance(
      inputs({
        userPreferences: tdeePrefs,
        dayFraction: 0.5,
        usualActivityCalories: 650,
      })
    );

    expect(balance.tdeeProjection?.projectedBurn).toBe(BMR + 650);
  });

  test('a finished day leaves the usual activity out', () => {
    const balance = computeCalorieBalance(
      inputs({
        userPreferences: tdeePrefs,
        dayFraction: 1,
        usualActivityCalories: 650,
      })
    );

    expect(balance.tdeeProjection?.projectedBurn).toBe(BMR);
    expect(balance.tdeeProjection?.dayInProgress).toBeUndefined();
  });

  test.each([
    ['maintain', 0, 2700],
    ['manual', -10, 2430],
    ['manual', 10, 2970],
  ])(
    "uses the device's whole-day burn as TDEE before applying %s (%s%%)",
    (goalMode, customPercentage, expectedTarget) => {
      // 1600 by midday, 1100 of it resting: 2200 for the day, plus the 500
      // active already past the usual 400.
      const balance = computeCalorieBalance(
        inputs({
          adjustedGoalCalories: 1800,
          deviceTotalCalories: 1600,
          deviceRestingCalories: 1100,
          exercise: {
            activeCalories: 500,
            otherCalories: 0,
            activitySteps: 0,
          },
          userPreferences: {
            ...tdeePrefs,
            goal_mode: goalMode,
            goal_mode_custom_percentage: customPercentage,
          },
          dayFraction: 0.5,
        })
      );

      expect(balance.tdeeProjection).toEqual({
        projectedBurn: 2700,
        baselineBurn: 2400,
        adjustment: expectedTarget - 1800,
        targetCalories: expectedTarget,
        source: 'health_connect_total',
        dayInProgress: {
          resting: 2200,
          restingSource: 'device',
          workouts: 0,
          activity: 500,
          usualActivity: 400,
          usualActivitySource: 'activity_level',
        },
      });
      expect(balance.goal).toBe(expectedTarget);
      expect(balance.remaining).toBe(expectedTarget - 2000);
    }
  );

  test('uses a completed Health Connect day without extrapolating it', () => {
    const balance = computeCalorieBalance(
      inputs({
        adjustedGoalCalories: 2000,
        deviceTotalCalories: 2300,
        userPreferences: {
          ...tdeePrefs,
          goal_mode: 'maintain',
        },
        dayFraction: 1,
      })
    );

    expect(balance.tdeeProjection?.projectedBurn).toBe(2300);
    expect(balance.tdeeProjection?.targetCalories).toBe(2300);
    expect(balance.goal).toBe(2300);
  });

  test('scales the resting burn from the device sample time instead of the later view time', () => {
    const balance = computeCalorieBalance({
      ...inputs({
        adjustedGoalCalories: 2000,
        deviceTotalCalories: 1200,
        deviceRestingCalories: 1050,
        exercise: { activeCalories: 150, otherCalories: 0, activitySteps: 0 },
        userPreferences: {
          ...tdeePrefs,
          goal_mode: 'maintain',
        },
        dayFraction: 0.8,
      }),
      deviceTotalDayFraction: 0.5,
    });

    expect(balance.tdeeProjection?.projectedBurn).toBe(2100 + 400);
    expect(balance.tdeeProjection?.source).toBe('health_connect_total');
  });

  test('never projects below what the device has already counted', () => {
    const balance = computeCalorieBalance(
      inputs({
        deviceTotalCalories: 2600,
        userPreferences: { ...tdeePrefs, goal_mode: 'maintain' },
        dayFraction: 0.5,
      })
    );

    expect(balance.tdeeProjection?.projectedBurn).toBe(2600);
    expect(balance.tdeeProjection?.source).toBe('health_connect_total');
    expect(balance.tdeeProjection?.dayInProgress?.deviceSoFar).toBe(2600);
  });

  test('preserves the configured adaptive safety floor', () => {
    const balance = computeCalorieBalance(
      inputs({
        adjustedGoalCalories: 2000,
        deviceTotalCalories: 950,
        userPreferences: {
          ...tdeePrefs,
          goal_mode: 'high_cut',
          goal_mode_calculation_method: 'adaptive',
          calorie_safety_floor_mode: 'standard',
        },
        dayFraction: 0.5,
      })
    );

    // 1900 - 20% = 1520, but the male RMR/clinical floor is 2000 here.
    expect(balance.tdeeProjection?.targetCalories).toBe(BMR);
    expect(balance.goal).toBe(BMR);
  });

  test.each([
    ['an implausibly low completed total', 500, 1],
    ['an excessive projected total', 15_000, 0.5],
  ])(
    'falls back when Health Connect reports %s',
    (_reason, total, fraction) => {
      const balance = computeCalorieBalance(
        inputs({
          adjustedGoalCalories: 1800,
          deviceTotalCalories: total,
          userPreferences: {
            ...tdeePrefs,
            goal_mode: 'maintain',
          },
          dayFraction: fraction,
        })
      );

      expect(balance.tdeeProjection?.source).toBe('active_plus_bmr');
    }
  );

  test.each([
    ['the day is too young', 100, 500, 0.04],
    ['total burn is below active burn', 400, 500, 0.5],
  ])(
    'falls back to BMR plus active calories when %s',
    (_reason, deviceTotalCalories, activeCalories, dayFraction) => {
      const balance = computeCalorieBalance(
        inputs({
          adjustedGoalCalories: 1800,
          deviceTotalCalories,
          exercise: {
            activeCalories,
            otherCalories: 0,
            activitySteps: 0,
          },
          userPreferences: {
            ...tdeePrefs,
            goal_mode: 'maintain',
          },
          dayFraction,
        })
      );

      expect(balance.tdeeProjection?.source).toBe('active_plus_bmr');
    }
  );
});

describe('resolveDayFraction', () => {
  test('a past day is complete', () => {
    const now = new Date('2026-08-20T12:00:00Z');
    expect(resolveDayFraction('2026-08-19', 'UTC', now)).toBe(1);
  });

  test('today reflects the live clock', () => {
    const now = new Date('2026-08-20T12:00:00Z');
    expect(resolveDayFraction('2026-08-20', 'UTC', now)).toBeCloseTo(0.5, 5);
  });

  /**
   * At 23:00 UTC on the 20th it is already the 21st in Tokyo, so the 20th is finished
   * for that user even though UTC still calls it today.
   */
  test('completeness is judged in the user timezone', () => {
    const now = new Date('2026-08-20T23:00:00Z');
    expect(resolveDayFraction('2026-08-20', 'Asia/Tokyo', now)).toBe(1);
    expect(resolveDayFraction('2026-08-20', 'UTC', now)).toBeLessThan(1);
  });
});

describe('resolveDeviceProjectionSnapshot', () => {
  test('uses the device capture time for today without duplicating caller preparation', () => {
    const snapshot = resolveDeviceProjectionSnapshot({
      date: '2026-08-20',
      timezone: 'UTC',
      now: new Date('2026-08-20T18:00:00Z'),
      deviceTotal: {
        totalCalories: 1200,
        restingCalories: '1000',
        capturedAt: new Date('2026-08-20T12:00:00Z'),
      },
    });

    expect(snapshot).toEqual({
      deviceTotalCalories: 1200,
      deviceRestingCalories: 1000,
      deviceTotalDayFraction: 0.5,
      dayFraction: 0.75,
    });
  });

  test('has no resting part unless the device reports one with its total', () => {
    const snapshot = resolveDeviceProjectionSnapshot({
      date: '2026-08-20',
      timezone: 'UTC',
      now: new Date('2026-08-20T12:00:00Z'),
      deviceTotal: {
        totalCalories: 1300,
        capturedAt: new Date('2026-08-20T12:00:00Z'),
      },
    });

    expect(snapshot.deviceRestingCalories).toBeNull();
  });

  test('treats a completed day and its recorded total as final', () => {
    const snapshot = resolveDeviceProjectionSnapshot({
      date: '2026-08-19',
      timezone: 'UTC',
      now: new Date('2026-08-20T18:00:00Z'),
      deviceTotal: {
        totalCalories: 2400,
        capturedAt: new Date('2026-08-19T20:00:00Z'),
      },
    });

    expect(snapshot).toEqual({
      deviceTotalCalories: 2400,
      deviceRestingCalories: null,
      deviceTotalDayFraction: 1,
      dayFraction: 1,
    });
  });
});

describe('extractExerciseStats', () => {
  test('separates the device summary from logged workouts', () => {
    const sessions = [
      {
        type: 'individual',
        name: 'Active Calories',
        calories_burned: 774,
        steps: 0,
      },
      { type: 'individual', name: 'Run', calories_burned: 641, steps: 4000 },
    ] as unknown as ExerciseSessionResponse[];

    expect(extractExerciseStats(sessions)).toEqual({
      activeCalories: 774,
      otherCalories: 641,
      activitySteps: 4000,
    });
  });

  test('counts calories_applied instead of the estimate, including zero', () => {
    const sessions = [
      {
        type: 'individual',
        name: 'Other workout',
        calories_burned: 425,
        calories_applied: null,
        steps: 0,
      },
      {
        type: 'preset',
        name: 'Strength',
        exercises: [
          { calories_burned: 475, calories_applied: 0, steps: 0 },
          { calories_burned: 100, calories_applied: 60, steps: 0 },
        ],
      },
    ] as unknown as ExerciseSessionResponse[];

    expect(extractExerciseStats(sessions)).toEqual({
      activeCalories: 0,
      otherCalories: 485,
      activitySteps: 0,
    });
  });

  /**
   * A preset is a user-built workout, so its children are logged exercise regardless of
   * what any child is named. The ranged SQL mirrors this with its
   * `exercise_preset_entry_id IS NOT NULL` clause.
   */
  test('folds every preset child into the logged arm', () => {
    const sessions = [
      {
        type: 'preset',
        exercises: [
          { calories_burned: 100, steps: 500 },
          { name: 'Active Calories', calories_burned: 50, steps: 0 },
        ],
      },
    ] as unknown as ExerciseSessionResponse[];

    expect(extractExerciseStats(sessions)).toEqual({
      activeCalories: 0,
      otherCalories: 150,
      activitySteps: 500,
    });
  });
});

describe('daily fat-loss estimate (#1992)', () => {
  test('uses resting burn plus resolved activity against logged intake', () => {
    const balance = computeCalorieBalance(
      inputs({
        eatenCalories: 2000,
        exercise: { activeCalories: 0, otherCalories: 500, activitySteps: 0 },
      })
    );

    // BMR 2000 + 500 activity - 2000 eaten = 500 deficit; 500 / 6000 kcal/kg.
    expect(balance.fatLossEstimate).toEqual({
      deficitKcal: 500,
      fatChangeGrams: 83,
      kcalPerKg: 6000,
      isPartialDay: false,
    });
  });

  test('reports a surplus as a negative deficit and negative fat change', () => {
    const balance = computeCalorieBalance(
      inputs({
        eatenCalories: 3000,
        exercise: { activeCalories: 0, otherCalories: 500, activitySteps: 0 },
      })
    );

    expect(balance.fatLossEstimate).toEqual({
      deficitKcal: -500,
      fatChangeGrams: -83,
      kcalPerKg: 6000,
      isPartialDay: false,
    });
  });

  test('uses the settled Adaptive TDEE and marks an in-progress day', () => {
    const balance = computeCalorieBalance(
      inputs({
        eatenCalories: 2000,
        exercise: { activeCalories: 0, otherCalories: 500, activitySteps: 0 },
        adaptiveTdeeKcal: 2600,
        dayFraction: 0.5,
      })
    );

    expect(balance.fatLossEstimate).toEqual({
      deficitKcal: 600,
      fatChangeGrams: 100,
      kcalPerKg: 6000,
      isPartialDay: true,
    });
  });

  test('uses Device Projection burn when the day is projected', () => {
    const balance = computeCalorieBalance(
      inputs({
        eatenCalories: 2000,
        deviceTotalCalories: 2400,
        dayFraction: 1,
        userPreferences: {
          timezone: 'UTC',
          activity_level: 'not_much',
          calorie_goal_adjustment_mode: 'tdee',
          include_bmr_in_net_calories: false,
        },
      })
    );

    expect(balance.fatLossEstimate).toEqual({
      deficitKcal: 400,
      fatChangeGrams: 67,
      kcalPerKg: 6000,
      isPartialDay: false,
    });
  });

  test('prefers Device Projection burn over Adaptive TDEE in tdee modes', () => {
    const balance = computeCalorieBalance(
      inputs({
        eatenCalories: 2000,
        deviceTotalCalories: 2400,
        adaptiveTdeeKcal: 2600,
        dayFraction: 1,
        userPreferences: {
          timezone: 'UTC',
          activity_level: 'not_much',
          calorie_goal_adjustment_mode: 'tdee',
          goal_mode_calculation_method: 'adaptive',
          include_bmr_in_net_calories: false,
        },
      })
    );

    expect(balance.fatLossEstimate).toEqual({
      deficitKcal: 400,
      fatChangeGrams: 67,
      kcalPerKg: 6000,
      isPartialDay: false,
    });
  });

  test('includes milk energy that Device Projection cannot measure', () => {
    const balance = computeCalorieBalance(
      inputs({
        eatenCalories: 2400,
        deviceTotalCalories: 2400,
        extraGoalKcal: 500,
        dayFraction: 1,
        userPreferences: {
          timezone: 'UTC',
          activity_level: 'not_much',
          calorie_goal_adjustment_mode: 'tdee',
          include_bmr_in_net_calories: false,
        },
      })
    );

    expect(balance.fatLossEstimate).toEqual({
      deficitKcal: 500,
      fatChangeGrams: 83,
      kcalPerKg: 6000,
      isPartialDay: false,
    });
  });

  test('includes milk energy in the BMR fallback but not in Adaptive TDEE', () => {
    const fallback = computeCalorieBalance(
      inputs({
        eatenCalories: 2000,
        extraGoalKcal: 500,
      })
    );
    expect(fallback.fatLossEstimate).toEqual({
      deficitKcal: 500,
      fatChangeGrams: 83,
      kcalPerKg: 6000,
      isPartialDay: false,
    });

    const adaptive = computeCalorieBalance(
      inputs({
        eatenCalories: 2000,
        extraGoalKcal: 500,
        adaptiveTdeeKcal: 2600,
      })
    );
    expect(adaptive.fatLossEstimate).toEqual({
      deficitKcal: 600,
      fatChangeGrams: 100,
      kcalPerKg: 6000,
      isPartialDay: false,
    });
  });

  test('withholds Adaptive TDEE and milk energy from restricted viewers', () => {
    const balance = computeCalorieBalance(
      inputs({
        eatenCalories: 2000,
        exercise: { activeCalories: 0, otherCalories: 500, activitySteps: 0 },
        extraGoalKcal: 500,
        adaptiveTdeeKcal: 2600,
        includeExtraGoalKcalInEstimate: false,
        includeAdaptiveTdeeInEstimate: false,
      })
    );

    // BMR 2000 + 500 activity - 2000 eaten = 500 deficit. Neither the 2600
    // Adaptive TDEE nor the 500 milk energy may change what a family viewer sees.
    expect(balance.fatLossEstimate).toEqual({
      deficitKcal: 500,
      fatChangeGrams: 83,
      kcalPerKg: 6000,
      isPartialDay: false,
    });
  });

  test('withholds milk energy from the Device Projection estimate for non-owners', () => {
    const balance = computeCalorieBalance(
      inputs({
        eatenCalories: 2000,
        deviceTotalCalories: 2400,
        extraGoalKcal: 500,
        includeExtraGoalKcalInEstimate: false,
        dayFraction: 1,
        userPreferences: {
          timezone: 'UTC',
          activity_level: 'not_much',
          calorie_goal_adjustment_mode: 'tdee',
          include_bmr_in_net_calories: false,
        },
      })
    );

    expect(balance.fatLossEstimate).toEqual({
      deficitKcal: 400,
      fatChangeGrams: 67,
      kcalPerKg: 6000,
      isPartialDay: false,
    });
  });

  test('is absent when no food is logged or BMR is unknown', () => {
    expect(
      computeCalorieBalance(inputs({ eatenCalories: 0 })).fatLossEstimate
    ).toBeUndefined();

    vi.mocked(bmrService.calculateBmr).mockReturnValue(0);
    expect(
      computeCalorieBalance(inputs({ eatenCalories: 1200 })).fatLossEstimate
    ).toBeUndefined();
  });
});

describe('maintenance (#3933)', () => {
  const tdee = {
    timezone: 'UTC',
    activity_level: 'not_much',
    calorie_goal_adjustment_mode: 'tdee',
    include_bmr_in_net_calories: false,
  };

  test('expects the whole day in every mode, not just the burn so far', () => {
    const balance = computeCalorieBalance(
      inputs({
        eatenCalories: 600,
        exercise: { activeCalories: 0, otherCalories: 450, activitySteps: 0 },
        dayFraction: 0.4,
      })
    );

    // Dynamic mode: resting all day + the workout + the usual 400 still to come.
    expect(balance.maintenance).toEqual({
      calories: BMR + 450 + 400,
      remaining: BMR + 450 + 400 - 600,
      source: 'day_estimate',
      isPartialDay: true,
    });
  });

  test("is Device Projection's burn, the same figure the target starts from", () => {
    const balance = computeCalorieBalance(
      inputs({
        eatenCalories: 1200,
        deviceTotalCalories: 1600,
        deviceRestingCalories: 1100,
        exercise: { activeCalories: 500, otherCalories: 0, activitySteps: 0 },
        userPreferences: tdee,
        dayFraction: 0.5,
      })
    );

    expect(balance.maintenance?.calories).toBe(
      balance.tdeeProjection?.projectedBurn
    );
    expect(balance.maintenance?.remaining).toBe(2700 - 1200);
  });

  test('uses the settled Adaptive TDEE when the goal does', () => {
    const balance = computeCalorieBalance(
      inputs({ eatenCalories: 2900, adaptiveTdeeKcal: 2600 })
    );

    expect(balance.maintenance).toMatchObject({
      calories: 2600,
      remaining: -300,
      source: 'adaptive',
    });
  });

  test('uses a finished day’s device total', () => {
    const balance = computeCalorieBalance(
      inputs({ deviceTotalCalories: 2750, dayFraction: 1 })
    );

    expect(balance.maintenance).toMatchObject({
      calories: 2750,
      isPartialDay: false,
    });
  });

  test('agrees with the fat-loss estimate', () => {
    const balance = computeCalorieBalance(
      inputs({ eatenCalories: 1500, dayFraction: 0.5 })
    );

    expect(balance.fatLossEstimate?.deficitKcal).toBe(
      balance.maintenance?.remaining
    );
  });

  test('shows before anything is eaten, and not without a BMR', () => {
    expect(
      computeCalorieBalance(inputs({ eatenCalories: 0 })).maintenance?.remaining
    ).toBe(BMR);

    vi.mocked(bmrService.calculateBmr).mockReturnValue(0);
    expect(computeCalorieBalance(inputs()).maintenance).toBeUndefined();
  });
});

describe('sumFoodEntryCalories', () => {
  test('scales per-serving values by quantity', () => {
    expect(
      sumFoodEntryCalories([
        { calories: 100, quantity: 2, serving_size: 100 },
        { calories: 250, quantity: 0.5, serving_size: 100 },
      ])
    ).toBe(3.25);
  });

  test('defaults a missing serving size to 100', () => {
    expect(sumFoodEntryCalories([{ calories: 200, quantity: 1 }])).toBe(2);
  });
});

describe('measured BMR override', () => {
  const prefs = {
    timezone: 'UTC',
    activity_level: 'not_much',
    calorie_goal_adjustment_mode: 'dynamic' as const,
    include_bmr_in_net_calories: true,
    // The override is opt-in; this block exercises it turned on.
    use_external_bmr: true,
  };

  test('prefers a check-in measured BMR over the formula calculation', () => {
    const balance = computeCalorieBalance(
      inputs({
        measurements: { weight: 80, height: 180, bmr: 1850 },
        userPreferences: prefs,
      })
    );

    expect(balance.bmr).toBe(1850);
    expect(balance.bmrSource).toBe('measured');
    expect(balance.burned).toBe(1850);
  });

  // A bad sample must not be able to zero out the day's target, nor become the RMR
  // safety floor. 350 is the reading from issue #2395 that the old 300-10000 range
  // let through and 600-6000 rejects.
  test.each([599, 6001, 350, 0, -50])(
    'keeps the formula BMR when the check-in value %s is out of bounds',
    (value) => {
      const balance = computeCalorieBalance(
        inputs({
          measurements: { weight: 80, height: 180, bmr: value },
          userPreferences: prefs,
        })
      );

      expect(balance.bmr).toBe(BMR);
      expect(balance.bmrSource).toBe('formula');
    }
  );

  // Relative band: a reading can sit inside the absolute bounds and still be
  // implausible for a particular body. BMR here is the formula estimate.
  test.each([
    [Math.round(BMR * 0.5), 'far below the formula estimate'],
    [Math.round(BMR * 1.9), 'far above the formula estimate'],
  ])('keeps the formula BMR when the measured value %s is %s', (value) => {
    const balance = computeCalorieBalance(
      inputs({
        measurements: { weight: 80, height: 180, bmr: value },
        userPreferences: prefs,
      })
    );

    expect(balance.bmr).toBe(BMR);
    expect(balance.bmrSource).toBe('formula');
  });

  test.each([
    [Math.round(BMR * 0.7), 'below but within the band'],
    [Math.round(BMR * 1.5), 'above but within the band'],
  ])('accepts a measured value %s that is %s', (value) => {
    const balance = computeCalorieBalance(
      inputs({
        measurements: { weight: 80, height: 180, bmr: value },
        userPreferences: prefs,
      })
    );

    expect(balance.bmr).toBe(value);
    expect(balance.bmrSource).toBe('measured');
  });

  test.each([BMR * 0.6, BMR * 1.6])(
    'accepts the ratio boundary value %s',
    (value) => {
      const balance = computeCalorieBalance(
        inputs({
          measurements: { weight: 80, height: 180, bmr: value },
          userPreferences: prefs,
        })
      );

      expect(balance.bmr).toBe(value);
      expect(balance.bmrSource).toBe('measured');
    }
  );

  // With no profile there is no formula estimate to compare against, so only the
  // absolute bounds apply. They must stay meaningful on their own: this is the
  // path where the old 300-10000 range let issue #2395's 350 kcal reading through.
  test.each([
    [600, 'measured'],
    [6000, 'measured'],
    [350, 'formula'],
    [9000, 'formula'],
  ])(
    'falls back to the absolute bounds without a formula estimate: %s',
    (value, expectedSource) => {
      const balance = computeCalorieBalance(
        inputs({
          measurements: { weight: 80, height: 180, bmr: value },
          userPreferences: prefs,
          userProfile: null,
        })
      );

      expect(balance.bmrSource).toBe(expectedSource);
    }
  );

  test('falls back to formula BMR when check-in BMR is absent', () => {
    const balance = computeCalorieBalance(
      inputs({
        measurements: { weight: 80, height: 180, bmr: null },
        userPreferences: prefs,
      })
    );

    expect(balance.bmr).toBe(BMR);
    expect(balance.bmrSource).toBe('formula');
  });
});
