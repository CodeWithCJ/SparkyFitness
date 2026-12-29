import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import DashboardNutrientsCard from '../../src/components/DashboardNutrientsCard';
import { initializeI18n } from '../../src/localization/i18n';
import type { DailySummary } from '../../src/types/dailySummary';

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));

const summary = {
  date: '2026-12-27',
  protein: { consumed: 82, goal: 120 },
  carbs: { consumed: 200, goal: 250 },
  fat: { consumed: 60, goal: 70 },
  fiber: { consumed: 20, goal: 30 },
  foodEntries: [
    { quantity: 100, serving_size: 100, sodium: 160, iron: 0.4, sugars: 31 },
  ],
  supplementTotals: { iron: 0.2, custom_nutrients: {} },
  goals: { sodium: 2300, sugars: 0 },
  customNutrientTotals: { Choline: 300 },
  customNutrientGoals: {},
} as unknown as DailySummary;

const renderCard = (nutrientKeys: string[], showNetCarbs = false) => {
  const onOpenNutrient = jest.fn();
  render(
    <DashboardNutrientsCard
      summary={summary}
      nutrientKeys={nutrientKeys}
      customNutrients={
        [{ id: '1', name: 'Choline', unit: 'mg' }] as React.ComponentProps<
          typeof DashboardNutrientsCard
        >['customNutrients']
      }
      showNetCarbs={showNetCarbs}
      onOpenDetails={jest.fn()}
      onOpenNutrient={onOpenNutrient}
    />
  );
  return onOpenNutrient;
};

const shownKeys = () =>
  screen
    .getAllByTestId(/^dashboard-nutrient-/)
    .map((node) =>
      String(node.props.testID).replace('dashboard-nutrient-', '')
    );

describe('DashboardNutrientsCard', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  it('shows exactly the picked nutrients, in the picked order', () => {
    renderCard(['sugars', 'Choline', 'protein', 'salt_g']);
    expect(shownKeys()).toEqual(['sugars', 'Choline', 'protein', 'salt_g']);
  });

  it('leaves out a deleted custom nutrient and the glycemic index', () => {
    renderCard(['Gone', 'glycemic_index', 'fat']);
    expect(shownKeys()).toEqual(['fat']);
  });

  it('keeps a decimal on a small amount, supplement doses included', () => {
    renderCard(['iron']);
    expect(screen.getByText('0.6mg')).toBeTruthy();
  });

  it('shows salt from sodium, and opens it with the converted goal', () => {
    const onOpenNutrient = renderCard(['salt_g']);
    expect(screen.getByText('0.4g / 5.8g')).toBeTruthy();
    fireEvent.press(screen.getByTestId('dashboard-nutrient-salt_g'));
    expect(onOpenNutrient).toHaveBeenCalledWith({
      nutrientKey: 'salt_g',
      nutrientLabel: 'Salt',
      unit: 'g',
      goal: 5.75,
      initialDay: '2026-12-27',
    });
  });

  it('opens total carbs from a net carbs card', () => {
    const onOpenNutrient = renderCard(['carbs'], true);
    expect(screen.getByText('180g / 220g')).toBeTruthy();
    fireEvent.press(screen.getByTestId('dashboard-nutrient-carbs'));
    expect(onOpenNutrient).toHaveBeenCalledWith(
      expect.objectContaining({ nutrientLabel: 'Carbs', goal: 250 })
    );
  });
});
