import { render, screen } from '@testing-library/react';
import { MealMacroBars } from '@/components/recipes/MealMacroBars';

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    energyUnit: 'kcal',
    convertEnergy: (value: number) => value,
  }),
}));

describe('MealMacroBars', () => {
  it('shows the energy and each macro with its share of the energy', () => {
    render(<MealMacroBars calories={380} protein={25} carbs={25} fat={20} />);
    expect(screen.getByText('380')).toBeTruthy();
    expect(screen.getByText('kcal')).toBeTruthy();
    expect(screen.getByText('Protein')).toBeTruthy();
    // Fat gives 180 of 380 kcal from the three macros.
    expect(screen.getByText('(47%)')).toBeTruthy();
    expect(screen.getAllByText('(26%)')).toHaveLength(2);
  });
});
