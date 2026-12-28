import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import type { CustomReportResponse, CustomReportRow } from '@workspace/shared';

import CustomReportsScreen from '../../src/screens/CustomReportsScreen';
import { initializeI18n } from '../../src/localization/i18n';
import {
  useAppPreferencesStore,
  __resetAppPreferencesStoreForTests,
} from '../../src/stores/appPreferencesStore';
import type { RootStackScreenProps } from '../../src/types/navigation';

interface ListState {
  reports: CustomReportResponse[];
  isLoading: boolean;
  isError: boolean;
  serverTooOld: boolean;
}
let mockList: ListState;
let mockRows: CustomReportRow[];
const mockUseRows = jest.fn();

jest.mock('../../src/hooks/useCustomReports', () => ({
  useCustomReportList: () => mockList,
  useCustomReportMedicationMarks: () => [],
  useCustomReportRows: (...args: unknown[]) => {
    mockUseRows(...args);
    return {
      rows: mockRows,
      units: { energyUnit: 'kcal', weightUnit: 'kg' },
      isLoading: false,
      isError: false,
      serverTooOld: false,
    };
  },
}));
jest.mock('../../src/hooks/useReportCustomization', () => ({
  useReportCustomization: () => ({
    window: {
      startDate: '2026-11-08',
      endDate: '2026-12-07',
      days: 30,
      chartRange: '30d',
    },
    rangeProps: {
      range: '30d',
      onRangeChange: jest.fn(),
      customRange: null,
      onCustomRangeChange: jest.fn(),
    },
    isSectionShown: () => true,
  }),
}));
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));
jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: () => 0,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../src/components/reports/ReportRangeControl', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('../../src/components/reports/CustomReportChart', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: () => <View testID="chart" /> };
});

const report = (id: string, name: string): CustomReportResponse => ({
  id,
  name,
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
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
});

beforeAll(async () => {
  await initializeI18n('en');
});

const mockNavigate = jest.fn();
const props = {
  navigation: { navigate: mockNavigate },
  route: { key: 'CustomReports', name: 'CustomReports' },
} as unknown as RootStackScreenProps<'CustomReports'>;

beforeEach(() => {
  mockNavigate.mockClear();
  __resetAppPreferencesStoreForTests();
  mockUseRows.mockClear();
  mockRows = [
    { date: '2026-12-01', values: { steps: 8000 } },
    { date: '2026-12-02', values: { steps: 10000 } },
  ];
  mockList = {
    reports: [report('a', 'Weekly steps'), report('b', 'Mood vs sleep')],
    isLoading: false,
    isError: false,
    serverTooOld: false,
  };
});

describe('CustomReportsScreen', () => {
  it('shows the first report with its chart and summary', () => {
    const { getByTestId, getAllByText } = render(
      <CustomReportsScreen {...props} />
    );
    expect(getByTestId('chart')).toBeTruthy();
    expect(getAllByText('Weekly steps')).toHaveLength(2);
    expect(getByTestId('custom-report-summary-steps')).toBeTruthy();
    expect(mockUseRows).toHaveBeenLastCalledWith(
      expect.objectContaining({
        startDate: '2026-11-08',
        endDate: '2026-12-07',
      })
    );
  });

  it('switches to another report from the picker', () => {
    const { getByTestId } = render(<CustomReportsScreen {...props} />);
    fireEvent.press(getByTestId('custom-report-pick-b'));
    expect(mockUseRows).toHaveBeenLastCalledWith(
      expect.objectContaining({
        report: expect.objectContaining({ id: 'b' }),
      })
    );
  });

  it('has no picker for a single report', () => {
    mockList = { ...mockList, reports: [report('a', 'Only one')] };
    const { queryByTestId } = render(<CustomReportsScreen {...props} />);
    expect(queryByTestId('custom-report-picker')).toBeNull();
  });

  it('points to the web when there are no reports', () => {
    mockList = { ...mockList, reports: [] };
    const { getByTestId } = render(<CustomReportsScreen {...props} />);
    expect(getByTestId('custom-reports-empty')).toBeTruthy();
  });

  it('says so when the server is too old', () => {
    mockList = { ...mockList, reports: [], serverTooOld: true };
    const { getByTestId } = render(<CustomReportsScreen {...props} />);
    expect(getByTestId('custom-reports-too-old')).toBeTruthy();
  });

  it('shows a failure, not an empty state, when the list will not load', () => {
    mockList = { ...mockList, reports: [], isError: true };
    const { getByTestId, queryByTestId } = render(
      <CustomReportsScreen {...props} />
    );
    expect(getByTestId('custom-reports-error')).toBeTruthy();
    expect(queryByTestId('custom-reports-empty')).toBeNull();
  });

  it('says nothing was recorded when the window has no values', () => {
    mockRows = [];
    const { getByText, queryByTestId } = render(
      <CustomReportsScreen {...props} />
    );
    expect(queryByTestId('chart')).toBeNull();
    expect(
      getByText('Nothing recorded for this chart in this period.')
    ).toBeTruthy();
  });

  it('pins the shown report to the Dashboard and unpins it', () => {
    const { getByTestId } = render(<CustomReportsScreen {...props} />);
    fireEvent(getByTestId('custom-report-pin'), 'valueChange', true);
    expect(useAppPreferencesStore.getState().pinnedCustomReportIds).toEqual([
      'a',
    ]);
    fireEvent(getByTestId('custom-report-pin'), 'valueChange', false);
    expect(useAppPreferencesStore.getState().pinnedCustomReportIds).toEqual([]);
  });

  it('will not pin a fourth report', () => {
    mockList = {
      ...mockList,
      reports: [
        report('a', 'Weekly steps'),
        report('b', 'Mood vs sleep'),
        report('c', 'Calories'),
        report('d', 'Water'),
      ],
    };
    useAppPreferencesStore.setState({
      pinnedCustomReportIds: ['b', 'c', 'd'],
    });
    const { getByTestId } = render(<CustomReportsScreen {...props} />);
    expect(getByTestId('custom-report-pin').props.disabled).toBe(true);
  });

  it('does not count pins of reports that no longer exist', () => {
    useAppPreferencesStore.setState({
      pinnedCustomReportIds: ['x', 'y', 'z'],
    });
    const { getByTestId } = render(<CustomReportsScreen {...props} />);
    expect(getByTestId('custom-report-pin').props.disabled).toBe(false);
  });

  it('opens the editor for the shown report', () => {
    const { getByTestId } = render(<CustomReportsScreen {...props} />);
    fireEvent.press(getByTestId('custom-report-edit'));
    expect(mockNavigate).toHaveBeenCalledWith('CustomReportEdit', {
      reportId: 'a',
    });
  });

  it('opens the editor for a new report', () => {
    const { getByTestId } = render(<CustomReportsScreen {...props} />);
    fireEvent.press(getByTestId('custom-report-new'));
    expect(mockNavigate).toHaveBeenCalledWith('CustomReportEdit');
  });

  it('offers a new report when there are none yet', () => {
    mockList = { ...mockList, reports: [] };
    const { getByTestId, queryByTestId } = render(
      <CustomReportsScreen {...props} />
    );
    expect(queryByTestId('custom-report-edit')).toBeNull();
    fireEvent.press(getByTestId('custom-report-new'));
    expect(mockNavigate).toHaveBeenCalledWith('CustomReportEdit');
  });
});
