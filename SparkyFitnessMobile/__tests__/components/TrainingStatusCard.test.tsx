import React from 'react';
import { render } from '@testing-library/react-native';
import type { TrainingStatusResult } from '@workspace/shared';
import TrainingStatusCard from '../../src/components/exerciseStats/TrainingStatusCard';

const result = (
  fields: Partial<TrainingStatusResult> = {}
): TrainingStatusResult => ({
  status: 'maintaining',
  fitnessChangePercent: 2,
  vo2MaxChange: null,
  vo2MaxTrend: null,
  ...fields,
});

describe('TrainingStatusCard', () => {
  it('draws nothing without a result or without data', () => {
    expect(
      render(<TrainingStatusCard result={null} />).queryByTestId(
        'training-status-card'
      )
    ).toBeNull();
    expect(
      render(
        <TrainingStatusCard result={result({ status: 'noData' })} />
      ).queryByTestId('training-status-card')
    ).toBeNull();
  });

  it('names the status and says what it means', () => {
    const screen = render(<TrainingStatusCard result={result()} />);
    expect(screen.getByText('Maintaining')).toBeTruthy();
    expect(
      screen.getByText(
        'Your training is keeping your fitness about where it was a month ago.'
      )
    ).toBeTruthy();
    expect(screen.getByText('Fitness +2% in 4 weeks')).toBeTruthy();
  });

  it('gives the VO2 max change, marked when it is the estimate', () => {
    const measured = render(
      <TrainingStatusCard
        result={result({
          status: 'unproductive',
          fitnessChangePercent: 0,
          vo2MaxChange: -1,
          vo2MaxTrend: 'down',
        })}
      />
    );
    expect(measured.getByText('Unproductive')).toBeTruthy();
    expect(measured.getByText('VO2 max −1.0 in 4 weeks')).toBeTruthy();
    expect(measured.getByText('Fitness 0% in 4 weeks')).toBeTruthy();

    const estimated = render(
      <TrainingStatusCard
        result={result({ vo2MaxChange: 0.6, vo2MaxTrend: 'up' })}
        vo2MaxIsEstimate
      />
    );
    expect(
      estimated.getByText('Estimated VO2 max +0.6 in 4 weeks')
    ).toBeTruthy();
  });

  it('gives no figures while still learning', () => {
    const screen = render(
      <TrainingStatusCard
        result={result({ status: 'learning', fitnessChangePercent: null })}
      />
    );
    expect(screen.getByText('Learning')).toBeTruthy();
    expect(screen.queryByText(/in 4 weeks/)).toBeNull();
  });

  it('words every status calmly, with no warning language', () => {
    const statuses: TrainingStatusResult['status'][] = [
      'productive',
      'building',
      'maintaining',
      'recovery',
      'highLoad',
      'unproductive',
      'detraining',
    ];
    for (const status of statuses) {
      const screen = render(<TrainingStatusCard result={result({ status })} />);
      const text = screen
        .getAllByText(/./)
        .map((node) => String(node.props.children))
        .join(' ');
      expect(text).not.toMatch(/danger|warning|injur|risk|overtrain/i);
      screen.unmount();
    }
  });
});
