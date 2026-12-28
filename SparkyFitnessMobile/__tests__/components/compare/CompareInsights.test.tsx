import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { InsightFinding, InsightsResponse } from '@workspace/shared';

import CompareInsights from '../../../src/components/compare/CompareInsights';
import { initializeI18n } from '../../../src/localization/i18n';

const mockUseInsights = jest.fn();
jest.mock('../../../src/hooks/useInsights', () => ({
  useInsights: () => mockUseInsights(),
}));

jest.mock('../../../src/components/compare/CompareQuickLog', () => ({
  __esModule: true,
  default: () => null,
}));

const routineFinding: InsightFinding = {
  thing: { kind: 'routine', id: 'r1', name: 'Evening stretch' },
  outcome: 'timeAsleep',
  timing: 1,
  split: 'yesNo',
  with: { count: 18, mean: 7.6 },
  without: { count: 22, mean: 7.2 },
  difference: 0.4,
};
const bedtimeFinding: InsightFinding = {
  thing: { kind: 'metric', key: 'bedtime' },
  outcome: 'overnightHrv',
  timing: 0,
  split: 'halves',
  with: { count: 30, mean: 45 },
  without: { count: 31, mean: 52 },
  difference: -7,
};

const answer = (extra: Partial<InsightsResponse>): InsightsResponse => ({
  through: '2026-10-20',
  tested: 12,
  findings: [],
  needed: [],
  ...extra,
});

beforeAll(async () => {
  await initializeI18n();
});

beforeEach(() => jest.clearAllMocks());

describe('CompareInsights', () => {
  it('opens a routine in place and a metric in Compare', () => {
    mockUseInsights.mockReturnValue({
      data: answer({ findings: [routineFinding, bedtimeFinding] }),
    });
    const onPick = jest.fn();
    render(<CompareInsights onPick={onPick} />);

    fireEvent.press(
      screen.getByText(
        'On days you did Evening stretch, you slept 24 min longer that night.'
      )
    );
    expect(screen.getByText('7 h 36 min')).toBeTruthy();
    expect(onPick).not.toHaveBeenCalled();

    fireEvent.press(
      screen.getByText(
        'After a later bedtime, your overnight HRV was 7.0 ms lower.'
      )
    );
    expect(onPick).toHaveBeenCalledWith({
      a: 'bedtime',
      b: 'overnightHrv',
      choice: 'sameDay',
    });
    expect(screen.getByText('30 later nights, 31 earlier.')).toBeTruthy();
  });

  it('says what is still needed when there is nothing to show', () => {
    mockUseInsights.mockReturnValue({
      data: answer({
        tested: 0,
        needed: [
          {
            thing: { kind: 'metric', key: 'meditated' },
            reason: 'with',
            more: 1,
          },
        ],
      }),
    });
    render(<CompareInsights onPick={jest.fn()} />);

    expect(
      screen.getByText('Meditating needs 1 more day with it.')
    ).toBeTruthy();
  });

  it('shows nothing without an answer', () => {
    mockUseInsights.mockReturnValue({ data: undefined });
    render(<CompareInsights onPick={jest.fn()} />);
    expect(screen.queryByTestId('compare-insights')).toBeNull();
  });
});
