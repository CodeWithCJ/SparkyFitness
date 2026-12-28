import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import BodyCompositionScanScreen from '../../src/screens/BodyCompositionScanScreen';
import { customOpsInStoredUnit } from '../../src/utils/customWeightUnits';
import { pickLabReportPdf } from '../../src/services/labReportPicker';

const mockScan = jest.fn();
const mockSave = jest.fn();
let mockDayWeight: number | null = null;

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
  useCustomCategories: () => ({ data: [], isLoading: false }),
  useCustomMeasurementsByDate: () => ({ data: [], isLoading: false }),
}));
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({ preferences: { default_weight_unit: 'kg' } }),
}));
jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSHeadersActive: () => false,
}));
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));
jest.mock('../../src/components/CalendarSheet', () => () => null);

const navigation = { goBack: jest.fn(), navigate: jest.fn() };

const open = async () => {
  const screen = render(
    <BodyCompositionScanScreen
      navigation={navigation as never}
      route={{ params: { date: '2025-06-01' } } as never}
    />
  );
  fireEvent.press(screen.getByText('Choose a PDF'));
  await waitFor(() => screen.getByText('Sheet unit'));
  return screen;
};

describe('BodyCompositionScanScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDayWeight = null;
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
        entry_date: '2025-05-02',
        items: [{ field: 'weight', value: 80, replace: false }],
      })
    );
    expect(navigation.goBack).toHaveBeenCalled();
  });

  it('leaves a value the day already has switched off', async () => {
    mockDayWeight = 75;
    const screen = await open();
    expect(screen.getByText(/You already logged 75 kg/)).toBeTruthy();
    expect(screen.getByLabelText('Include Weight').props.value).toBe(false);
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
});
