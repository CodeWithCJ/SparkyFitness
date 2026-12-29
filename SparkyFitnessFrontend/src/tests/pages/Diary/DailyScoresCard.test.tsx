import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import '@testing-library/jest-dom';
import {
  addDays,
  calculateNativeRecoveryV4,
  todayInZone,
  type DailyScoresResponse,
} from '@workspace/shared';
import DailyScoresCard, {
  DailyScoresView,
} from '@/pages/Diary/DailyScoresCard';
import { useDailyScores } from '@/hooks/Reports/useReports';
import { useRecoveryV4 } from '@/hooks/Reports/useRecoveryV4';

jest.mock('@/hooks/Reports/useReports', () => ({ useDailyScores: jest.fn() }));
jest.mock('@/hooks/Reports/useRecoveryV4', () => ({
  useRecoveryV4: jest.fn(() => ({
    data: {
      rows: [
        {
          date: '2026-11-02',
          score: 83,
          status: 'ok',
          core: 83,
          sleepLoss: 0,
          vitalLoss: 0,
          feelingDelta: 0,
          missing: [],
          morning: {
            state: 'fixed',
            score: 81,
            fixedAt: '2026-11-02T10:00:00Z',
          },
        },
      ],
    },
  })),
}));
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ activeUserId: 'owner', isActingOnBehalf: false }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    formatDate: String,
    formatTime: String,
    timezone: 'UTC',
    temperatureUnit: 'fahrenheit',
  }),
}));
jest.mock('recharts', () => ({ ResponsiveContainer: () => null }));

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
  it('shows the labelled contributions and their units without opening details', () => {
    render(<DailyScoresView data={data()} />);
    const recovery = within(screen.getByTestId('score-card-recovery'));
    expect(recovery.getByText('72')).toBeInTheDocument();
    expect(recovery.getByText('High')).toBeInTheDocument();
    expect(recovery.getByText('Heart rate variability')).toBeInTheDocument();
    expect(recovery.getByText('90 / 100')).toBeInTheDocument();
    const strain = within(screen.getByTestId('score-card-strain'));
    expect(strain.getByText('55')).toBeInTheDocument();
    expect(strain.getByText('Moderate effort')).toBeInTheDocument();
    expect(strain.getByText('Lifting')).toBeInTheDocument();
    expect(strain.getByText('80 load points')).toBeInTheDocument();
    expect(strain.getByText('80 pts')).toBeVisible();
    expect(
      strain.getByRole('button', { name: 'View Strain breakdown' })
    ).toHaveAccessibleDescription(
      '55 out of 100. Moderate effort · Level 3 of 5'
    );
    const sleep = within(screen.getByTestId('score-card-sleep'));
    expect(sleep.getByText('84')).toBeInTheDocument();
    expect(sleep.getByText('Restorative')).toBeInTheDocument();
    expect(sleep.getByText('5/5')).toBeVisible();
    expect(sleep.getByText('Device score')).toBeInTheDocument();
    expect(sleep.queryByText('Garmin')).not.toBeInTheDocument();
    const sleepBreakdown = within(
      sleep.getByRole('region', { name: 'Sparky sleep breakdown' })
    );
    expect(sleepBreakdown.getByText('Regular schedule')).toBeInTheDocument();
    expect(sleepBreakdown.getByText('No data')).toBeInTheDocument();
    expect(sleepBreakdown.getByText('90 / 100')).toBeInTheDocument();
    expect(screen.getAllByText('Daily scores')).toHaveLength(1);
  });

  it('identifies Sparky as the source of a calculated sleep score', () => {
    const { sleep } = data();
    render(
      <DailyScoresView
        data={data({
          sleep: {
            ...sleep,
            score: 79,
            scoreSource: 'sparky',
            deviceScore: null,
          },
        })}
      />
    );

    const card = within(screen.getByTestId('score-card-sleep'));
    expect(card.getByText('Solid night')).toBeVisible();
    expect(card.getByText('Sparky score')).toBeVisible();
    expect(card.getByRole('button')).toHaveAccessibleDescription(
      '79 out of 100. Solid night · Sparky score · Level 4 of 5'
    );
  });

  it('keeps a zero activity contribution visible', () => {
    const { strain } = data();
    render(
      <DailyScoresView
        data={data({
          strain: {
            ...strain,
            components: { ...strain.components, muscular: 0 },
          },
        })}
      />
    );
    const section = within(screen.getByTestId('score-card-strain'));
    expect(section.getByText('0 load points')).toBeInTheDocument();
  });

  it.each([
    [0, 'Very poor'],
    [19.5, 'Poor'],
    [39.5, 'Fair'],
    [59.5, 'Solid night'],
    [79.5, 'Restorative'],
  ] as const)(
    'uses the displayed integer to assess sleep score %s',
    (score, label) => {
      const dailyScores = data();
      render(
        <DailyScoresView
          data={{ ...dailyScores, sleep: { ...dailyScores.sleep, score } }}
        />
      );
      const sleep = within(screen.getByTestId('score-card-sleep'));
      expect(sleep.getByText(String(Math.round(score)))).toBeInTheDocument();
      expect(sleep.getByText(label)).toBeInTheDocument();
    }
  );

  it('opens the breakdown on the score that was clicked', () => {
    render(<DailyScoresView data={data()} />);
    fireEvent.click(
      screen.getByRole('button', { name: 'View Strain breakdown' })
    );
    expect(screen.getByText('What moved your scores')).toBeInTheDocument();
    expect(screen.getByRole('tabpanel', { name: 'Strain' })).toBeVisible();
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
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    expect(
      screen.getByRole('tab', { name: /Recovery/, selected: true })
    ).toBeInTheDocument();
    const trend = screen.getByTestId('daily-scores-trend');
    expect(trend).toHaveAttribute('data-tone', 'recovery');
    expect(trend).toHaveAttribute('data-end', '2026-11-02');
  });

  it('returns keyboard focus to the score that opened the breakdown', async () => {
    render(<DailyScoresView data={data()} />);
    const trigger = screen.getByRole('button', {
      name: 'View Sleep breakdown',
    });
    trigger.focus();
    fireEvent.click(trigger);
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' })
    );
    await waitFor(() => expect(trigger).toHaveFocus());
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

it('uses one morning headline and reveals the seven-night number only on request', () => {
  render(
    <DailyScoresView
      data={data()}
      morningRecovery={{ score: 81, state: 'fixed', loading: false }}
    />
  );
  const recovery = within(screen.getByTestId('score-card-recovery'));
  expect(recovery.getByText('81')).toBeInTheDocument();
  expect(recovery.getByText('Ready to go')).toBeInTheDocument();
  expect(recovery.queryByText('Fixed for the day')).not.toBeInTheDocument();
  expect(recovery.queryByText('72')).not.toBeInTheDocument();

  fireEvent.click(
    screen.getByRole('button', { name: 'View Morning recovery breakdown' })
  );
  expect(
    within(screen.getByRole('dialog')).getByText('81', { selector: 'svg text' })
  ).toBeInTheDocument();
  expect(screen.queryByText('72')).not.toBeInTheDocument();
  expect(screen.queryByText(/Recovery V4/i)).not.toBeInTheDocument();

  const weekly = screen
    .getByText('Recovery over the last 7 nights')
    .closest('details')!;
  weekly.open = true;
  fireEvent(weekly, new Event('toggle'));
  expect(within(weekly).getByText('72')).toBeInTheDocument();
  expect(
    within(weekly).getByText('Seven-night score · out of 100')
  ).toBeInTheDocument();
});

it.each([
  [0, 'Rest up'],
  [20, 'Take it easy'],
  [40, 'Steady'],
  [60, 'Well recovered'],
  [80, 'Ready to go'],
] as const)(
  'describes morning recovery %i as %s while it syncs',
  (score, label) => {
    render(
      <DailyScoresView
        data={data()}
        morningRecovery={{ score, state: 'provisional', loading: false }}
      />
    );
    const recovery = within(screen.getByTestId('score-card-recovery'));
    expect(recovery.getByText(label)).toBeInTheDocument();
    expect(
      recovery.getByText(`${Math.min(5, Math.floor(score / 20) + 1)}/5`)
    ).toBeVisible();
    expect(
      recovery.getByText('Provisional', { selector: 'span:not(.sr-only *)' })
    ).toBeVisible();
    expect(
      recovery.getByRole('button', { name: 'View Morning recovery breakdown' })
    ).toHaveAccessibleDescription(new RegExp(`${label} · Provisional`));
  }
);

it('does not use weekly recovery as a placeholder for a pending morning', () => {
  render(
    <DailyScoresView
      data={data()}
      morningRecovery={{ score: null, state: 'provisional', loading: false }}
    />
  );
  const recovery = within(screen.getByTestId('score-card-recovery'));
  expect(recovery.getByText('Morning score pending')).toBeInTheDocument();
  expect(recovery.queryByTestId('score-card-footer')).not.toBeInTheDocument();
  expect(recovery.queryByText('72')).not.toBeInTheDocument();
});

it('labels an unavailable morning when no 7-night score exists', () => {
  render(
    <DailyScoresView
      data={data({ recovery: emptyData().recovery })}
      morningRecovery={{ score: null, loading: false, failed: true }}
    />
  );
  const recovery = within(screen.getByTestId('score-card-recovery'));
  expect(
    recovery.getByText('Could not load morning recovery')
  ).toBeInTheDocument();
  expect(recovery.queryByText('Morning score pending')).not.toBeInTheDocument();
  expect(recovery.queryByTestId('score-card-footer')).not.toBeInTheDocument();
  expect(recovery.queryByText('72')).not.toBeInTheDocument();
});

it.each([
  ['an older server', undefined],
  ['a failed morning request', { score: null, loading: false, failed: true }],
] as const)(
  'shows a capped 7-night score as Moderate on %s',
  (_, morningRecovery) => {
    const available = data().recovery;
    const recoveryScore: DailyScoresResponse['recovery'] = {
      ...available,
      score: 69,
      readiness: { ...available.readiness, score: 69, level: 'moderate' },
    };
    render(
      <DailyScoresView
        data={data({ recovery: recoveryScore })}
        morningRecovery={morningRecovery}
      />
    );
    const recovery = within(screen.getByTestId('score-card-recovery'));
    const button = recovery.getByRole('button', {
      name: 'View Recovery breakdown',
    });
    expect(button).toHaveAccessibleDescription(
      '69 out of 100. Moderate · 7-night score'
    );
    expect(recovery.queryByText('4/5')).not.toBeInTheDocument();
    expect(recovery.queryByText('Well recovered')).not.toBeInTheDocument();
  }
);

it('keeps a saved morning score if refreshing it fails', () => {
  render(
    <DailyScoresView
      data={data()}
      morningRecovery={{
        score: 81,
        state: 'fixed',
        loading: false,
        failed: true,
      }}
    />
  );
  const recovery = within(screen.getByTestId('score-card-recovery'));
  expect(recovery.getByText('81')).toBeVisible();
  expect(
    recovery.getByRole('button', { name: 'View Morning recovery breakdown' })
  ).toBeVisible();
  expect(recovery.queryByText('7-night score')).not.toBeInTheDocument();
});

it('keeps the recovery tile in the same position while a previous day has no score', () => {
  const missingMorning = emptyData();
  render(
    <DailyScoresView
      data={data({ recovery: missingMorning.recovery })}
      morningRecovery={{ score: null, state: 'historical', loading: false }}
    />
  );
  const recovery = within(screen.getByTestId('score-card-recovery'));
  expect(recovery.getByText('No data')).toBeInTheDocument();
  expect(recovery.queryByText('Morning score pending')).not.toBeInTheDocument();
});

it('explains why a past morning with measurements has no score yet', () => {
  render(
    <DailyScoresView
      data={emptyData()}
      morningRecovery={{
        score: null,
        state: 'historical',
        status: 'learning',
        loading: false,
      }}
    />
  );
  const recovery = within(screen.getByTestId('score-card-recovery'));
  expect(recovery.getByText('Building baseline')).toBeVisible();
  expect(recovery.queryByText('No data')).not.toBeInTheDocument();
});

it('shows a compact row of scores, reported vitals, and desktop contributions', () => {
  render(
    <DailyScoresView
      data={data()}
      morningRecovery={{
        score: 81,
        state: 'fixed',
        loading: false,
        inputs: {
          wakeAt: '2026-11-02T08:30:00Z',
          hrv: 46,
          rhr: 62,
          sleepMinutes: 404,
          wrist: 36.5,
          resp: 14.5,
          spo2: 96,
          ranges: {
            hrv: { low: 44, high: 59 },
            rhr: { low: 54, high: 60 },
            wrist: { low: 36, high: 37 },
            spo2: { low: 97, high: 100 },
          },
          dailyFallback: { resp: { date: '2026-11-01' } },
        },
      }}
    />
  );
  const vitals = within(screen.getByRole('region', { name: 'Vitals' }));
  for (const tone of ['recovery', 'strain', 'sleep']) {
    const column = screen.getByTestId(`score-card-${tone}`);
    const footer = within(column).getByTestId('score-card-footer');
    expect(column.parentElement).toHaveClass('grid-cols-3');
    expect(footer).toHaveClass('hidden', '@min-[48rem]/scores:block');
  }
  expect(vitals.getAllByRole('term')).toHaveLength(5);
  for (const label of [
    '46 ms',
    '62 bpm',
    '97.7 °F',
    '96.8–98.6 °F',
    '14.5 / min',
    '96%',
    'Day avg.',
  ]) {
    expect(vitals.getByText(label)).toBeInTheDocument();
  }
  expect(vitals.getAllByText('In range')).toHaveLength(2);
  for (const range of vitals.getAllByText('In range'))
    expect(range).toHaveClass('sr-only');
  fireEvent.click(vitals.getByRole('button', { name: 'Vitals' }));
  expect(
    screen.getByRole('tab', { name: 'Recovery', selected: true })
  ).toBeInTheDocument();
});

it('shows a skin temperature difference when no temperature was measured', () => {
  render(
    <DailyScoresView
      data={data()}
      morningRecovery={{
        score: 81,
        state: 'fixed',
        loading: false,
        temperatureDeviation: 0.5,
        inputs: {
          wakeAt: '2026-11-02T08:30:00Z',
          hrv: 46,
          rhr: 62,
          sleepMinutes: 404,
          wrist: null,
          resp: null,
          spo2: null,
        },
      }}
    />
  );
  const vitals = within(screen.getByRole('region', { name: 'Vitals' }));
  expect(vitals.getAllByRole('term')).toHaveLength(3);
  expect(vitals.getByText('+0.9 °F')).toBeInTheDocument();
  expect(vitals.getByText('vs usual')).toBeInTheDocument();
});

it.each([0.02, -0.02])(
  'shows a skin temperature difference that rounds to zero without a sign (%s)',
  (temperatureDeviation) => {
    render(
      <DailyScoresView
        data={data()}
        morningRecovery={{
          score: 81,
          state: 'fixed',
          loading: false,
          temperatureDeviation,
          inputs: {
            wakeAt: '2026-11-02T08:30:00Z',
            hrv: 46,
            rhr: 62,
            sleepMinutes: 404,
            wrist: null,
            resp: null,
            spo2: null,
          },
        }}
      />
    );
    const vitals = within(screen.getByRole('region', { name: 'Vitals' }));
    expect(vitals.getByText('0 °F')).toBeInTheDocument();
    expect(vitals.queryByText('+0 °F')).not.toBeInTheDocument();
    expect(vitals.queryByText('-0 °F')).not.toBeInTheDocument();
  }
);

it('keeps the recovery breakdown available after a daily scores refresh fails', () => {
  jest.mocked(useDailyScores).mockReturnValueOnce({
    data: data(),
    isLoading: false,
    isError: true,
  } as ReturnType<typeof useDailyScores>);

  render(<DailyScoresCard date="2026-11-02" userId="subject" />);
  fireEvent.click(
    screen.getByRole('button', { name: 'View Morning recovery breakdown' })
  );

  expect(screen.getByRole('dialog')).toBeVisible();
});

it('shows available weekly recovery on a future date without requesting morning recovery', () => {
  const date = addDays(todayInZone('UTC'), 1);
  jest.mocked(useDailyScores).mockReturnValueOnce({
    data: data({ date }),
    isLoading: false,
    isError: false,
  } as ReturnType<typeof useDailyScores>);

  render(<DailyScoresCard date={date} userId="subject" />);

  const recovery = within(screen.getByTestId('score-card-recovery'));
  expect(recovery.getByText('72')).toBeVisible();
  expect(
    recovery.getByText('7-night score', { selector: 'span:not(.sr-only *)' })
  ).toBeVisible();
  expect(useRecoveryV4).toHaveBeenLastCalledWith(date, 7, 'subject', false, {
    watchMorning: false,
    hasWeeklyScore: true,
  });
});

it.each([
  { source: 'withings', hrv: null, nights: 40, status: 'noData' },
  { source: 'garmin', hrv: 55, nights: 28, status: 'learning' },
])(
  'shows the 7-night score when $source has $nights nights and morning status $status',
  ({ source, hrv, nights, status }) => {
    const end = todayInZone('UTC');
    const rows = calculateNativeRecoveryV4(
      end,
      7,
      Array.from({ length: nights }, (_, index) => ({
        date: addDays(end, -index),
        source,
        hrv,
        rhr: 49,
        sleepMinutes: 440,
      }))
    ).map(({ measurements, ...row }) => ({
      ...row,
      nightInputs: measurements && {
        ...measurements,
        wakeAt: `${row.date}T08:30:00Z`,
      },
    }));
    expect(rows.at(-1)).toMatchObject({ status, score: null });
    const result = data({ date: end });
    jest.mocked(useDailyScores).mockReturnValueOnce({
      data:
        hrv == null
          ? {
              ...result,
              recovery: {
                ...result.recovery,
                readiness: {
                  ...result.recovery.readiness,
                  factors: { restingHeartRate: 80, sleep: 75 },
                },
              },
            }
          : result,
      isLoading: false,
      isError: false,
    } as ReturnType<typeof useDailyScores>);
    jest.mocked(useRecoveryV4).mockReturnValueOnce({
      data: { end, days: 7, rows },
      isLoading: false,
      isError: false,
    } as ReturnType<typeof useRecoveryV4>);
    render(<DailyScoresCard date={end} userId="subject" />);
    const recovery = within(screen.getByTestId('score-card-recovery'));
    expect(recovery.getByText('72')).toBeVisible();
    expect(
      screen.queryByRole('region', { name: 'Vitals' })
    ).not.toBeInTheDocument();
    expect(
      recovery.getByText('7-night score', { selector: 'span:not(.sr-only *)' })
    ).toBeVisible();
    fireEvent.click(
      recovery.getByRole('button', { name: 'View Recovery breakdown' })
    );
    const detail = within(screen.getByRole('dialog'));
    expect(detail.getByText('72')).toBeVisible();
    expect(detail.getByText('Seven-night score · out of 100')).toBeVisible();
    expect(
      detail.queryByRole('button', { name: 'Compare with Strain' })
    ).not.toBeInTheDocument();
    expect(useRecoveryV4).toHaveBeenLastCalledWith(end, 7, 'subject', true, {
      watchMorning: true,
      hasWeeklyScore: true,
    });
  }
);

it.each([true, false])(
  'uses the available score for a past day without a recorded night (weekly score: %s)',
  (hasWeeklyScore) => {
    const end = addDays(todayInZone('UTC'), -1);
    const rows = calculateNativeRecoveryV4(end, 7, []).map((row) => ({
      ...row,
      morning: {
        state: 'historical' as const,
        score: null,
        fixedAt: null,
        readyAt: null,
      },
    }));
    expect(rows.at(-1)).toMatchObject({ source: null, score: null });
    jest.mocked(useDailyScores).mockReturnValueOnce({
      data: data({
        date: end,
        recovery: hasWeeklyScore ? data().recovery : emptyData().recovery,
      }),
      isLoading: false,
      isError: false,
    } as ReturnType<typeof useDailyScores>);
    jest.mocked(useRecoveryV4).mockReturnValueOnce({
      data: { end, days: 7, rows },
      isLoading: false,
      isError: false,
    } as ReturnType<typeof useRecoveryV4>);

    render(<DailyScoresCard date={end} userId="subject" />);

    const recovery = within(screen.getByTestId('score-card-recovery'));
    if (hasWeeklyScore) {
      expect(recovery.getByText('72')).toBeVisible();
      expect(
        recovery.getByRole('button', { name: 'View Recovery breakdown' })
      ).toHaveAccessibleDescription('72 out of 100. High · 7-night score');
    } else {
      expect(recovery.getByText('No data')).toBeVisible();
      expect(recovery.queryByText('7-night score')).not.toBeInTheDocument();
    }
  }
);

it('keeps the morning score pending until a sleep night arrives', () => {
  const end = todayInZone('UTC');
  const rows = calculateNativeRecoveryV4(end, 7, []).map((row) => ({
    ...row,
    morning: {
      state:
        row.date === end ? ('provisional' as const) : ('historical' as const),
      score: null,
      fixedAt: null,
      readyAt: null,
    },
  }));
  jest.mocked(useDailyScores).mockReturnValueOnce({
    data: data({ date: end }),
    isLoading: false,
    isError: false,
  } as ReturnType<typeof useDailyScores>);
  jest.mocked(useRecoveryV4).mockReturnValueOnce({
    data: { end, days: 7, rows },
    isLoading: false,
    isError: false,
  } as ReturnType<typeof useRecoveryV4>);
  render(<DailyScoresCard date={end} userId="subject" />);
  const recovery = within(screen.getByTestId('score-card-recovery'));
  expect(recovery.getByText('Morning score pending')).toBeVisible();
  expect(recovery.queryByText('72')).not.toBeInTheDocument();
});

it('labels breathing and skin temperature warnings as non-diagnostic in recovery details', () => {
  const result = data();
  render(
    <DailyScoresView
      data={{
        ...result,
        recovery: {
          ...result.recovery,
          readiness: {
            ...result.recovery.readiness,
            warnings: ['respiration', 'skinTemperature'],
          },
        },
      }}
    />
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'View Recovery breakdown' })
  );
  expect(screen.getAllByText(/It is not a diagnosis\./)).toHaveLength(2);
});
