import React from 'react';
import { render } from '@testing-library/react-native';
import type { CustomReportResponse } from '@workspace/shared';

import CustomReportTrendPage from '../../src/components/reports/CustomReportTrendPage';
import { initializeI18n } from '../../src/localization/i18n';

interface RowsState {
  rows: { date: string; values: Record<string, number | null> }[];
  isLoading: boolean;
  isError: boolean;
  serverTooOld: boolean;
}
let mockState: RowsState;
const mockUseRows = jest.fn();
jest.mock('../../src/hooks/useCustomReports', () => ({
  useCustomReportMedicationMarks: () => [],
  useCustomReportRows: (...args: unknown[]) => {
    mockUseRows(...args);
    return { ...mockState, units: { energyUnit: 'kcal', weightUnit: 'kg' } };
  },
}));
jest.mock('../../src/hooks/useDeviceClock', () => ({
  useToday: () => '2026-12-07',
}));
jest.mock('../../src/components/reports/CustomReportChart', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: (props: { compact?: boolean }) => (
      <View testID={props.compact ? 'compact-chart' : 'chart'} />
    ),
  };
});

const report = {
  id: 'a',
  name: 'Weekly steps',
  config: {
    version: 1,
    bucket: 'day',
    series: [
      {
        id: 'steps',
        label: 'Steps',
        source: { kind: 'metric', metric: 'steps' },
        axis: 'left',
        chart: 'line',
        color: 0,
        smoothing: 'none',
      },
    ],
  },
} as unknown as CustomReportResponse;

beforeAll(async () => {
  await initializeI18n('en');
});

beforeEach(() => {
  mockUseRows.mockClear();
  mockState = {
    rows: [{ date: '2026-12-01', values: { steps: 1 } }],
    isLoading: false,
    isError: false,
    serverTooOld: false,
  };
});

describe('CustomReportTrendPage', () => {
  it('draws the compact chart over the pager window', () => {
    const { getByTestId, getByText } = render(
      <CustomReportTrendPage report={report} range="7d" />
    );
    expect(getByText('Weekly steps')).toBeTruthy();
    expect(getByTestId('compact-chart')).toBeTruthy();
    expect(mockUseRows).toHaveBeenCalledWith({
      report,
      startDate: '2026-12-01',
      endDate: '2026-12-07',
    });
  });

  it('says so when nothing was recorded', () => {
    mockState = { ...mockState, rows: [] };
    const { getByText, queryByTestId } = render(
      <CustomReportTrendPage report={report} range="30d" />
    );
    expect(queryByTestId('compact-chart')).toBeNull();
    expect(
      getByText('Nothing recorded for this chart in this period.')
    ).toBeTruthy();
  });

  it('says so when the chart will not load', () => {
    mockState = { ...mockState, rows: [], isError: true };
    const { getByText } = render(
      <CustomReportTrendPage report={report} range="30d" />
    );
    expect(getByText('Failed to load this chart.')).toBeTruthy();
  });
});
