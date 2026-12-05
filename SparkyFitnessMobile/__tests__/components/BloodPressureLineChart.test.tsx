import React from 'react';
import { render, screen } from '@testing-library/react-native';
import i18n, { initializeI18n } from '../../src/localization/i18n';
import BloodPressureLineChart, {
  buildBloodPressureTooltipText,
} from '../../src/components/BloodPressureLineChart';
import type { BloodPressureTrendPoint } from '../../src/types/healthTrends';

beforeAll(async () => {
  await initializeI18n('en');
});

const point: BloodPressureTrendPoint = {
  day: '2026-11-24',
  systolic: 138,
  diastolic: 86,
  readings: 1,
};

describe('BloodPressureLineChart', () => {
  it('shows the card title and the plot when there are readings', () => {
    render(
      <BloodPressureLineChart
        data={[point]}
        isLoading={false}
        isError={false}
        range="7d"
      />
    );

    expect(screen.getByText('Blood pressure')).toBeTruthy();
    expect(screen.getByTestId('cartesian-chart')).toBeTruthy();
    // The legend names both lines.
    expect(screen.getByText('Systolic')).toBeTruthy();
    expect(screen.getByText('Diastolic')).toBeTruthy();
  });

  it('shows the empty message with no plot or legend', () => {
    render(
      <BloodPressureLineChart
        data={[]}
        isLoading={false}
        isError={false}
        range="30d"
      />
    );

    expect(
      screen.getByText('No blood pressure readings for this period')
    ).toBeTruthy();
    expect(screen.queryByTestId('cartesian-chart')).toBeNull();
    expect(screen.queryByText('Systolic')).toBeNull();
  });

  it('shows the error message', () => {
    render(
      <BloodPressureLineChart data={[]} isLoading={false} isError range="7d" />
    );

    expect(screen.getByText('Failed to load blood pressure data')).toBeTruthy();
  });

  it('shows the loading message', () => {
    render(
      <BloodPressureLineChart data={[]} isLoading isError={false} range="90d" />
    );

    expect(screen.getByText('Loading...')).toBeTruthy();
  });
});

describe('buildBloodPressureTooltipText', () => {
  it('is empty until a day is selected', () => {
    expect(buildBloodPressureTooltipText(undefined, i18n.t)).toBe('');
  });

  it('names the pressure, the unit and the day', () => {
    const text = buildBloodPressureTooltipText(point, i18n.t);

    expect(text).toContain('138/86 mmHg');
    expect(text).toContain('·');
    // One reading needs no count.
    expect(text).not.toContain('reading');
  });

  it('says how many readings a day averages when there are several', () => {
    expect(
      buildBloodPressureTooltipText({ ...point, readings: 3 }, i18n.t)
    ).toContain('3 readings');
  });
});
