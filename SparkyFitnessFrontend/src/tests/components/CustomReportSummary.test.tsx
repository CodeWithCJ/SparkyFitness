import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { CustomReportConfig, CustomReportRow } from '@workspace/shared';
import { CustomReportSummary } from '@/pages/Reports/CustomReports/CustomReportSummary';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

const config = (trend: boolean): CustomReportConfig => ({
  version: 1,
  bucket: 'week',
  series: [
    {
      id: 'weight',
      label: 'Weight',
      source: { kind: 'metric', metric: 'weight' },
      axis: 'left',
      chart: 'line',
      color: 0,
      smoothing: 'none',
      trend,
    },
  ],
});

const rows: CustomReportRow[] = [80, 79, 78, 77].map((value, i) => ({
  date: `2026-11-${String(2 + i * 7).padStart(2, '0')}`,
  values: { weight: value },
}));

describe('CustomReportSummary', () => {
  it('shows the average, lowest, highest and change of each series', () => {
    render(
      <CustomReportSummary
        config={config(false)}
        rows={rows}
        unitById={{ weight: 'kg' }}
      />
    );
    expect(screen.getByText('78.5 kg')).toBeInTheDocument();
    // The latest week is also the lowest one here.
    expect(screen.getByText('Latest')).toBeInTheDocument();
    expect(screen.getAllByText('77 kg')).toHaveLength(2);
    expect(screen.getByText('80 kg')).toBeInTheDocument();
    expect(screen.getByText('-3 kg')).toBeInTheDocument();
    expect(screen.queryByText('Trend')).not.toBeInTheDocument();
  });

  it('adds the fitted change per bucket for a series with a trend line', () => {
    render(
      <CustomReportSummary
        config={config(true)}
        rows={rows}
        unitById={{ weight: 'kg' }}
      />
    );
    expect(screen.getByText('Trend')).toBeInTheDocument();
    expect(screen.getByText('-1 kg per week')).toBeInTheDocument();
  });

  it('says a trend needs more points when there are too few', () => {
    render(
      <CustomReportSummary
        config={config(true)}
        rows={rows.slice(0, 2)}
        unitById={{ weight: 'kg' }}
      />
    );
    expect(screen.getByText('Needs at least 3 points')).toBeInTheDocument();
  });

  it('renders nothing when no series has a value', () => {
    const { container } = render(
      <CustomReportSummary
        config={config(false)}
        rows={[{ date: '2026-11-01', values: { weight: null } }]}
        unitById={{ weight: 'kg' }}
      />
    );
    expect(container).toBeEmptyDOMElement();
  });
});
