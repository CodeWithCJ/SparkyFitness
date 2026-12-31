import {
  FatBreakdownAlgorithm,
  MineralCalculationAlgorithm,
  SugarCalculationAlgorithm,
  VitaminCalculationAlgorithm,
} from '@workspace/shared';
import type { OnboardingData } from '@/types/onboarding';
import { createInitialPlan } from '@/utils/onboarding';

const planFor = (sex: 'male' | 'female', birthDate: string) => {
  const formData: OnboardingData = {
    sex,
    primaryGoal: 'maintain_weight',
    currentWeight: 65,
    height: 168,
    birthDate,
    targetWeight: 65,
    activityLevel: 'light',
  };
  return createInitialPlan(
    formData,
    'kcal',
    'balanced',
    { carbs: 0, protein: 0, fat: 0 },
    FatBreakdownAlgorithm.AHA_GUIDELINES,
    MineralCalculationAlgorithm.RDA_STANDARD,
    VitaminCalculationAlgorithm.RDA_STANDARD,
    SugarCalculationAlgorithm.WHO_GUIDELINES,
    (value) => value,
    { calorieSafetyFloorMode: 'standard', calorieSafetyFloorValue: 1200 }
  );
};

// The goals of a woman change at 51: iron from 18 to 8 mg, calcium from 1000 to
// 1200 mg.
describe('createInitialPlan mineral goals around a birthday', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date(2026, 5, 15, 12) });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('uses the age before the birthday of this year', () => {
    expect(planFor('female', '1975-12-01')).toMatchObject({
      iron: 18,
      calcium: 1000,
    });
  });

  it('uses the new age from the birthday on', () => {
    expect(planFor('female', '1975-06-15')).toMatchObject({
      iron: 8,
      calcium: 1200,
    });
  });

  it('takes the default age of the calorie plan without a birth date', () => {
    expect(planFor('female', '')).toMatchObject({ iron: 18, calcium: 1000 });
  });
});
