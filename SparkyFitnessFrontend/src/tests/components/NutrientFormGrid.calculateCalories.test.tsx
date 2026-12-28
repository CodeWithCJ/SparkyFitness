import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { NutrientGrid } from '@/components/FoodSearch/NutrientFormGrid';
import type { FormFoodVariant } from '@/utils/foodForm';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) =>
      typeof fallback === 'string' ? fallback : key,
  }),
}));

jest.mock('@/hooks/Settings/useFoodLoggingPreferences', () => ({
  useFoodLoggingPreferences: () => ({ carbDisplayBasis: 'total' }),
}));

const renderGrid = (
  variant: Partial<FormFoodVariant>,
  options: {
    energyUnit?: 'kcal' | 'kJ';
    convertEnergy?: (value: number, from: string, to: string) => number;
  } = {}
) => {
  const onUpdate = jest.fn();
  render(
    <NutrientGrid
      variantIndex={0}
      variant={
        {
          id: 'v1',
          serving_size: 100,
          serving_unit: 'g',
          ...variant,
        } as FormFoodVariant
      }
      visibleNutrients={['calories', 'protein', 'carbs', 'fat']}
      energyUnit={options.energyUnit ?? 'kcal'}
      convertEnergy={options.convertEnergy ?? ((value) => value)}
      onUpdate={onUpdate}
    />
  );
  return onUpdate;
};

describe('Calculate from macros (#2365)', () => {
  it('offers the action once a macro has a value', () => {
    renderGrid({ protein: 10, carbs: 20, fat: 5 });

    expect(
      screen.getByRole('button', { name: 'Calculate from macros' })
    ).toBeInTheDocument();
  });

  it('does not offer it while every macro is empty', () => {
    renderGrid({});

    expect(
      screen.queryByRole('button', { name: 'Calculate from macros' })
    ).not.toBeInTheDocument();
  });

  it('puts 4 kcal per gram of protein and carbs and 9 per gram of fat in the calories field', () => {
    const onUpdate = renderGrid({ protein: 10, carbs: 20, fat: 5 });

    fireEvent.click(
      screen.getByRole('button', { name: 'Calculate from macros' })
    );

    expect(onUpdate).toHaveBeenCalledWith(0, 'calories', 165);
  });

  it('hands the value over in the unit the field shows', () => {
    // 1 kcal = 4.184 kJ; the form converts back to kcal when it stores it.
    const onUpdate = renderGrid(
      { protein: 10, carbs: 20, fat: 5 },
      { energyUnit: 'kJ', convertEnergy: (value) => value * 4.184 }
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Calculate from macros' })
    );

    expect(onUpdate).toHaveBeenCalledWith(0, 'calories', 690);
  });
});
