import { fireEvent, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { AdaptiveTdeeRangeRow } from '@workspace/shared';
import ExpenditureCard from '@/pages/Reports/ExpenditureCard';
import {
  useAdaptiveTdeeRange,
  useCalorieBalanceRange,
} from '@/hooks/Reports/useReports';
import { renderWithClient } from '../test-utils';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

const mockPreferences = {
  energyUnit: 'kcal' as 'kcal' | 'kJ',
  weightUnit: 'kg' as 'kg' | 'lbs',
};
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    energyUnit: mockPreferences.energyUnit,
    convertEnergy: (value: number, _from: string, to: string) =>
      to === 'kJ' ? value * 4.184 : value,
    getEnergyUnitString: (unit: string) => unit,
    weightUnit: mockPreferences.weightUnit,
    convertWeight: (value: number, _from: string, to: string) =>
      to === 'lbs' ? value / 0.45359237 : value,
    chartScaleMode: 'point',
    formatDateInUserTimezone: (date: Date | string) => String(date),
  }),
}));
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { activeUserId: 'user-1' } }),
}));
jest.mock('@/hooks/Reports/useReports', () => ({
  useAdaptiveTdeeRange: jest.fn(),
  useCalorieBalanceRange: jest.fn(),
}));

// Recharts needs real layout; stub it and expose what the chart is given.
jest.mock('recharts', () => ({
  useXAxisScale: () => undefined,
  usePlotArea: () => undefined,
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  ComposedChart: ({
    data,
    children,
  }: {
    data: unknown;
    children: React.ReactNode;
  }) => (
    <div data-testid="composed" data-rows={JSON.stringify(data)}>
      {children}
    </div>
  ),
  Line: ({ dataKey }: { dataKey: string }) => (
    <div data-testid={`line-${dataKey}`} />
  ),
  XAxis: () => null,
  YAxis: ({ yAxisId }: { yAxisId: string }) => (
    <div data-testid={`axis-${yAxisId}`} />
  ),
  CartesianGrid: () => null,
  Tooltip: () => null,
}));

interface ChartRow {
  date: string;
  measured: number | null;
  fallback: number | null;
  intake: number | null;
  target: number | null;
  weight: number | null;
  state: string;
}
const chartRows = (): ChartRow[] =>
  JSON.parse(
    screen.getByTestId('composed').getAttribute('data-rows') ?? '[]'
  ) as ChartRow[];

function row(
  date: string,
  overrides: Partial<AdaptiveTdeeRangeRow> = {}
): AdaptiveTdeeRangeRow {
  return {
    date,
    tdee: 2500,
    confidence: 'HIGH',
    isFallback: false,
    daysOfData: 40,
    estimateStatus: 'adaptive',
    avgIntake: 2300,
    weightTrendMethod: 'bounded_daily',
    observedWeightDays: 20,
    historyReliable: true,
    ...overrides,
  };
}

function arrange(
  days: AdaptiveTdeeRangeRow[],
  granularity: 'daily' | 'weekly' = 'daily'
) {
  (useAdaptiveTdeeRange as jest.Mock).mockReturnValue({
    data: { granularity, days },
    isLoading: false,
    isError: false,
  });
  (useCalorieBalanceRange as jest.Mock).mockReturnValue({
    data: {
      '2026-11-02': { goal: 2200 },
      '2026-11-03': { goal: 2200 },
    },
  });
}

const trend = new Map([
  ['2026-11-02', 80],
  ['2026-11-03', 79.5],
]);
const renderCard = () =>
  renderWithClient(
    <ExpenditureCard
      startDate="2026-11-01"
      endDate="2026-11-03"
      weightTrendKgByDate={trend}
    />
  );

beforeEach(() => {
  jest.clearAllMocks();
  window.localStorage.clear();
  mockPreferences.energyUnit = 'kcal';
  mockPreferences.weightUnit = 'kg';
});

describe('ExpenditureCard', () => {
  it('keeps a formula baseline off the measured line', () => {
    arrange([
      row('2026-11-01', {
        tdee: 2150,
        isFallback: true,
        estimateStatus: 'fallback',
      }),
      row('2026-11-02', { tdee: 2480 }),
      row('2026-11-03', { tdee: 2500, estimateStatus: 'learning' }),
    ]);
    renderCard();
    const rows = chartRows();
    expect(rows[0]).toMatchObject({
      measured: null,
      fallback: 2150,
      state: 'fallback',
    });
    expect(rows[1]).toMatchObject({
      measured: 2480,
      fallback: null,
      state: 'measured',
    });
    expect(rows[2]).toMatchObject({
      measured: 2500,
      fallback: null,
      state: 'learning',
    });
    expect(screen.getByTestId('line-measured')).toBeInTheDocument();
    expect(screen.getByTestId('line-fallback')).toBeInTheDocument();
  });

  it('shows the energy in the person unit', () => {
    mockPreferences.energyUnit = 'kJ';
    arrange([row('2026-11-02', { tdee: 2000 })]);
    renderCard();
    expect(chartRows()[0]?.measured).toBe(Math.round(2000 * 4.184));
  });

  it('draws the average intake by default and the other overlays only when switched on', () => {
    arrange([row('2026-11-02'), row('2026-11-03')]);
    renderCard();
    expect(screen.getByTestId('line-intake')).toBeInTheDocument();
    expect(screen.queryByTestId('line-target')).not.toBeInTheDocument();
    expect(screen.queryByTestId('line-weight')).not.toBeInTheDocument();
    expect(screen.queryByTestId('axis-weight')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox', { name: /Calorie target/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Weight trend/ }));
    expect(screen.getByTestId('line-target')).toBeInTheDocument();
    expect(screen.getByTestId('line-weight')).toBeInTheDocument();
    expect(screen.getByTestId('axis-weight')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox', { name: /Average intake/ }));
    expect(screen.queryByTestId('line-intake')).not.toBeInTheDocument();
  });

  it('remembers the overlay choices for the person', () => {
    arrange([row('2026-11-02')]);
    const first = renderCard();
    fireEvent.click(screen.getByRole('checkbox', { name: /Weight trend/ }));
    first.unmount();
    renderCard();
    expect(screen.getByTestId('line-weight')).toBeInTheDocument();
  });

  it('puts the weight trend in the person weight unit and the target from the daily summary', () => {
    mockPreferences.weightUnit = 'lbs';
    arrange([row('2026-11-02'), row('2026-11-03')]);
    renderCard();
    const rows = chartRows();
    expect(rows[0]?.weight).toBeCloseTo(80 / 0.45359237, 1);
    expect(rows[0]?.target).toBe(2200);
    expect(rows[1]?.intake).toBe(2300);
  });

  it('explains what is needed instead of drawing a flat formula line when nothing is learned yet', () => {
    arrange([
      row('2026-11-01', {
        isFallback: true,
        estimateStatus: 'fallback',
        observedWeightDays: 1,
        daysOfData: 6,
      }),
      row('2026-11-02', {
        isFallback: true,
        estimateStatus: 'fallback',
        observedWeightDays: 1,
        daysOfData: 7,
      }),
    ]);
    renderCard();
    expect(
      screen.getByText('Not enough data in this range yet')
    ).toBeInTheDocument();
    expect(screen.getByText(/at least 2 weigh-ins/)).toBeInTheDocument();
    expect(
      screen.getByText(/Counted so far: 1 weigh-ins and 7 days of food\./)
    ).toBeInTheDocument();
    expect(screen.queryByTestId('composed')).not.toBeInTheDocument();
  });

  it('names each unsettled state in the legend, and only those present', () => {
    arrange([
      row('2026-11-01', { estimateStatus: 'learning' }),
      row('2026-11-02', { estimateStatus: 'held' }),
      row('2026-11-03', { wasClamped: true }),
    ]);
    renderCard();
    const legend = screen.getByTestId('expenditure-legend');
    expect(legend).toHaveTextContent('Still learning');
    expect(legend).toHaveTextContent('Carried forward (no recent weigh-in)');
    expect(legend).toHaveTextContent('Held within 500 kcal of the formula');
    expect(legend).not.toHaveTextContent('Fading back toward the formula');
    expect(legend).not.toHaveTextContent('Formula estimate (not measured)');
  });

  it('says so when the range is shown a week at a time', () => {
    arrange([row('2026-11-02')], 'weekly');
    renderCard();
    expect(screen.getByText(/One point a week/)).toBeInTheDocument();
  });

  it('shows the latest estimate and how long since the last weigh-in', () => {
    arrange([
      row('2026-11-02', { tdee: 2480 }),
      row('2026-11-03', { tdee: 2490, daysSinceLastWeight: 12 }),
    ]);
    renderCard();
    expect(screen.getByText('Now: 2,490 kcal a day')).toBeInTheDocument();
    expect(screen.getByText('Last weigh-in 12 days ago')).toBeInTheDocument();
  });

  it('shows loading and failure without a chart', () => {
    (useAdaptiveTdeeRange as jest.Mock).mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
    });
    (useCalorieBalanceRange as jest.Mock).mockReturnValue({ data: undefined });
    const loading = renderCard();
    expect(screen.getByText('Loading...')).toBeInTheDocument();
    loading.unmount();

    (useAdaptiveTdeeRange as jest.Mock).mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
    });
    renderCard();
    expect(
      screen.getByText("Couldn't load your expenditure estimate.")
    ).toBeInTheDocument();
    expect(screen.queryByTestId('composed')).not.toBeInTheDocument();
  });

  it('says so instead of asking the server for a range over the limit', () => {
    arrange([row('2026-11-02')]);
    renderWithClient(
      <ExpenditureCard
        startDate="2020-01-01"
        endDate="2026-11-03"
        weightTrendKgByDate={trend}
      />
    );
    expect(
      screen.getByText(
        'Pick a range of up to 1830 days to see the expenditure estimate.'
      )
    ).toBeInTheDocument();
    expect((useAdaptiveTdeeRange as jest.Mock).mock.calls.at(-1)?.[3]).toBe(
      false
    );
    expect(screen.queryByTestId('composed')).not.toBeInTheDocument();
  });

  it('shows the clamp bound in the account energy unit', () => {
    mockPreferences.energyUnit = 'kJ';
    arrange([
      row('2026-11-02'),
      row('2026-11-03', { wasClamped: true, estimateStatus: 'learning' }),
    ]);
    renderCard();
    const legend = screen.getByTestId('expenditure-legend');
    expect(legend).toHaveTextContent(/Held within \d[\d,]* kJ of the formula/);
    expect(legend).not.toHaveTextContent('500 kcal');
  });

  it('says so when the newest estimate is held at its limit', () => {
    arrange([
      row('2026-11-02'),
      row('2026-11-03', { wasClamped: true, rawTdee: 2700, clampMax: 2506 }),
    ]);
    renderCard();
    expect(screen.getByTestId('expenditure-limit')).toHaveTextContent(
      /your logs point higher.*500 kcal.*activity level is not set too low/
    );
  });

  it('has no limit note while the newest estimate is within it', () => {
    arrange([row('2026-11-02', { wasClamped: true }), row('2026-11-03')]);
    renderCard();
    expect(screen.queryByTestId('expenditure-limit')).not.toBeInTheDocument();
  });
});
