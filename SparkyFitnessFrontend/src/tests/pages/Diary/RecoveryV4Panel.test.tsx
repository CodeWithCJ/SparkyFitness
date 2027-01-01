import '@testing-library/jest-dom';
import type { PropsWithChildren } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import RecoveryV4Panel from '@/pages/Diary/RecoveryV4Panel';
import { useRecoveryV4 } from '@/hooks/Reports/useRecoveryV4';
import { useDailyScoresRange } from '@/hooks/Reports/useReports';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { recoveryVitalTrend } from '@workspace/shared';
import { Tooltip } from 'recharts';

jest.mock('@/hooks/Reports/useRecoveryV4', () => ({
  useRecoveryV4: jest.fn(),
}));
jest.mock('@/hooks/Reports/useReports', () => ({
  useDailyScoresRange: jest.fn(),
}));
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: jest.fn(),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    formatDate: String,
    formatTime: (value: string) => value.slice(11, 16),
  }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (
      key: string,
      value: string | ({ defaultValue?: string } & Record<string, unknown>),
      options?: Record<string, unknown>
    ) => {
      const params = typeof value === 'string' ? options : value;
      return (
        {
          'dailyScores.recoveryV4.fields.checkIn': 'Check-in',
          'dailyScores.recoveryV4.fields.reference': 'Reference nights',
        }[key] ??
        (typeof value === 'string' ? value : (value.defaultValue ?? key))
      ).replace(/\{\{(\w+)\}\}/g, (_, key: string) =>
        String(params?.[key] ?? '')
      );
    },
  }),
}));
jest.mock('recharts', () => ({
  CartesianGrid: () => null,
  Line: () => null,
  ReferenceArea: () => null,
  LineChart: ({ data, children }: PropsWithChildren<{ data: unknown }>) => (
    <div data-chart-data={JSON.stringify(data)} data-testid="recovery-chart">
      {children}
    </div>
  ),
  ResponsiveContainer: ({ children }: PropsWithChildren) => children,
  Tooltip: jest.fn(() => null),
  XAxis: () => null,
  YAxis: () => null,
}));

type RecoveryQuery = ReturnType<typeof useRecoveryV4>;
type RecoveryData = NonNullable<RecoveryQuery['data']>;
type RecoveryRow = RecoveryData['rows'][number];
const historical = {
  state: 'historical',
  score: null,
  fixedAt: null,
  readyAt: null,
} satisfies RecoveryRow['morning'];

const point = {
  date: '2000-01-03',
  score: 0,
  status: 'ok',
  core: 5,
  sleepLoss: 5,
  vitalLoss: 0,
  feelingDelta: 0,
  referenceNights: 38,
  source: 'healthkit',
  missing: ['checkIn'],
  nightInputs: {
    wakeAt: '2000-01-03T08:30:00Z',
    hrv: 46,
    rhr: 62,
    sleepMinutes: 404,
    wrist: null,
    resp: 14.5,
    spo2: 0.96,
  },
} satisfies NonNullable<RecoveryRow['morning']['point']>;

function successfulRecoveryQuery(
  rows: RecoveryData['rows'],
  days = 7,
  dataUpdatedAt = 0
) {
  return {
    data: { end: point.date, days, rows },
    dataUpdatedAt,
    isLoading: false,
    isError: false,
  } as RecoveryQuery;
}

function mockRecoveryData(rows: RecoveryData['rows']) {
  const result = successfulRecoveryQuery(rows);
  jest.mocked(useRecoveryV4).mockReturnValue(result);
  return result;
}

beforeEach(() => {
  jest.mocked(useActiveUser).mockReturnValue({
    activeUserId: 'test-user',
    isActingOnBehalf: false,
  } as ReturnType<typeof useActiveUser>);
});

it('compares by calendar day and preserves zero and missing scores', () => {
  const priorDay = '2000-01-02';
  const fixedDay = '2000-01-01';
  mockRecoveryData([
    {
      ...point,
      date: '1999-12-31',
      score: 76,
      morning: { ...historical, state: 'provisional' },
    },
    {
      ...point,
      date: fixedDay,
      morning: {
        ...historical,
        state: 'fixed',
        score: 81,
      },
    },
    { ...point, date: priorDay, score: null, morning: historical },
    { ...point, morning: historical },
  ]);
  jest.mocked(useDailyScoresRange).mockReturnValue({
    data: {
      days: [
        { date: point.date, strain: { score: 54 } },
        { date: priorDay, strain: { score: 0 }, recovery: { score: 69 } },
      ],
    },
  } as ReturnType<typeof useDailyScoresRange>);
  render(<RecoveryV4Panel end={point.date} userId="test-user" />);
  expect(useDailyScoresRange).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Compare with Strain' }));
  expect(useDailyScoresRange).toHaveBeenLastCalledWith(
    point.date,
    7,
    'test-user'
  );
  const comparison = screen.getByRole('region', {
    name: 'Morning recovery and daily Strain',
  });
  const [tooltip] = jest.mocked(Tooltip).mock.lastCall!;
  expect(tooltip.labelFormatter?.('1999-12-31', [])).toBe(
    '1999-12-31 · Provisional'
  );
  expect(tooltip.labelFormatter?.(point.date, [])).toBe(
    '2000-01-03 · Calculated from latest data'
  );
  expect(tooltip.labelFormatter?.(priorDay, [])).toBe(priorDay);
  fireEvent.click(within(comparison).getByText('Show daily values'));
  expect(
    within(comparison).getByRole('row', {
      name: '2000-01-03 0 Calculated from latest data 54',
    })
  ).toBeInTheDocument();
  expect(
    within(comparison).getByRole('row', { name: '2000-01-02 No data 0' })
  ).toBeInTheDocument();
  expect(
    within(comparison).getByRole('row', {
      name: '2000-01-01 81 Saved morning score No data',
    })
  ).toBeInTheDocument();
  expect(
    within(comparison).getByRole('row', {
      name: '1999-12-31 76 Provisional No data',
    })
  ).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: '30 days' }));
  expect(useDailyScoresRange).toHaveBeenLastCalledWith(
    point.date,
    30,
    'test-user'
  );
  jest.mocked(useDailyScoresRange).mockClear();
  fireEvent.click(screen.getByRole('button', { name: '90 days' }));
  expect(useDailyScoresRange).not.toHaveBeenCalled();
  expect(
    screen.getByText('Choose 7 or 30 days to compare with Strain.')
  ).toBeVisible();
  expect(
    screen.queryByRole('button', { name: 'Compare with Strain' })
  ).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Recovery' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  expect(screen.getByTestId('recovery-chart')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '7 days' }));
  expect(
    screen.getByRole('button', { name: 'Compare with Strain' })
  ).toHaveAttribute('aria-pressed', 'true');
  expect(useDailyScoresRange).toHaveBeenLastCalledWith(
    point.date,
    7,
    'test-user'
  );
});

it.each([
  [0, null, 'Morning recovery', 'No daily Strain scores for this period.'],
  [null, 0, 'Daily Strain', 'No morning recovery scores for this period.'],
] as const)(
  'shows only available series when Morning Recovery is %s and Strain is %s',
  (recovery, strain, series, status) => {
    mockRecoveryData([{ ...point, score: recovery, morning: historical }]);
    jest.mocked(useDailyScoresRange).mockReturnValue({
      data: { days: [{ date: point.date, strain: { score: strain } }] },
      isLoading: false,
      isError: false,
    } as ReturnType<typeof useDailyScoresRange>);
    render(<RecoveryV4Panel end={point.date} userId="test-user" />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Compare with Strain' })
    );

    const comparison = within(
      screen.getByRole('region', { name: 'Morning recovery and daily Strain' })
    );
    expect(comparison.getByText(status)).toBeVisible();
    expect(comparison.getAllByRole('listitem')).toHaveLength(1);
    expect(comparison.getByRole('listitem')).toHaveTextContent(series);
    fireEvent.click(comparison.getByText('Show daily values'));
    expect(comparison.getByRole('cell', { name: /^0/ })).toBeInTheDocument();
  }
);

it.each([
  [undefined, 'Could not load daily Strain.', ''],
  [
    { days: [{ date: point.date, strain: { score: 54 } }] },
    'Could not refresh daily Strain.',
    '54',
  ],
] as const)(
  'keeps the morning chart when Strain reports %j',
  (data, error, strain) => {
    mockRecoveryData([
      {
        ...point,
        morning: {
          ...historical,
          state: 'fixed',
          score: 81,
          point: { ...point, score: 81 },
        },
      },
    ]);
    jest.mocked(useDailyScoresRange).mockReturnValue({
      data,
      isError: true,
      isLoading: false,
    } as ReturnType<typeof useDailyScoresRange>);
    render(<RecoveryV4Panel end={point.date} userId="test-user" />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Compare with Strain' })
    );

    const comparison = within(
      screen.getByRole('region', { name: 'Morning recovery and daily Strain' })
    );
    expect(comparison.getByRole('alert')).toHaveTextContent(error);
    expect(comparison.getByTestId('recovery-chart')).toBeInTheDocument();
    fireEvent.click(comparison.getByText('Show daily values'));
    expect(
      comparison.getByRole('row', {
        name: `${point.date} 81 Saved morning score ${strain}`.trim(),
      })
    ).toBeInTheDocument();
  }
);

it('keeps Morning Recovery visible while daily Strain loads', () => {
  mockRecoveryData([{ ...point, morning: historical }]);
  jest.mocked(useDailyScoresRange).mockReturnValue({
    isLoading: true,
    isError: false,
  } as ReturnType<typeof useDailyScoresRange>);
  render(<RecoveryV4Panel end={point.date} userId="test-user" />);
  fireEvent.click(screen.getByRole('button', { name: 'Compare with Strain' }));

  const comparison = within(
    screen.getByRole('region', { name: 'Morning recovery and daily Strain' })
  );
  expect(comparison.getByRole('status')).toHaveTextContent(
    'Loading daily Strain…'
  );
  expect(comparison.getByTestId('recovery-chart')).toBeInTheDocument();
});

it('keeps cached Recovery history and its Strain comparison on refresh failure', () => {
  const cached = mockRecoveryData([{ ...point, morning: historical }]);
  jest.mocked(useDailyScoresRange).mockReturnValue({
    data: { days: [{ date: point.date, strain: { score: 54 } }] },
    isLoading: false,
    isError: false,
  } as ReturnType<typeof useDailyScoresRange>);
  const { rerender } = render(
    <RecoveryV4Panel end={point.date} userId="test-user" />
  );
  jest.mocked(useRecoveryV4).mockReturnValue({
    ...cached,
    isError: true,
  } as RecoveryQuery);
  rerender(<RecoveryV4Panel end={point.date} userId="test-user" />);

  expect(screen.getByRole('alert')).toHaveTextContent(
    'Could not refresh the history. Showing the last loaded data.'
  );
  expect(screen.getByTestId('recovery-chart')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Compare with Strain' }));
  expect(
    screen.getByRole('row', {
      name: `${point.date} 0 Calculated from latest data 54`,
    })
  ).toBeInTheDocument();
});

it('preserves history controls but hides private vital measurements in a delegated view', () => {
  mockRecoveryData([
    {
      ...point,
      source: 'garmin',
      skinTempDeviationC: 0.5,
      morning: historical,
    },
  ]);
  const activeUser = {
    activeUserId: null,
    isActingOnBehalf: true,
  } as ReturnType<typeof useActiveUser>;
  jest.mocked(useActiveUser).mockReturnValue(activeUser);
  const { rerender } = render(
    <RecoveryV4Panel end={point.date} userId="test-user" />
  );
  expect(screen.getByText('+0.5 °C')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /HRV.*variability/ }));

  jest.mocked(useActiveUser).mockReturnValue({
    ...activeUser,
    activeUserId: 'other-user',
  });
  rerender(<RecoveryV4Panel end={point.date} userId="other-user" />);
  expect(
    screen.queryByRole('button', { name: /HRV.*variability/ })
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('region', { name: 'Night measurements' })
  ).not.toBeInTheDocument();
  expect(screen.queryByText('+0.5 °C')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Recovery' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  expect(
    screen.getByRole('button', { name: 'Compare with Strain' })
  ).toBeInTheDocument();
  expect(screen.getByTestId('recovery-chart')).toBeInTheDocument();
});

it('keeps a zero score and labels recalculated history', () => {
  mockRecoveryData([
    {
      ...point,
      morning: historical,
    },
  ]);
  render(<RecoveryV4Panel end={point.date} userId="test-user" />);
  expect(
    screen.getByRole('img', { name: /0 out of 100.*Morning recovery/ })
  ).toHaveTextContent('0');
  expect(screen.getByText('Around 50 is normal for you.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'View history' }));
  expect(screen.getByRole('heading', { name: 'History' })).toHaveFocus();
  fireEvent.click(screen.getByText('Show daily values'));
  expect(
    screen.getByRole('row', {
      name: `${point.date} 0 Calculated from latest data`,
    })
  ).toBeInTheDocument();
  expect(screen.getByText('Missing data: Check-in')).toBeInTheDocument();
  expect(
    within(screen.getByRole('list')).getByText('Calculated from latest data')
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '90 days' }));
  expect(useRecoveryV4).toHaveBeenCalledWith(point.date, 90, 'test-user', true);
});

it.each([
  [30, 'recent'],
  [30, 'expanded'],
  [90, 'recent'],
  [90, 'expanded'],
] as const)(
  'uses the fixed morning in the %i-day history when %s returns it first',
  (days, fixedResponse) => {
    const earlier = { ...point, date: '2000-01-02', morning: historical };
    const provisional: RecoveryData['rows'][number] = {
      ...point,
      score: 32,
      morning: {
        state: 'provisional',
        score: 32,
        fixedAt: null,
        readyAt: null,
      },
    };
    let expanded = {
      data: { end: point.date, days, rows: [earlier, provisional] },
      dataUpdatedAt: 1,
      isLoading: false,
      isError: false,
    } as RecoveryQuery;
    let recent = mockRecoveryData([earlier, provisional]);
    jest
      .mocked(useRecoveryV4)
      .mockImplementation((_end, days) => (days === 7 ? recent : expanded));

    const { rerender } = render(<RecoveryV4Panel end={point.date} />);
    fireEvent.click(screen.getByRole('button', { name: `${days} days` }));
    expect(
      within(screen.getByRole('list')).getByText('Provisional')
    ).toBeVisible();

    const updated = {
      ...(fixedResponse === 'recent' ? recent : expanded),
      dataUpdatedAt: 2,
      data: {
        end: point.date,
        days: fixedResponse === 'recent' ? 7 : days,
        rows: [
          earlier,
          {
            ...provisional,
            morning: {
              state: 'fixed',
              score: 0,
              point,
              fixedAt: '2000-01-03T10:00:00Z',
              readyAt: null,
            },
          },
        ],
      },
    } as RecoveryQuery;
    if (fixedResponse === 'recent') recent = updated;
    else expanded = updated;
    rerender(<RecoveryV4Panel end={point.date} />);

    expect(
      screen.getByRole('img', { name: /0 out of 100.*Morning recovery/ })
    ).toHaveTextContent('0');
    expect(screen.getByTestId('recovery-chart')).toHaveAttribute(
      'data-chart-data',
      JSON.stringify([
        { date: earlier.date, score: 0, state: 'recalculated' },
        { date: point.date, score: 0, state: 'fixed' },
      ])
    );
    const legend = within(screen.getByRole('list'));
    expect(legend.queryByText('Provisional')).not.toBeInTheDocument();
    expect(legend.getByText('Saved morning score')).toBeVisible();
  }
);

it('keeps the morning score and measurements when expanded history fails', () => {
  const recent = mockRecoveryData([{ ...point, morning: historical }]);
  jest
    .mocked(useRecoveryV4)
    .mockImplementation((_end, days) =>
      days === 7
        ? recent
        : ({ data: undefined, isError: true } as RecoveryQuery)
    );
  render(<RecoveryV4Panel end={point.date} />);
  fireEvent.click(screen.getByRole('button', { name: '30 days' }));
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Could not load your score history.'
  );
  expect(
    screen.getByRole('img', { name: /0 out of 100.*Morning recovery/ })
  ).toHaveTextContent('0');
  const measurements = within(
    screen.getByRole('region', { name: 'Night measurements' })
  );
  expect(measurements.getByText('46 ms')).toBeInTheDocument();
});

it('keeps the fixed score from another range and uses the freshest rows after deletion', () => {
  const saved = {
    state: 'fixed',
    score: 0,
    point,
    fixedAt: '2000-01-03T10:00:00Z',
    readyAt: null,
  } as const;
  let recent = successfulRecoveryQuery(
    [
      {
        ...point,
        score: 15,
        morning: {
          state: 'provisional',
          score: 15,
          fixedAt: null,
          readyAt: null,
        },
      },
    ],
    7,
    1
  );
  let quarter = successfulRecoveryQuery(
    [{ ...point, score: 32, morning: saved }],
    90,
    2
  );
  jest.mocked(useRecoveryV4).mockImplementation((end, days, userId) => {
    if (end !== point.date || userId !== 'test-user')
      return { data: undefined } as RecoveryQuery;
    return days === 90 ? quarter : recent;
  });
  const { rerender } = render(
    <RecoveryV4Panel end={point.date} userId="test-user" />
  );
  fireEvent.click(screen.getByRole('button', { name: '90 days' }));
  fireEvent.click(screen.getByRole('button', { name: '7 days' }));

  expect(
    screen.getByRole('img', { name: /0 out of 100.*Morning recovery/ })
  ).toHaveTextContent('0');
  expect(
    screen.getByText(/Later sleep updates would give 32/)
  ).toBeInTheDocument();

  recent = successfulRecoveryQuery(
    [{ ...point, score: 43, morning: saved }],
    7,
    3
  );
  rerender(<RecoveryV4Panel end={point.date} userId="test-user" />);
  expect(
    screen.getByText(/Later sleep updates would give 43/)
  ).toBeInTheDocument();
  quarter = successfulRecoveryQuery(
    [{ ...point, score: 52, morning: saved }],
    90,
    4
  );
  rerender(<RecoveryV4Panel end={point.date} userId="test-user" />);
  expect(
    screen.getByText(/Later sleep updates would give 52/)
  ).toBeInTheDocument();

  const previousDate = '2000-01-02';
  quarter = successfulRecoveryQuery(
    [
      { ...point, date: previousDate, morning: saved },
      { ...point, score: 52, morning: saved },
    ],
    90,
    4
  );
  recent = successfulRecoveryQuery(
    [
      {
        ...point,
        date: previousDate,
        score: null,
        nightInputs: undefined,
        morning: historical,
      },
      { ...point, score: 43, nightInputs: undefined, morning: historical },
    ],
    7,
    5
  );
  rerender(<RecoveryV4Panel end={point.date} userId="test-user" />);
  fireEvent.click(screen.getByRole('button', { name: '90 days' }));
  expect(
    screen.getByRole('img', { name: /43 out of 100.*Morning recovery/ })
  ).toBeInTheDocument();
  expect(screen.queryByText('46 ms')).not.toBeInTheDocument();
  expect(screen.getByTestId('recovery-chart')).toHaveAttribute(
    'data-chart-data',
    JSON.stringify([
      { date: previousDate, score: null, state: 'recalculated' },
      { date: point.date, score: 43, state: 'recalculated' },
    ])
  );

  rerender(<RecoveryV4Panel end={point.date} userId="other-user" />);
  expect(
    screen.queryByText(/Your morning score is saved/)
  ).not.toBeInTheDocument();
});

it('shows only the saved night inputs when later data differs and labels mixed history', () => {
  mockRecoveryData([
    { ...point, date: '2000-01-01', morning: historical },
    {
      ...point,
      date: '2000-01-02',
      morning: {
        state: 'provisional',
        score: 0,
        fixedAt: null,
        readyAt: null,
      },
    },
    {
      ...point,
      score: 32,
      core: 37,
      nightInputs: {
        wakeAt: '2000-01-03T10:30:00Z',
        hrv: 78,
        rhr: 55,
        sleepMinutes: 483,
        wrist: null,
        resp: null,
        spo2: null,
      },
      morning: {
        state: 'fixed',
        score: 0,
        point,
        fixedAt: '2000-01-03T10:00:00Z',
        readyAt: null,
      },
    },
  ]);
  render(<RecoveryV4Panel end={point.date} />);
  expect(
    screen.getByRole('img', { name: /0 out of 100.*Morning recovery/ })
  ).toHaveTextContent('0');
  expect(screen.getByText('Morning score saved at 10:00')).toBeInTheDocument();
  expect(
    screen.getByText(/Later sleep updates would give 32/)
  ).toBeInTheDocument();
  expect(screen.getByText('Apple Health')).toBeInTheDocument();
  const measurements = within(
    screen.getByRole('region', { name: 'Night measurements' })
  );
  expect(measurements.getAllByRole('term')).toHaveLength(6);
  expect(measurements.getByText('6h 44m')).toBeInTheDocument();
  expect(measurements.getByText('46 ms')).toBeInTheDocument();
  expect(measurements.getByText('62 bpm')).toBeInTheDocument();
  expect(measurements.getByText('14.5 / min')).toBeInTheDocument();
  expect(measurements.getByText('96%')).toBeInTheDocument();
  expect(measurements.getByText('No data')).toBeInTheDocument();
  expect(screen.queryByText('78 ms')).not.toBeInTheDocument();
  const legend = within(screen.getByRole('list'));
  expect(legend.getByText('Saved morning score')).toBeInTheDocument();
  expect(legend.getByText('Calculated from latest data')).toBeInTheDocument();
  expect(legend.getByText('Provisional')).toBeInTheDocument();
  expect(screen.getByTestId('recovery-chart')).toHaveAttribute(
    'data-chart-data',
    JSON.stringify([
      { date: '2000-01-01', score: 0, state: 'recalculated' },
      { date: '2000-01-02', score: 0, state: 'provisional' },
      { date: '2000-01-03', score: 0, state: 'fixed' },
    ])
  );
});

it('shows available night readings while the morning score is pending', () => {
  mockRecoveryData([
    {
      ...point,
      score: null,
      status: 'learning',
      core: null,
      sleepLoss: null,
      missing: ['reference'],
      morning: {
        state: 'provisional',
        score: null,
        fixedAt: null,
        readyAt: null,
      },
    },
  ]);
  render(<RecoveryV4Panel end={point.date} />);
  expect(screen.getByText(/Provisional morning recovery/)).toBeInTheDocument();
  expect(
    within(
      screen.getByRole('region', { name: 'Night measurements' })
    ).getByText('46 ms')
  ).toBeInTheDocument();
  expect(
    screen.getByText('Building your personal reference (38 nights).')
  ).toBeInTheDocument();
  expect(screen.queryByText('Heart score')).not.toBeInTheDocument();
  expect(
    screen.queryByText(/Around 50 is normal for you/)
  ).not.toBeInTheDocument();
});

it('labels day averages separately when one arrived after the morning was saved', () => {
  if (!point.nightInputs) throw new Error('test point requires readings');
  mockRecoveryData([
    {
      ...point,
      nightInputs: {
        ...point.nightInputs,
        spo2: 98,
        dailyFallback: { spo2: { date: '2000-01-02' } },
      },
      morning: {
        state: 'fixed',
        score: 0,
        point: {
          ...point,
          nightInputs: {
            ...point.nightInputs,
            spo2: null,
            dailyFallback: { resp: { date: '2000-01-01' } },
            ranges: { resp: { low: 13, high: 16 } },
          },
        },
        fixedAt: '2000-01-03T10:00:00Z',
        readyAt: null,
      },
    },
  ]);
  render(<RecoveryV4Panel end={point.date} />);
  expect(
    screen.getByRole('img', { name: /0 out of 100.*Morning recovery/ })
  ).toHaveTextContent('0');
  expect(screen.getByText('14.5 / min')).toBeInTheDocument();
  expect(screen.getByText(/Day average · 2000-01-01/)).toBeInTheDocument();
  expect(screen.getByText('In range')).toBeInTheDocument();
  expect(screen.getByText('98%')).toBeInTheDocument();
  expect(screen.getByText(/Day average · 2000-01-02/)).toBeInTheDocument();
  expect(
    screen.getByText('Shown separately from the saved morning inputs.')
  ).toBeInTheDocument();
});

it('does not fill an older saved report with later measurements', () => {
  const { nightInputs, ...legacySnapshot } = point;
  mockRecoveryData([
    {
      ...point,
      morning: {
        state: 'fixed',
        score: 0,
        point: legacySnapshot,
        fixedAt: '2000-01-03T10:00:00Z',
        readyAt: null,
      },
    },
  ]);
  render(<RecoveryV4Panel end={point.date} />);
  expect(
    screen.getByRole('img', { name: /0 out of 100.*Morning recovery/ })
  ).toHaveTextContent('0');
  expect(screen.getByText('Morning score saved at 10:00')).toBeInTheDocument();
  expect(
    screen.queryByRole('region', { name: 'Night measurements' })
  ).not.toBeInTheDocument();
  expect(screen.queryByText(`${nightInputs?.hrv} ms`)).not.toBeInTheDocument();
});

it('can compare saved readings against a labelled current range without replacing them', () => {
  const savedInputs = point.nightInputs!;
  mockRecoveryData([
    {
      ...point,
      nightInputs: {
        ...savedInputs,
        hrv: 70,
        ranges: { hrv: { low: 50, high: 65 } },
      },
      morning: {
        state: 'fixed',
        score: 0,
        point,
        fixedAt: '2000-01-03T10:00:00Z',
        readyAt: null,
      },
    },
  ]);
  render(<RecoveryV4Panel end={point.date} />);
  expect(
    within(
      screen.getByRole('region', { name: 'Night measurements' })
    ).getByText('46 ms')
  ).toBeInTheDocument();
  expect(screen.queryByText('70 ms')).not.toBeInTheDocument();
  expect(screen.getByText('Below range')).toBeInTheDocument();
  expect(screen.getByText('Current reference range')).toBeInTheDocument();
});

it('does not compare an old saved daily average with a current night range', () => {
  const savedInputs = point.nightInputs!;
  mockRecoveryData([
    {
      ...point,
      nightInputs: { ...savedInputs, ranges: { resp: { low: 10, high: 12 } } },
      morning: {
        state: 'fixed',
        score: 0,
        point: {
          ...point,
          nightInputs: {
            ...savedInputs,
            dailyFallback: { resp: { date: '2000-01-02' } },
          },
        },
        fixedAt: '2000-01-03T10:00:00Z',
        readyAt: null,
      },
    },
  ]);
  render(<RecoveryV4Panel end={point.date} />);
  const breathing = within(
    screen.getByText('Breathing rate').closest('dt')!.parentElement!
  );
  expect(breathing.getByText('No comparison yet')).toBeInTheDocument();
  expect(breathing.queryByText('Above range')).not.toBeInTheDocument();
});

it('switches to the saved vital history with its matching source and reference', () => {
  const saved = {
    ...point,
    status: 'ok' as const,
    score: 0,
    nightInputs: {
      ...point.nightInputs!,
      hrv: 51,
      ranges: { hrv: { low: 49, high: 63 } },
    },
  };
  mockRecoveryData([
    { ...point, date: '2000-01-01', source: 'garmin', morning: historical },
    { ...point, date: '2000-01-02', morning: historical },
    {
      ...point,
      morning: {
        state: 'fixed',
        score: 0,
        fixedAt: '2000-01-03T11:00:00Z',
        readyAt: null,
        point: saved,
      },
    },
  ]);
  render(<RecoveryV4Panel end={point.date} />);
  const button = screen.getByRole('button', {
    name: 'HRV · Heart rate variability',
  });
  expect(button).toHaveTextContent('51 ms');
  expect(button).toHaveAccessibleDescription('51 ms');
  expect(
    screen.getByRole('button', { name: 'Wrist temp. · Wrist temperature' })
  ).toHaveAccessibleDescription('No data');
  fireEvent.click(button);
  expect(button).toHaveAttribute('aria-pressed', 'true');
  const chart = within(
    screen.getByRole('region', { name: 'Heart rate variability' })
  );
  expect(chart.getByText('Personal range')).toBeInTheDocument();
  expect(chart.getByTestId('recovery-chart')).toHaveAttribute(
    'data-chart-data',
    expect.stringContaining('"value":51')
  );
  expect(
    JSON.parse(
      chart.getByTestId('recovery-chart').getAttribute('data-chart-data')!
    ).map(({ value }: { value: number | null }) => value)
  ).toEqual([null, 46, 51]);
  fireEvent.click(screen.getByRole('button', { name: 'Recovery' }));
  expect(button).toHaveAttribute('aria-pressed', 'false');
});

it('preserves the selected vital while the range changes and separates daily averages', () => {
  const reading = {
    ...point,
    morning: historical,
    nightInputs: {
      ...point.nightInputs!,
      spo2: 97,
      dailyFallback: { spo2: { date: '2000-01-02' } },
    },
  };
  const nightly = { ...point, date: '2000-01-02', morning: historical };
  const history = [nightly, reading];
  let loading = true;
  jest.mocked(useRecoveryV4).mockImplementation((_date, days) =>
    days === 30 && loading
      ? ({
          data: undefined,
          isLoading: true,
          isError: false,
        } as RecoveryQuery)
      : successfulRecoveryQuery(history, days)
  );
  const { rerender } = render(<RecoveryV4Panel end={point.date} />);
  const oxygenButton = screen.getByRole('button', {
    name: 'SpO₂ · Blood oxygen',
  });
  fireEvent.click(oxygenButton);
  fireEvent.click(screen.getByRole('button', { name: '30 days' }));
  expect(screen.getByRole('status')).toHaveTextContent('Loading');
  expect(oxygenButton).toHaveAttribute('aria-pressed', 'true');
  loading = false;
  rerender(<RecoveryV4Panel end={point.date} />);
  const chart = within(screen.getByRole('region', { name: 'Blood oxygen' }));
  expect(
    chart.getByText('Previous day averages · shown by recovery date', {
      exact: false,
    })
  ).toBeInTheDocument();
  expect(
    JSON.parse(
      chart.getByTestId('recovery-chart').getAttribute('data-chart-data')!
    ).map(({ value }: { value: number | null }) => value)
  ).toEqual([null, 97]);
  const dailyRows = chart.getAllByRole('listitem');
  expect(dailyRows[0]).toHaveTextContent(
    '2000-01-03 · 97 % · Measured 2000-01-02'
  );
  expect(dailyRows[1]).toHaveTextContent('2000-01-02 · No data');
});

it('converts saved temperature readings, reference bounds and chart domain together', () => {
  const temperature = {
    ...point.nightInputs,
    wrist: 35,
    ranges: { wrist: { low: 34, high: 36 } },
  };
  const nights = [
    {
      date: '2026-12-19',
      source: 'oura',
      nightInputs: { ...temperature, wrist: 34 },
    },
    {
      date: '2026-12-20',
      source: 'healthkit',
      nightInputs: { ...temperature, wrist: 36 },
      morning: {
        state: 'fixed' as const,
        point: { source: 'healthkit', nightInputs: temperature },
      },
    },
  ];

  const trend = recoveryVitalTrend(nights, 'wrist', 'fahrenheit');

  expect(trend.points.map((entry) => entry.value)).toEqual([null, 95]);
  expect(trend.reference?.low).toBeCloseTo(93.2);
  expect(trend.reference?.high).toBeCloseTo(96.8);
  expect(trend.domain[0]).toBeLessThan(93.2);
  expect(trend.domain[1]).toBeGreaterThan(96.8);
});
