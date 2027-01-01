import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import { ApiError } from '../../src/services/api/errors';
import { getActiveServerConfigId } from '../../src/services/storage';
import { initializeI18n } from '../../src/localization/i18n';
import { waitingRows } from '../../src/offline/wellnessQueue';
import { pressAction } from './helpers/nativeHeaderTestUtils';
import BodyCompositionScanScreen from '../../src/screens/BodyCompositionScanScreen';
import { customOpsInStoredUnit } from '../../src/utils/customWeightUnits';
import { pickLabReportPdf } from '../../src/services/labReportPicker';

const mockScan = jest.fn();
const mockSave = jest.fn();
let mockDayWeight: number | null = null;
let mockCategories: object[] = [];
let mockCustom: object[] = [];

jest.mock('../../src/services/labReportPicker', () => ({
  pickLabReportPdf: jest.fn(),
  pickLabReportFromLibrary: jest.fn(),
  pickLabReportFromCamera: jest.fn(),
}));
jest.mock('../../src/hooks/useBodyCompositionScan', () => ({
  useScanBodyComposition: () => ({
    mutateAsync: mockScan,
    reset: jest.fn(),
    isPending: false,
    isError: false,
    error: null,
  }),
  useImportBodyComposition: () => ({
    mutateAsync: mockSave,
    isPending: false,
  }),
}));
jest.mock('../../src/hooks/useMeasurements', () => ({
  useMeasurements: () => ({
    measurements:
      mockDayWeight === null ? undefined : { weight: mockDayWeight },
    isLoading: false,
  }),
}));
jest.mock('../../src/hooks/useCustomMeasurements', () => ({
  useCustomCategories: () => ({ data: mockCategories, isLoading: false }),
  useCustomMeasurementsByDate: () => ({ data: mockCustom, isLoading: false }),
}));
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({ preferences: { default_weight_unit: 'kg' } }),
}));
let mockNativeHeader = false;
jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSHeadersActive: () => mockNativeHeader,
  useNativeIOSTabsActive: () => mockNativeHeader,
}));
jest.mock('../../src/hooks/serverOnScreen', () => ({
  serverOnScreen: () => ({ id: 'server-a' }),
}));
jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({}),
}));
jest.mock('../../src/offline/wellnessQueue', () => ({
  CHECK_IN_UPSERT: 'check_in',
  CUSTOM_MEASUREMENT_SET: 'custom',
  waitingRows: jest.fn(async () => []),
}));
jest.mock('../../src/services/storage', () => ({
  ...jest.requireActual('../../src/services/storage'),
  getActiveServerConfigId: jest.fn(async () => 'server-a'),
}));
jest.mock('../../src/offline/syncEngine', () => ({
  drainOutbox: jest.fn(async () => ({ synced: 0, remaining: 1 })),
}));
jest.mock('react-native-toast-message', () => ({
  __esModule: true,
  default: { show: jest.fn(), hide: jest.fn() },
}));
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
}));
jest.mock('../../src/components/CalendarSheet', () => () => null);

const mockNavigation = {
  goBack: jest.fn(),
  navigate: jest.fn(),
  setOptions: jest.fn(),
};

const open = async () => {
  const screen = render(
    <SafeAreaProvider
      initialMetrics={{
        insets: { top: 0, bottom: 0, left: 0, right: 0 },
        frame: { x: 0, y: 0, width: 390, height: 800 },
      }}
    >
      <BodyCompositionScanScreen
        navigation={mockNavigation as never}
        route={{ params: { date: '2025-06-01' } } as never}
      />
    </SafeAreaProvider>
  );
  fireEvent.press(screen.getByText('Choose a PDF'));
  await waitFor(() => screen.getByText('Sheet unit'));
  return screen;
};

describe('BodyCompositionScanScreen', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockNativeHeader = false;
    mockDayWeight = null;
    mockCategories = [];
    mockCustom = [];
    jest.mocked(pickLabReportPdf).mockResolvedValue({
      status: 'ok',
      document: 'abc',
      mimeType: 'application/pdf',
    });
    mockScan.mockResolvedValue({
      scan: {
        test_date: '2025-05-02',
        alternative_date: null,
        mass_unit: 'kg',
        values: { weight: 80 },
      },
      page_image: null,
    });
    mockSave.mockResolvedValue({ saved: ['weight'], kept: [] });
  });

  it('saves the reviewed values on the date of the sheet', async () => {
    const screen = await open();
    fireEvent.press(screen.getByText('Save 1 measurement'));
    await waitFor(() =>
      expect(mockSave).toHaveBeenCalledWith({
        body: {
          entry_date: '2025-05-02',
          items: [{ field: 'weight', value: 80, replace: false }],
        },
        serverConfig: { id: 'server-a' },
      })
    );
    expect(mockNavigation.goBack).toHaveBeenCalled();
  });

  it('saves from the native header', async () => {
    mockNativeHeader = true;
    const screen = await open();
    pressAction(screen, mockNavigation, 'Save');
    await waitFor(() => expect(mockSave).toHaveBeenCalled());
  });

  it('waits for a check-in of that day still to upload', async () => {
    jest
      .mocked(waitingRows)
      .mockResolvedValue([{ payload: { entryDate: '2025-05-02' } }] as never);
    const screen = await open();
    fireEvent.press(screen.getByText('Save 1 measurement'));
    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error' })
      )
    );
    expect(mockSave).not.toHaveBeenCalled();
    jest.mocked(waitingRows).mockResolvedValue([]);
  });

  it('saves nothing after a server switch', async () => {
    jest.mocked(getActiveServerConfigId).mockResolvedValueOnce('server-b');
    const screen = await open();
    fireEvent.press(screen.getByText('Save 1 measurement'));
    await waitFor(() => expect(getActiveServerConfigId).toHaveBeenCalled());
    expect(mockSave).not.toHaveBeenCalled();
  });

  it('shows the value being replaced beside a warning', async () => {
    mockCategories = [
      { id: 'smm', name: 'skeletal_muscle_mass', measurement_type: 'kg' },
    ];
    mockCustom = [{ category_id: 'smm', value: '30', source: 'manual' }];
    mockScan.mockResolvedValue({
      scan: {
        test_date: '2025-05-02',
        alternative_date: null,
        mass_unit: 'kg',
        values: { weight: 80, skeletal_muscle_mass: 90 },
      },
      page_image: null,
    });
    const screen = await open();
    expect(screen.getByText(/not less than the weight/)).toBeTruthy();
    expect(screen.getByText(/You already logged 30 kg/)).toBeTruthy();
  });

  it('leaves a value the day already has switched off', async () => {
    mockDayWeight = 75;
    const screen = await open();
    expect(screen.getByText(/You already logged 75 kg/)).toBeTruthy();
    expect(screen.getByLabelText('Include Weight').props.value).toBe(false);
  });

  it('ignores archived categories in the destination picker and surfaces server save errors', async () => {
    mockCategories = [
      {
        id: 'hidden-smm',
        name: 'skeletal_muscle_mass',
        display_name: 'Hidden Muscle',
        measurement_type: 'kg',
        is_archived: true,
      },
      {
        id: 'active-mass',
        name: 'Active Mass',
        display_name: 'Active Mass',
        measurement_type: 'kg',
        is_archived: false,
      },
    ];
    mockScan.mockResolvedValue({
      scan: {
        test_date: '2025-05-02',
        alternative_date: null,
        mass_unit: 'kg',
        values: { skeletal_muscle_mass: 40 },
      },
      page_image: null,
    });
    mockSave.mockRejectedValueOnce(
      new ApiError(
        'HTTP 400',
        400,
        JSON.stringify({
          error: 'The hidden custom measurement cannot take a daily number',
        })
      )
    );

    const screen = await open();
    const destBtn = screen.getByLabelText('Save Skeletal muscle mass to');
    expect(screen.getByText(/New: Skeletal Muscle Mass/)).toBeTruthy();
    fireEvent.press(destBtn);
    expect(screen.getByText('Active Mass')).toBeTruthy();
    expect(screen.queryByText('Hidden Muscle')).toBeNull();

    fireEvent.press(screen.getByText('Save 1 measurement'));
    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          text2: 'The hidden custom measurement cannot take a daily number',
        })
      )
    );
  });
});

describe('customOpsInStoredUnit', () => {
  const categories = [
    { id: 'a', measurement_type: 'kg', data_type: 'numeric' },
  ];
  const save = {
    kind: 'save' as const,
    categoryId: 'a',
    value: 100,
    source: 'manual',
    rowKey: 'r',
  };

  it('turns typed pounds back into kg, and leaves kg accounts alone', () => {
    expect(customOpsInStoredUnit([save], categories, 'lbs')).toEqual([
      { ...save, value: 45.359 },
    ]);
    expect(customOpsInStoredUnit([save], categories, 'kg')).toEqual([save]);
  });

  it('converts using expectedUnit observed at input time even if category refreshed mid-edit', () => {
    // Category refreshed from kg -> lb while form stayed open: op was typed as lbs for kg.
    const refreshedToLb = [
      { id: 'a', measurement_type: 'lb', data_type: 'numeric' },
    ];
    expect(
      customOpsInStoredUnit(
        [{ ...save, value: 135, expectedUnit: 'kg' }],
        refreshedToLb,
        'lbs'
      )
    ).toEqual([{ ...save, value: 61.235, expectedUnit: 'kg' }]);

    // Category refreshed from lb -> kg while form stayed open: op was typed as literal lb.
    const refreshedToKg = [
      { id: 'a', measurement_type: 'kg', data_type: 'numeric' },
    ];
    expect(
      customOpsInStoredUnit(
        [{ ...save, value: 135, expectedUnit: 'lb' }],
        refreshedToKg,
        'lbs'
      )
    ).toEqual([{ ...save, value: 135, expectedUnit: 'lb' }]);
  });
});
