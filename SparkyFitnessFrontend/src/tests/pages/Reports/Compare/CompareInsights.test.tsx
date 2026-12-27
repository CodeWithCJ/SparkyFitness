import fs from 'fs';
import path from 'path';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { InsightFinding, InsightsResponse } from '@workspace/shared';
import { CompareInsights } from '@/pages/Reports/Compare/CompareInsights';

const mockUseInsights = jest.fn();
let mockActingOnBehalf = false;

// Every key the card asks for, so the last test can check en/translation.json
// says the same English.
const defaultsByKey = new Map<string, string>();

jest.mock('react-i18next', () => {
  const actual = jest.requireActual('@/tests/mocks/reactI18next');
  return {
    ...actual,
    useTranslation: () => ({
      ...actual.useTranslation(),
      t: (
        key: string,
        a?: string | Record<string, unknown>,
        b?: Record<string, unknown>
      ) => {
        const def = typeof a === 'string' ? a : a?.['defaultValue'];
        if (typeof a === 'object' && 'defaultValue_one' in a) {
          // Plurals are stored under their `_one` and `_other` forms.
          defaultsByKey.set(`${key}_one`, String(a['defaultValue_one']));
          defaultsByKey.set(`${key}_other`, String(a['defaultValue_other']));
        } else if (typeof def === 'string') defaultsByKey.set(key, def);
        return actual.translateForTest(key, a, b);
      },
    }),
  };
});
jest.mock('@/hooks/Reports/useInsights', () => ({
  useInsights: (enabled: boolean) => mockUseInsights(enabled),
}));
jest.mock('@/pages/Reports/Compare/CompareQuickLog', () => ({
  CompareQuickLog: () => null,
}));
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ isActingOnBehalf: mockActingOnBehalf }),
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
const caffeineFinding: InsightFinding = {
  thing: { kind: 'metric', key: 'caffeine' },
  outcome: 'mood',
  timing: 0,
  split: 'halves',
  with: { count: 30, mean: 60 },
  without: { count: 31, mean: 68 },
  difference: -8,
};

const answer = (extra: Partial<InsightsResponse>): InsightsResponse => ({
  through: '2026-10-20',
  tested: 12,
  findings: [],
  needed: [],
  ...extra,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockActingOnBehalf = false;
});

describe('CompareInsights', () => {
  it('words each finding with its counts and the caveat', () => {
    mockUseInsights.mockReturnValue({
      data: answer({ findings: [routineFinding, caffeineFinding] }),
    });
    render(<CompareInsights onPick={jest.fn()} />);

    expect(
      screen.getByText(
        'On days you did Evening stretch, you slept 24 min longer that night.'
      )
    ).toBeInTheDocument();
    expect(screen.getByText('18 days with, 22 without.')).toBeInTheDocument();
    expect(
      screen.getByText(
        'On days with more caffeine, your mood was 0.8 points lower.'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'These go together. That does not mean one causes the other.'
      )
    ).toBeInTheDocument();
  });

  it('opens a finding in Compare', () => {
    mockUseInsights.mockReturnValue({
      data: answer({ findings: [caffeineFinding] }),
    });
    const onPick = jest.fn();
    render(<CompareInsights onPick={onPick} />);

    fireEvent.click(screen.getByRole('button'));

    expect(onPick).toHaveBeenCalledWith({
      a: 'caffeine',
      b: 'mood',
      choice: 'sameDay',
    });
  });

  it("opens a routine's yes and no days in place", () => {
    mockUseInsights.mockReturnValue({
      data: answer({ findings: [routineFinding] }),
    });
    const onPick = jest.fn();
    render(<CompareInsights onPick={onPick} />);

    fireEvent.click(screen.getByRole('button'));

    expect(screen.getByText('Days you did it')).toBeInTheDocument();
    expect(screen.getByText('7 h 36 min')).toBeInTheDocument();
    expect(screen.getByText('7 h 12 min')).toBeInTheDocument();
    expect(onPick).not.toHaveBeenCalled();
  });

  it('says what is still needed when there is nothing to show', () => {
    mockUseInsights.mockReturnValue({
      data: answer({
        tested: 0,
        needed: [
          {
            thing: { kind: 'routine', id: 'r1', name: 'Evening stretch' },
            reason: 'without',
            more: 2,
          },
        ],
      }),
    });
    render(<CompareInsights onPick={jest.fn()} />);

    expect(
      screen.getByText('Evening stretch needs 2 more days without it.')
    ).toBeInTheDocument();
  });

  it('shows nothing without an answer, and asks nothing on behalf', () => {
    mockActingOnBehalf = true;
    mockUseInsights.mockReturnValue({ data: undefined });
    const { container } = render(<CompareInsights onPick={jest.fn()} />);

    expect(container).toBeEmptyDOMElement();
    expect(mockUseInsights).toHaveBeenCalledWith(false);
  });

  it('has the same English in en/translation.json', () => {
    const file = path.resolve(
      __dirname,
      '../../../../../public/locales/en/translation.json'
    );
    const english: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const [key, value] of defaultsByKey) {
      const found = key
        .split('.')
        .reduce<unknown>(
          (node, part) => (node as Record<string, unknown>)?.[part],
          english
        );
      expect([key, found]).toEqual([key, value]);
    }
  });
});
