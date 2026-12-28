import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import Toast from 'react-native-toast-message';
import type { CustomReportResponse } from '@workspace/shared';

import CustomReportEditScreen from '../../src/screens/CustomReportEditScreen';
import { initializeI18n } from '../../src/localization/i18n';
import { ApiError } from '../../src/services/api/errors';
import {
  useAppPreferencesStore,
  __resetAppPreferencesStoreForTests,
} from '../../src/stores/appPreferencesStore';

interface ListState {
  reports: CustomReportResponse[];
  isLoading: boolean;
}
const MED = '46741981-1314-482b-9ef2-222bce625d5c';
let mockMedications: { id: string; name: string; display_name: null }[] = [];
const CATEGORY = '7b0f3c52-1d3e-4c1f-8a51-5a1a53c0a111';
const mockHidden = new Set<string>();
const mockCategories = [
  {
    id: CATEGORY,
    name: 'Peak flow',
    display_name: null,
    measurement_type: 'L/min',
    frequency: 'Daily',
    data_type: 'numeric',
  },
];
let mockList: ListState;
const mockSave = jest.fn();
const mockRemove = jest.fn();
let mockAddMetric = 'weight';
const mockSelects: Record<string, (value: never) => void> = {};

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-native-toast-message', () => ({ show: jest.fn() }));
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));
jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSHeadersActive: () => false,
}));
jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({
    isEnabled: () => true,
    hiddenCustomCategories: mockHidden,
  }),
}));
jest.mock('../../src/hooks/useCustomMeasurements', () => ({
  useCustomCategories: () => ({ data: mockCategories }),
}));
jest.mock('../../src/hooks/useMedications', () => ({
  useMedications: () => ({ data: mockMedications }),
}));
jest.mock('../../src/hooks/useCustomReports', () => ({
  useCustomReportList: () => mockList,
  useSaveCustomReport: () => ({ mutateAsync: mockSave, isPending: false }),
  useDeleteCustomReport: () => ({ mutateAsync: mockRemove, isPending: false }),
}));
jest.mock('../../src/components/FormScreenChrome', () => {
  const { Pressable, Text } = jest.requireActual('react-native');
  return {
    FooterSaveBar: ({ onPress }: { onPress: () => void }) => (
      <Pressable accessibilityLabel="save-bar" onPress={onPress}>
        <Text>save</Text>
      </Pressable>
    ),
  };
});
jest.mock('../../src/components/BottomSheetPicker', () => {
  const { Pressable, Text } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: ({
      title,
      value,
      renderTrigger,
      onSelect,
    }: {
      title: string;
      value: string;
      renderTrigger?: (p: { onPress: () => void }) => React.ReactNode;
      onSelect: (value: never) => void;
    }) => {
      mockSelects[title] = onSelect;
      if (renderTrigger) {
        return renderTrigger({
          onPress: () => onSelect(mockAddMetric as never),
        });
      }
      return (
        <Pressable accessibilityLabel={`picker-${title}`}>
          <Text>{value}</Text>
        </Pressable>
      );
    },
  };
});

const series = (id: string, metric: 'weight' | 'mood' = 'weight') => ({
  id,
  label: id === 'weight' ? 'Weight' : 'Mood',
  source: { kind: 'metric' as const, metric },
  axis: 'left' as const,
  chart: 'line' as const,
  color: 0,
  smoothing: 'none' as const,
});

const report: CustomReportResponse = {
  id: '8f0e5f8e-6a0a-4a3f-9d52-1c0f2f6a1b11',
  name: 'Weight',
  config: {
    version: 1,
    bucket: 'day',
    series: [series('weight')],
    placements: ['nutrition'],
  },
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
};

const goBack = jest.fn();
const navigation = { goBack, navigate: jest.fn() } as never;
const renderScreen = (reportId?: string) =>
  render(
    <CustomReportEditScreen
      navigation={navigation}
      route={{ params: reportId ? { reportId } : {} } as never}
    />
  );

beforeAll(async () => {
  await initializeI18n('en');
});

beforeEach(() => {
  jest.clearAllMocks();
  __resetAppPreferencesStoreForTests();
  mockList = { reports: [report], isLoading: false };
  mockAddMetric = 'weight';
  mockMedications = [];
  mockSave.mockResolvedValue(report);
  mockRemove.mockResolvedValue(undefined);
});

describe('CustomReportEditScreen: new report', () => {
  it("adds one of the person's own measurements, and says when the server is too old for it", async () => {
    mockSave.mockRejectedValueOnce(
      new ApiError(
        'bad',
        400,
        JSON.stringify({ error: 'Invalid request body' })
      )
    );
    mockAddMetric = `category:${CATEGORY}`;
    const screen = renderScreen();
    fireEvent.changeText(screen.getByTestId('custom-report-name'), 'Lungs');
    fireEvent.press(screen.getByTestId('custom-report-add-metric'));
    fireEvent.press(screen.getByLabelText('save-bar'));
    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1));
    expect(mockSave.mock.calls[0][0].body.config.series[0]).toMatchObject({
      id: 'peak_flow',
      label: 'Peak flow',
      source: { kind: 'category', categoryId: CATEGORY },
    });
    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          text2:
            'Your server does not know something in this report. Update it and try again.',
        })
      )
    );
  });

  it('saves a name, the bucket and an added metric', async () => {
    const screen = renderScreen();
    fireEvent.changeText(screen.getByTestId('custom-report-name'), ' Mine ');
    fireEvent.press(screen.getByTestId('custom-report-add-metric'));
    expect(screen.getByTestId('custom-report-series-0')).toBeTruthy();
    fireEvent.press(screen.getByText('Week'));
    fireEvent.press(screen.getByLabelText('save-bar'));

    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1));
    const call = mockSave.mock.calls[0][0];
    expect(call.id).toBeUndefined();
    expect(call.body.name).toBe('Mine');
    expect(call.body.config).toMatchObject({
      version: 1,
      bucket: 'week',
      series: [
        {
          id: 'weight',
          label: 'Weight',
          source: { kind: 'metric', metric: 'weight' },
        },
      ],
    });
    expect(goBack).toHaveBeenCalled();
  });

  it('does not save without a name or a series', async () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByLabelText('save-bar'));
    await waitFor(() => expect(Toast.show).toHaveBeenCalled());
    expect(mockSave).not.toHaveBeenCalled();
    expect(goBack).not.toHaveBeenCalled();
  });

  it('puts a metric with another unit on the right axis', async () => {
    const screen = renderScreen();
    fireEvent.changeText(screen.getByTestId('custom-report-name'), 'Two');
    fireEvent.press(screen.getByTestId('custom-report-add-metric'));
    mockAddMetric = 'mood';
    fireEvent.press(screen.getByTestId('custom-report-add-metric'));
    fireEvent.press(screen.getByLabelText('save-bar'));
    await waitFor(() => expect(mockSave).toHaveBeenCalled());
    const saved = mockSave.mock.calls[0][0].body.config.series;
    expect(saved.map((s: { axis: string }) => s.axis)).toEqual([
      'left',
      'right',
    ]);
    expect(saved[1].color).toBe(1);
  });

  it('checks a formula as it is typed and blocks saving a broken one', async () => {
    const screen = renderScreen();
    fireEvent.changeText(screen.getByTestId('custom-report-name'), 'Ratio');
    fireEvent.press(screen.getByTestId('custom-report-add-metric'));
    fireEvent.press(screen.getByTestId('custom-report-add-formula'));
    fireEvent.changeText(
      screen.getByTestId('custom-report-series-formula-1'),
      'weight / ('
    );
    fireEvent.press(screen.getByLabelText('save-bar'));
    await waitFor(() => expect(Toast.show).toHaveBeenCalled());
    expect(mockSave).not.toHaveBeenCalled();

    fireEvent.changeText(
      screen.getByTestId('custom-report-series-formula-1'),
      'weight * 2'
    );
    fireEvent.press(screen.getByLabelText('save-bar'));
    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1));
  });

  it('stops offering Add at six series', () => {
    const screen = renderScreen();
    for (let i = 0; i < 6; i += 1) {
      fireEvent.press(screen.getByTestId('custom-report-add-metric'));
    }
    expect(screen.queryByTestId('custom-report-add-metric')).toBeNull();
    expect(screen.getByText('A report can have up to 6 series.')).toBeTruthy();
  });

  it('removes a series but never the last one', () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByTestId('custom-report-add-metric'));
    expect(screen.queryByTestId('custom-report-series-remove-0')).toBeNull();
    fireEvent.press(screen.getByTestId('custom-report-add-metric'));
    fireEvent.press(screen.getByTestId('custom-report-series-remove-0'));
    expect(screen.queryByTestId('custom-report-series-1')).toBeNull();
    expect(screen.getByTestId('custom-report-series-0')).toBeTruthy();
  });
});

describe('CustomReportEditScreen: editing', () => {
  it('seeds from the report and sends back what it does not show', async () => {
    const screen = renderScreen(report.id);
    expect(screen.getByTestId('custom-report-name').props.value).toBe('Weight');
    fireEvent(
      screen.getByTestId('custom-report-series-trend-0'),
      'valueChange',
      true
    );
    act(() => mockSelects['Drawn as']('bar' as never));
    fireEvent.press(screen.getByLabelText('save-bar'));

    await waitFor(() => expect(mockSave).toHaveBeenCalled());
    const call = mockSave.mock.calls[0][0];
    expect(call.id).toBe(report.id);
    expect(call.body.config.placements).toEqual(['nutrition']);
    expect(call.body.config.series[0]).toMatchObject({
      id: 'weight',
      chart: 'bar',
      trend: true,
    });
  });

  it('keeps the series id when its metric changes', async () => {
    const screen = renderScreen(report.id);
    act(() => mockSelects['Metric']('mood' as never));
    fireEvent.press(screen.getByLabelText('save-bar'));
    await waitFor(() => expect(mockSave).toHaveBeenCalled());
    expect(mockSave.mock.calls[0][0].body.config.series[0]).toMatchObject({
      id: 'weight',
      label: 'Mood',
      source: { kind: 'metric', metric: 'mood' },
    });
  });

  it('saves a moving average with its window', async () => {
    const screen = renderScreen(report.id);
    expect(screen.queryByTestId('custom-report-series-window-0')).toBeNull();
    act(() => mockSelects['Smoothing']('sma' as never));
    fireEvent.changeText(
      screen.getByTestId('custom-report-series-window-0'),
      '14'
    );
    fireEvent.press(screen.getByLabelText('save-bar'));
    await waitFor(() => expect(mockSave).toHaveBeenCalled());
    expect(mockSave.mock.calls[0][0].body.config.series[0]).toMatchObject({
      smoothing: 'sma',
      smoothingWindow: 14,
    });
  });

  it('leaves a blank window to the default and refuses one out of range', async () => {
    const screen = renderScreen(report.id);
    act(() => mockSelects['Smoothing']('sma' as never));
    fireEvent.press(screen.getByLabelText('save-bar'));
    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1));
    expect(
      mockSave.mock.calls[0][0].body.config.series[0].smoothingWindow
    ).toBeUndefined();

    fireEvent.changeText(
      screen.getByTestId('custom-report-series-window-0'),
      '1'
    );
    fireEvent.press(screen.getByLabelText('save-bar'));
    await waitFor(() => expect(Toast.show).toHaveBeenCalled());
    expect(mockSave).toHaveBeenCalledTimes(1);
  });

  it('saves a curve fit with its order', async () => {
    const screen = renderScreen(report.id);
    act(() => mockSelects['Smoothing']('polynomial' as never));
    act(() => mockSelects['Curve order'](4 as never));
    fireEvent.press(screen.getByLabelText('save-bar'));
    await waitFor(() => expect(mockSave).toHaveBeenCalled());
    expect(mockSave.mock.calls[0][0].body.config.series[0]).toMatchObject({
      smoothing: 'polynomial',
      polyOrder: 4,
    });
  });

  it('shows the server refusal and stays on the screen', async () => {
    mockSave.mockRejectedValue(
      new ApiError('conflict', 409, JSON.stringify({ error: 'Name taken' }))
    );
    const screen = renderScreen(report.id);
    fireEvent.press(screen.getByLabelText('save-bar'));
    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error', text2: 'Name taken' })
      )
    );
    expect(goBack).not.toHaveBeenCalled();
  });

  it('says so when the report no longer exists', () => {
    mockList = { reports: [], isLoading: false };
    const screen = renderScreen('gone');
    expect(screen.getByText('This report no longer exists.')).toBeTruthy();
  });

  it('deletes after confirming and unpins the report', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    useAppPreferencesStore.getState().setCustomReportPinned(report.id, true);
    const screen = renderScreen(report.id);
    fireEvent.press(screen.getByTestId('custom-report-delete'));
    expect(mockRemove).not.toHaveBeenCalled();

    const buttons = alert.mock.calls[0][2] ?? [];
    const destructive = buttons.find((b) => b.style === 'destructive');
    await act(async () => {
      destructive?.onPress?.();
    });

    expect(mockRemove).toHaveBeenCalledWith(report.id);
    expect(useAppPreferencesStore.getState().pinnedCustomReportIds).toEqual([]);
    expect(goBack).toHaveBeenCalled();
    alert.mockRestore();
  });

  it('has no delete for a new report', () => {
    const screen = renderScreen();
    expect(screen.queryByTestId('custom-report-delete')).toBeNull();
  });
});

describe('CustomReportEditScreen: medication marks', () => {
  beforeEach(() => {
    mockMedications = [{ id: MED, name: 'Lisinopril', display_name: null }];
  });
  const flip = (screen: ReturnType<typeof renderScreen>, on: boolean) =>
    fireEvent(
      screen.getByTestId(`custom-report-medication-${MED}`),
      'valueChange',
      on
    );
  const sentIds = () => mockSave.mock.calls[0][0].body.config.medicationIds;

  it('saves a chosen medication and says when the server is too old to keep it', async () => {
    const screen = renderScreen(report.id);
    flip(screen, true);
    fireEvent.press(screen.getByLabelText('save-bar'));
    await waitFor(() => expect(goBack).toHaveBeenCalled());
    expect(sentIds()).toEqual([MED]);
    // `report`, the mocked answer, has no medicationIds.
    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({
        text2: 'Update your server to mark medication changes.',
      })
    );
  });

  it('sends an empty list when the last one is switched off', async () => {
    const marked = {
      ...report,
      config: { ...report.config, medicationIds: [MED] },
    };
    mockList = { reports: [marked], isLoading: false };
    const screen = renderScreen(report.id);
    flip(screen, false);
    fireEvent.press(screen.getByLabelText('save-bar'));
    await waitFor(() => expect(mockSave).toHaveBeenCalled());
    expect(sentIds()).toEqual([]);
  });
});
