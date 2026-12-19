import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import BreastfeedingCard from '../../src/components/BreastfeedingCard';
import { initializeI18n } from '../../src/localization/i18n';

jest.mock('../../src/components/CalendarSheet', () => ({
  __esModule: true,
  default: () => null,
}));

beforeAll(async () => {
  await initializeI18n('en');
});

const mixedToday = {
  status: 'added' as const,
  calculatedKcal: 250,
  addedKcal: 250,
  source: 'calculated' as const,
  stage: 'months0to6' as const,
};

function renderCard() {
  return render(
    <BreastfeedingCard
      mode="partial"
      birthDate="2026-10-14"
      overrideKcal={null}
      today={mixedToday}
      todayDay="2026-12-15"
      energyUnit="kcal"
      onSave={jest.fn()}
    />
  );
}

describe('BreastfeedingCard extra calories line (#1929)', () => {
  it('shows the worked-out amount until a number is typed', () => {
    renderCard();
    expect(screen.getByText('Extra calories: +250 kcal/day')).toBeTruthy();
  });

  it('follows the typed own number before it is saved', () => {
    renderCard();
    fireEvent.changeText(screen.getByLabelText(/Use my own number/), '350');
    expect(screen.getByText('Extra calories: +350 kcal/day')).toBeTruthy();
  });

  it('ignores a typed number above the limit', () => {
    renderCard();
    fireEvent.changeText(screen.getByLabelText(/Use my own number/), '9999');
    expect(screen.getByText('Extra calories: +250 kcal/day')).toBeTruthy();
  });
});
