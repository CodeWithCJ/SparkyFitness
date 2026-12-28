import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { PrVisualizationWidget } from '@/components/ExerciseCharts/PrVisualizationWidget';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, defaultValue?: string) => defaultValue ?? _key,
  }),
  initReactI18next: {
    type: '3rdParty',
    init: jest.fn(),
  },
}));

const renderWidget = (oneRM: number) =>
  render(
    <PrVisualizationWidget
      data={{ oneRM, weight: 100, reps: 20, date: '2026-09-10' }}
      exerciseName="Leg Press"
      weightUnit="kg"
      formatDate={(date) => date}
    />
  );

describe('PrVisualizationWidget', () => {
  it('shows the estimated 1RM when there is one', () => {
    renderWidget(150);

    expect(screen.getByText('Estimated 1RM')).toBeInTheDocument();
  });

  it('hides the estimated 1RM when every set was over the rep cap', () => {
    renderWidget(0);

    expect(screen.queryByText('Estimated 1RM')).not.toBeInTheDocument();
    expect(screen.getByText('Max Weight')).toBeInTheDocument();
  });
});
