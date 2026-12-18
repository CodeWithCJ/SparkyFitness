import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { DailyScoresResponse } from '@workspace/shared';
import { DailyScoresView } from '@/pages/Diary/DailyScoresCard';

jest.mock('@/pages/Diary/DailyScoresTrend', () => ({
  __esModule: true,
  default: ({ tone, end }: { tone: string; end: string }) => (
    <div data-testid="daily-scores-trend" data-tone={tone} data-end={end} />
  ),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (
      key: string,
      options?: string | ({ defaultValue?: string } & Record<string, unknown>)
    ) => {
      if (typeof options === 'string') return options;
      return (options?.defaultValue ?? key).replace(
        /\{\{(\w+)\}\}/g,
        (_, name: string) => String(options?.[name])
      );
    },
  }),
}));

const data = (
  overrides: Partial<DailyScoresResponse> = {}
): DailyScoresResponse => ({
  date: '2026-11-02',
  recovery: {
    score: 72,
    status: 'ok',
    readiness: {
      score: 72,
      level: 'high',
      factors: { hrv: 90, restingHeartRate: 80, sleep: 75 },
      weakest: null,
    },
  },
  strain: {
    score: 55,
    status: 'ok',
    level: 'moderate',
    raw: 140,
    anchor: 250,
    components: { cardio: 40, muscular: 80, allDay: 20 },
    effortAssumed: true,
  },
  sleep: {
    score: 84,
    status: 'ok',
    parts: [
      { key: 'duration', weight: 45, score: 90, points: 40.5 },
      { key: 'regularity', weight: 25, score: null, points: 0 },
      { key: 'interruptions', weight: 20, score: 88, points: 17 },
    ],
    needHours: 8,
    scoreSource: 'device',
    sparkyScore: 79,
    deviceScore: 84,
    source: 'garmin',
  },
  ...overrides,
});

const emptyData = (): DailyScoresResponse =>
  data({
    recovery: {
      score: null,
      status: 'noData',
      readiness: { score: null, level: 'noData', factors: {}, weakest: null },
    },
    strain: {
      score: null,
      status: 'noData',
      level: 'noData',
      raw: 0,
      anchor: 0,
      components: { cardio: 0, muscular: 0, allDay: 0 },
      effortAssumed: false,
    },
    sleep: {
      score: null,
      status: 'noData',
      parts: [],
      needHours: null,
      scoreSource: null,
      sparkyScore: null,
      deviceScore: null,
      source: null,
    },
  });

describe('DailyScoresView', () => {
  it('draws one card with three columns: scores, words and contributor chips', () => {
    render(<DailyScoresView data={data()} />);
    const recovery = within(screen.getByTestId('score-card-recovery'));
    expect(recovery.getByText('72')).toBeInTheDocument();
    expect(recovery.getByText('Ready to go')).toBeInTheDocument();
    expect(
      recovery.getByRole('button', { name: 'Heart rate variability: 90/100' })
    ).toHaveTextContent('90');
    const strain = within(screen.getByTestId('score-card-strain'));
    expect(strain.getByText('55')).toBeInTheDocument();
    expect(strain.getByText('Moderate effort')).toBeInTheDocument();
    expect(
      strain.getByRole('button', { name: 'Lifting: 80 load points' })
    ).toHaveTextContent('80');
    const sleep = within(screen.getByTestId('score-card-sleep'));
    expect(sleep.getByText('84')).toBeInTheDocument();
    // The chip names whose number it is, with a friendly name, not the raw tag.
    expect(sleep.getByText('Garmin')).toBeInTheDocument();
    expect(sleep.getByText('Well rested')).toBeInTheDocument();
    expect(
      sleep.getByRole('button', { name: 'Regular schedule: –' })
    ).toHaveTextContent('–');
    // One card: the three scores share a single frame and no tinted panels.
    expect(screen.getAllByText('Daily scores')).toHaveLength(1);
  });

  it('opens the breakdown on the score that was clicked', () => {
    render(<DailyScoresView data={data()} />);
    fireEvent.click(
      screen.getByRole('button', { name: 'View Strain breakdown' })
    );
    expect(screen.getByText('What moved your scores')).toBeInTheDocument();
    expect(screen.getByText(/counted as hard \(RPE 8\)/)).toBeInTheDocument();
    expect(screen.getByText(/about 250 load points/)).toBeInTheDocument();
    expect(
      screen.getByText(/Heart rate in zone 2 and up, or walking/)
    ).toBeInTheDocument();
    expect(screen.getByText(/times minutes times 0.5/)).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Sleep/ }));
    expect(
      screen.getByText('Daily score reported by Garmin')
    ).toBeInTheDocument();
    expect(
      screen.getByText('How Sparky scored the night: 79')
    ).toBeInTheDocument();
    expect(screen.getByText('45% weight')).toBeInTheDocument();
    expect(
      screen.getByText(/Your device works out its own score its own way/)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/How steady the middle of your sleep/)
    ).toBeInTheDocument();
    expect(screen.getByText('not recorded')).toBeInTheDocument();
    expect(screen.getByText(/does not rule out illness/)).toBeInTheDocument();
  });

  it('opens Recovery from the card-level link', () => {
    render(<DailyScoresView data={data()} />);
    fireEvent.click(screen.getByRole('button', { name: /View breakdown/ }));
    expect(
      screen.getByRole('tab', { name: /Recovery/, selected: true })
    ).toBeInTheDocument();
    const trend = screen.getByTestId('daily-scores-trend');
    expect(trend).toHaveAttribute('data-tone', 'recovery');
    expect(trend).toHaveAttribute('data-end', '2026-11-02');
  });

  it('says whose score a night has when the source gave none', () => {
    render(
      <DailyScoresView
        data={data({
          sleep: {
            score: 78,
            status: 'ok',
            parts: [],
            needHours: 8,
            scoreSource: 'sparky',
            sparkyScore: 78,
            deviceScore: null,
            source: 'Health Connect',
          },
        })}
      />
    );
    expect(
      within(screen.getByTestId('score-card-sleep')).getByText('Sparky')
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'View Sleep breakdown' })
    );
    expect(
      screen.getByText("Sparky's own score, since your source gave none")
    ).toBeInTheDocument();
  });

  it('hides the card when none of the three scores has data', () => {
    const { container } = render(<DailyScoresView data={emptyData()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('marks a recovery still learning', () => {
    render(
      <DailyScoresView
        data={data({
          recovery: {
            score: null,
            status: 'learning',
            readiness: {
              score: null,
              level: 'noData',
              factors: {},
              learning: ['hrv'],
              weakest: null,
            },
          },
        })}
      />
    );
    expect(
      within(screen.getByTestId('score-card-recovery')).getByText(
        'Learning your usual'
      )
    ).toBeInTheDocument();
  });

  it('explains how each recovery contributor is scored, with its weight', () => {
    render(<DailyScoresView data={data()} />);
    fireEvent.click(
      screen.getByRole('button', { name: 'View Recovery breakdown' })
    );
    expect(screen.getByText('45% weight')).toBeInTheDocument();
    expect(screen.getByText('30% weight')).toBeInTheDocument();
    expect(screen.getByText('25% weight')).toBeInTheDocument();
    expect(
      screen.getByText(/against your usual range from the 60 nights before/)
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /every formula/ })).toHaveAttribute(
      'href',
      expect.stringContaining('/features/daily-scores')
    );
  });
});
