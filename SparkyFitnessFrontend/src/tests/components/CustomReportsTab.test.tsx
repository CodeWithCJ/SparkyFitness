import { fireEvent, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import type { CustomReportResponse } from '@workspace/shared';
import CustomReportsTab from '@/pages/Reports/CustomReports/CustomReportsTab';
import {
  useCustomReportData,
  useCustomReportList,
  useDeleteCustomReport,
} from '@/hooks/Reports/useCustomReports';
import { downloadTextFile } from '@/utils/downloadFile';
import { renderWithClient } from '../test-utils';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    energyUnit: 'kcal',
    weightUnit: 'kg',
    firstDayOfWeek: 1,
    chartScaleMode: 'point',
    formatDateInUserTimezone: (date: Date | string) => String(date),
  }),
}));
let mockActingOnBehalf = false;
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ isActingOnBehalf: mockActingOnBehalf }),
}));
jest.mock('@/hooks/Settings/useWebFeatures', () => ({
  useWebFeatures: () => ({
    isShown: () => true,
    hiddenCustomCategories: new Set<string>(),
  }),
}));
jest.mock('@/hooks/CheckIn/useCheckIn', () => ({
  useCustomCategories: () => ({ data: [] }),
}));
jest.mock('@/hooks/Reports/useCustomReports', () => ({
  ...jest.requireActual('@/hooks/Reports/useCustomReports'),
  useCustomReportList: jest.fn(),
  useDeleteCustomReport: jest.fn(),
  useCustomReportData: jest.fn(),
  useSaveCustomReport: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));
jest.mock('@/utils/downloadFile', () => ({
  ...jest.requireActual('@/utils/downloadFile'),
  downloadTextFile: jest.fn(),
}));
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
  Bar: ({ dataKey }: { dataKey: string }) => (
    <div data-testid={`bar-${dataKey}`} />
  ),
  Area: ({ dataKey }: { dataKey: string }) => (
    <div data-testid={`area-${dataKey}`} />
  ),
  XAxis: () => null,
  YAxis: ({ yAxisId }: { yAxisId: string }) => (
    <div data-testid={`axis-${yAxisId}`} />
  ),
  CartesianGrid: () => null,
  Tooltip: () => null,
}));

const series = (
  id: string,
  source: CustomReportResponse['config']['series'][number]['source'],
  extra: Partial<CustomReportResponse['config']['series'][number]> = {}
): CustomReportResponse['config']['series'][number] => ({
  id,
  label: id,
  source,
  axis: 'left',
  chart: 'line',
  color: 0,
  smoothing: 'none',
  ...extra,
});

const ratioReport: CustomReportResponse = {
  id: '3f1f2a54-6d6e-4a55-9a0e-0d3a8f1b2c3d',
  name: 'Protein per kg',
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
  config: {
    version: 1,
    bucket: 'week',
    series: [
      series('protein', { kind: 'metric', metric: 'protein' }),
      series('weight', { kind: 'metric', metric: 'weight' }, { axis: 'right' }),
      series(
        'ratio',
        { kind: 'formula', expression: 'protein / weight' },
        { chart: 'bar', axis: 'right' }
      ),
    ],
  },
};
const otherReport: CustomReportResponse = {
  ...ratioReport,
  id: '0a0a0a0a-6d6e-4a55-9a0e-0d3a8f1b2c3d',
  name: 'Calories',
};

const deleteMutate = jest.fn();
function arrange(reports: CustomReportResponse[]) {
  (useCustomReportList as jest.Mock).mockReturnValue({
    data: reports,
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  });
  (useDeleteCustomReport as jest.Mock).mockReturnValue({
    mutate: deleteMutate,
  });
  // Monday 2026-11-30 and Tuesday 2026-12-01 are one week starting 2026-11-30.
  (useCustomReportData as jest.Mock).mockReturnValue({
    data: {
      metrics: {
        protein: { '2026-11-30': 100, '2026-12-01': 300 },
        weight: { '2026-11-30': 100, '2026-12-01': 200 },
      },
    },
    isLoading: false,
    isError: false,
  });
}

const renderTab = (path = '/') =>
  renderWithClient(
    <MemoryRouter initialEntries={[path]}>
      <CustomReportsTab startDate="2026-11-01" endDate="2026-12-01" />
    </MemoryRouter>
  );

beforeEach(() => {
  jest.clearAllMocks();
  mockActingOnBehalf = false;
});

describe('CustomReportsTab', () => {
  it('invites a first report when there are none', () => {
    arrange([]);
    renderTab();
    expect(screen.getByText('Build your own report')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Create a report/ })
    ).toBeInTheDocument();
  });

  it('keeps reports to the owner', () => {
    mockActingOnBehalf = true;
    arrange([ratioReport]);
    renderTab();
    expect(
      screen.getByText(/only available on your own account/)
    ).toBeInTheDocument();
    expect(screen.queryByTestId('custom-report-chart')).not.toBeInTheDocument();
  });

  it('works a formula from the week own values rather than averaging daily ratios', () => {
    arrange([ratioReport]);
    renderTab();
    const rows = JSON.parse(
      screen.getByTestId('composed').getAttribute('data-rows') ?? '[]'
    ) as Record<string, number>[];
    expect(rows).toHaveLength(1);
    // Week means: protein 200, weight 150. The mean of the daily ratios (1 and 1.5) is 1.25.
    expect(rows[0]?.['s_ratio']).toBeCloseTo(200 / 150, 8);
    expect(rows[0]?.['s_protein']).toBe(200);
  });

  it('draws each series the way it was saved, on the scale it was saved on', () => {
    arrange([ratioReport]);
    renderTab();
    expect(screen.getByTestId('line-s_protein')).toBeInTheDocument();
    expect(screen.getByTestId('bar-s_ratio')).toBeInTheDocument();
    expect(screen.getByTestId('axis-left')).toBeInTheDocument();
    expect(screen.getByTestId('axis-right')).toBeInTheDocument();
  });

  it('asks for exactly the metrics the report plots, over the page range', () => {
    arrange([ratioReport]);
    renderTab();
    expect(useCustomReportData).toHaveBeenCalledWith(
      ['protein', 'weight'],
      '2026-11-01',
      '2026-12-01',
      true,
      []
    );
  });

  it('shows the table with a dash where a bucket has no value', () => {
    arrange([ratioReport]);
    (useCustomReportData as jest.Mock).mockReturnValue({
      data: { metrics: { protein: { '2026-11-30': 120 }, weight: {} } },
      isLoading: false,
      isError: false,
    });
    renderTab();
    // The summary sits above the data table, so read the cells of the last table.
    const tables = screen.getAllByRole('table');
    const cells = within(tables[tables.length - 1]!)
      .getAllByRole('cell')
      .map((cell) => cell.textContent);
    expect(cells).toEqual(['2026-11-30', '120', '–', '–']);
    expect(screen.getByTestId('custom-report-summary')).toBeInTheDocument();
  });

  it('exports the table and the daily values as CSV files named after the report', () => {
    arrange([ratioReport]);
    renderTab();
    fireEvent.click(screen.getByRole('button', { name: /Export table/ }));
    expect(downloadTextFile).toHaveBeenLastCalledWith(
      'protein-per-kg.csv',
      expect.stringMatching(
        /^date,protein,weight,ratio\n2026-11-30,200,150,1\.3333\n$/
      )
    );
    fireEvent.click(
      screen.getByRole('button', { name: /Export daily values/ })
    );
    expect(downloadTextFile).toHaveBeenLastCalledWith(
      'protein-per-kg-daily.csv',
      'date,protein (g),weight (kg)\n2026-11-30,100,100\n2026-12-01,300,200\n'
    );
  });

  it('opens the report named in the address and falls back to the first', () => {
    arrange([ratioReport, otherReport]);
    const { unmount } = renderTab(`/?report=${otherReport.id}`);
    expect(screen.getAllByText('Calories').length).toBeGreaterThan(0);
    unmount();
    renderTab('/?report=gone');
    expect(screen.getAllByText('Protein per kg').length).toBeGreaterThan(0);
  });

  it('asks before deleting and then deletes that report', () => {
    arrange([ratioReport]);
    renderTab();
    fireEvent.click(screen.getByRole('button', { name: 'Delete report' }));
    expect(screen.getByText('Delete this report?')).toBeInTheDocument();
    expect(deleteMutate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(deleteMutate).toHaveBeenCalledWith(ratioReport.id);
  });

  it('says so when there is nothing in the range, and when the range is too long', () => {
    arrange([ratioReport]);
    (useCustomReportData as jest.Mock).mockReturnValue({
      data: { metrics: { protein: {}, weight: {} } },
      isLoading: false,
      isError: false,
    });
    const empty = renderTab();
    expect(
      screen.getByText(/Nothing to show for these metrics/)
    ).toBeInTheDocument();
    empty.unmount();

    renderWithClient(
      <MemoryRouter>
        <CustomReportsTab startDate="2019-01-01" endDate="2026-12-01" />
      </MemoryRouter>
    );
    expect(screen.getByText(/longer than 1830 days/)).toBeInTheDocument();
    expect(useCustomReportData).toHaveBeenLastCalledWith(
      ['protein', 'weight'],
      '2019-01-01',
      '2026-12-01',
      false,
      []
    );
  });
});
