import React from 'react';
import { render } from '@testing-library/react-native';
import WatchTrainingCard from '../../src/components/exerciseStats/WatchTrainingCard';
import type { WatchTrainingSummary } from '../../src/utils/watchTraining';

const summary = (
  fields: Partial<WatchTrainingSummary> = {}
): WatchTrainingSummary => ({
  recoveryHours: null,
  enduranceScore: null,
  hillScore: null,
  intensityMinutes: null,
  intensityDays: 0,
  ...fields,
});

describe('WatchTrainingCard', () => {
  it('draws nothing without a summary', () => {
    const screen = render(<WatchTrainingCard summary={null} />);
    expect(screen.queryByTestId('watch-training-card')).toBeNull();
  });

  it('shows only the figures the watch sent', () => {
    const screen = render(
      <WatchTrainingCard
        summary={summary({
          hillScore: { value: 58, day: '2026-12-09', change: -2 },
        })}
      />
    );
    expect(screen.getByText('Hill score')).toBeTruthy();
    expect(screen.getByText('58')).toBeTruthy();
    expect(screen.getByText('Down 2 in 4 weeks')).toBeTruthy();
    expect(screen.queryByTestId('watch-training-recovery')).toBeNull();
    expect(screen.queryByTestId('watch-training-endurance')).toBeNull();
    expect(screen.queryByTestId('watch-training-intensity')).toBeNull();
  });

  it('shows recovery time, or recovered at zero', () => {
    const waiting = render(
      <WatchTrainingCard summary={summary({ recoveryHours: 17.6 })} />
    );
    expect(waiting.getByText('18 h')).toBeTruthy();
    expect(
      waiting.getByText('Until fully recovered, as of the last sync')
    ).toBeTruthy();

    const ready = render(
      <WatchTrainingCard summary={summary({ recoveryHours: 0 })} />
    );
    expect(ready.getByText('Recovered')).toBeTruthy();
  });

  it('does not claim no change when there is nothing to compare', () => {
    const screen = render(
      <WatchTrainingCard
        summary={summary({
          enduranceScore: { value: 6120, day: '2026-12-09', change: null },
        })}
      />
    );
    expect(screen.queryByText('No change in 4 weeks')).toBeNull();
    expect(screen.getByText('Not enough history to compare')).toBeTruthy();
  });

  it('shows a score with no change as such', () => {
    const screen = render(
      <WatchTrainingCard
        summary={summary({
          enduranceScore: { value: 6120, day: '2026-12-09', change: 0 },
        })}
      />
    );
    expect(screen.getByText('No change in 4 weeks')).toBeTruthy();
  });

  it('fills the intensity bar towards the weekly goal, and stops at full', () => {
    const half = render(
      <WatchTrainingCard summary={summary({ intensityMinutes: 75 })} />
    );
    expect(half.getByText('Last 7 days, goal 150')).toBeTruthy();
    expect(
      half.getByTestId('watch-training-intensity-progress').props.style
    ).toMatchObject({ width: '50%' });

    const over = render(
      <WatchTrainingCard summary={summary({ intensityMinutes: 300 })} />
    );
    expect(
      over.getByTestId('watch-training-intensity-progress').props.style
    ).toMatchObject({ width: '100%' });
  });
});
