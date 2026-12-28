import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import NutrientDayBreakdown from '../../src/components/NutrientDayBreakdown';
import { useDailySummary } from '../../src/hooks/useDailySummary';
import { initializeI18n } from '../../src/localization/i18n';

jest.mock('../../src/hooks/useDailySummary', () => ({
  useDailySummary: jest.fn(),
}));

const food = {
  meal_type: 'lunch',
  quantity: 1,
  serving_size: 1,
  unit: 'serving',
  entry_date: '2026-12-27',
};
const summary = {
  date: '2026-12-27',
  foodEntries: [
    { ...food, id: '1', food_id: 'a', food_name: 'Soup', sodium: 600 },
    {
      ...food,
      id: '2',
      food_id: 'b',
      food_name: 'Bread',
      sodium: 200,
      meal_type: 'dinner',
    },
  ],
  supplementTotals: { sodium: 200, custom_nutrients: {} },
  goals: { sodium: 2000 },
  customNutrientTotals: {},
  customNutrientGoals: {},
};

const mockSummary = (value: unknown) =>
  jest.mocked(useDailySummary).mockReturnValue({
    summary: value,
    isLoading: false,
  } as unknown as ReturnType<typeof useDailySummary>);

const renderDay = (nutrientKey: string, unit: string) =>
  render(
    <NutrientDayBreakdown
      day="2026-12-27"
      nutrientKey={nutrientKey}
      nutrientLabel={nutrientKey}
      unit={unit}
      onViewEntry={jest.fn()}
    />
  );

describe('NutrientDayBreakdown', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  it('counts supplement doses as a source, so the shares add up to the total', () => {
    mockSummary(summary);
    renderDay('sodium', 'mg');
    expect(screen.getByTestId('nutrient-day-total')).toHaveTextContent(
      '1,000 mg / 2,000 mg'
    );
    expect(screen.getByText('60%')).toBeTruthy();
    expect(screen.getAllByText('20%')).toHaveLength(2);
    expect(screen.getByText('Supplements')).toBeTruthy();
  });

  it('shows the same day in grams of salt', () => {
    mockSummary(summary);
    renderDay('salt_g', 'g');
    expect(screen.getByTestId('nutrient-day-total')).toHaveTextContent(
      '2.5 g / 5 g'
    );
    expect(screen.getByTestId('top-source-0')).toHaveTextContent(
      /Soup.*1\.5 g.*60%/
    );
  });

  it('leaves supplements out of a single meal', () => {
    mockSummary(summary);
    renderDay('sodium', 'mg');
    fireEvent.press(screen.getByTestId('top-sources-meal-dinner'));
    expect(screen.queryByText('Supplements')).toBeNull();
    expect(screen.getByText('100%')).toBeTruthy();
  });

  it('says so when the day could not be loaded', () => {
    mockSummary(undefined);
    renderDay('sodium', 'mg');
    expect(screen.getByText('Failed to load this day')).toBeTruthy();
  });
});
