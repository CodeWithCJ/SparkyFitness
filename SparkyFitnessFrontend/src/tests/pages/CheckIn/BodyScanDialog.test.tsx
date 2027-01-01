import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import BodyScanDialog from '@/pages/CheckIn/BodyScanDialog';

const mockScan = jest.fn();
const mockSave = jest.fn();
let mockDayWeight: number | null = null;
let mockEnergyUnit = 'kcal';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en' },
    t: (key: string, arg?: unknown, vars?: Record<string, unknown>) => {
      const options = (typeof arg === 'object' ? arg : vars) as
        Record<string, unknown> | undefined;
      let text =
        typeof arg === 'string'
          ? arg
          : String(options?.['defaultValue_other'] ?? key);
      for (const [name, value] of Object.entries(options ?? {})) {
        text = text.replace(`{{${name}}}`, String(value));
      }
      return text;
    },
  }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    timezone: 'UTC',
    weightUnit: 'kg',
    energyUnit: mockEnergyUnit,
    formatDate: (date: string) => date,
  }),
}));
jest.mock('@/hooks/CheckIn/useCheckIn', () => ({
  useCheckInMeasurementsForDate: () => ({
    data: mockDayWeight === null ? null : { weight: mockDayWeight },
    isPending: false,
  }),
  useExistingCustomMeasurements: () => ({ data: [], isPending: false }),
}));
jest.mock('@/hooks/CheckIn/useBodyCompositionScan', () => ({
  useScanBodyComposition: () => ({
    mutateAsync: mockScan,
    reset: jest.fn(),
    isPending: false,
  }),
  useImportBodyComposition: () => ({
    mutateAsync: mockSave,
    isPending: false,
  }),
}));
jest.mock('@/utils/documentFile', () => ({
  ...jest.requireActual('@/utils/documentFile'),
  readFileAsBase64: jest.fn().mockResolvedValue('abc'),
}));

const scanned = (alternative: string | null = null) => ({
  scan: {
    test_date: '2025-05-02',
    alternative_date: alternative,
    mass_unit: 'kg',
    values: { weight: 80, bmr: 1700 },
  },
  page_image: null,
});

const pick = async () => {
  render(
    <MemoryRouter>
      <BodyScanDialog
        onClose={jest.fn()}
        categories={[]}
        selectedDate="2025-06-01"
      />
    </MemoryRouter>
  );
  fireEvent.change(screen.getByTestId('body-scan-file'), {
    target: {
      files: [new File(['x'], 'sheet.png', { type: 'image/png' })],
    },
  });
  await screen.findByText('Check the values');
};

beforeEach(() => {
  jest.clearAllMocks();
  mockDayWeight = null;
  mockEnergyUnit = 'kcal';
  mockScan.mockResolvedValue(scanned());
  mockSave.mockResolvedValue({ saved: [], kept: [] });
});

it('saves the reviewed values on the date of the sheet', async () => {
  await pick();
  fireEvent.click(screen.getByRole('button', { name: 'Save 2 measurements' }));
  await waitFor(() =>
    expect(mockSave).toHaveBeenCalledWith({
      entry_date: '2025-05-02',
      items: [
        { field: 'weight', value: 80, replace: false },
        { field: 'bmr', value: 1700, replace: false },
      ],
    })
  );
});

it('leaves a value the day already has switched off', async () => {
  mockDayWeight = 75;
  await pick();
  expect(screen.getByText(/You already logged 75 kg/)).toBeInTheDocument();
  expect(screen.getByLabelText('Include Weight')).not.toBeChecked();
});

it('waits for a choice when the date can be read two ways', async () => {
  mockScan.mockResolvedValue(scanned('2025-02-05'));
  await pick();
  const save = screen.getByRole('button', { name: 'Save 2 measurements' });
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: '2025-02-05' }));
  expect(save).toBeEnabled();
});

it('saves a value under a name typed in the picker', async () => {
  mockScan.mockResolvedValue({
    scan: {
      test_date: '2025-05-02',
      alternative_date: null,
      mass_unit: 'kg',
      values: { skeletal_muscle_mass: 40 },
    },
    page_image: null,
  });
  await pick();
  fireEvent.click(
    screen.getByRole('button', { name: 'Save Skeletal muscle mass to' })
  );
  fireEvent.change(screen.getByLabelText('Search, or type a new name'), {
    target: { value: 'Muscle' },
  });
  fireEvent.click(screen.getByRole('button', { name: /Create "Muscle"/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Save 1 measurements' }));
  await waitFor(() =>
    expect(mockSave).toHaveBeenCalledWith({
      entry_date: '2025-05-02',
      items: [
        {
          field: 'skeletal_muscle_mass',
          value: 40,
          replace: false,
          destination: { name: 'Muscle' },
        },
      ],
    })
  );
});

it('keeps ticks across a date change, except a replacement', async () => {
  mockDayWeight = 75;
  await pick();
  const weight = screen.getByLabelText('Include Weight');
  const bmr = screen.getByLabelText('Include BMR');
  fireEvent.click(screen.getByRole('button', { name: 'Select none' }));
  fireEvent.click(weight);
  expect(weight).toBeChecked();
  fireEvent.change(screen.getByLabelText('Date of test'), {
    target: { value: '2025-05-03' },
  });
  expect(weight).not.toBeChecked();
  expect(bmr).not.toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'Select all' }));
  expect(bmr).toBeChecked();
  expect(weight).not.toBeChecked();
});

it('shows BMR in kJ and saves it in kcal', async () => {
  mockEnergyUnit = 'kJ';
  await pick();
  expect(screen.getByLabelText('Value for BMR')).toHaveValue('7113');
  fireEvent.click(screen.getByRole('button', { name: 'Save 2 measurements' }));
  await waitFor(() =>
    expect(mockSave).toHaveBeenCalledWith(
      expect.objectContaining({
        items: expect.arrayContaining([
          { field: 'bmr', value: 1700, replace: false },
        ]),
      })
    )
  );
});

it('ignores archived custom categories and omits them from the destination picker', async () => {
  mockScan.mockResolvedValue({
    scan: {
      test_date: '2025-05-02',
      alternative_date: null,
      mass_unit: 'kg',
      values: { skeletal_muscle_mass: 40 },
    },
    page_image: null,
  });
  render(
    <MemoryRouter>
      <BodyScanDialog
        onClose={jest.fn()}
        categories={[
          {
            id: 'hidden-smm',
            name: 'skeletal_muscle_mass',
            display_name: 'Hidden Muscle',
            measurement_type: 'kg',
            data_type: 'numeric',
            frequency: 'Daily',
            is_archived: true,
          } as never,
          {
            id: 'active-mass',
            name: 'Active Mass',
            display_name: 'Active Mass',
            measurement_type: 'kg',
            data_type: 'numeric',
            frequency: 'Daily',
            is_archived: false,
          } as never,
        ]}
        selectedDate="2025-06-01"
      />
    </MemoryRouter>
  );
  fireEvent.change(screen.getByTestId('body-scan-file'), {
    target: {
      files: [new File(['x'], 'sheet.png', { type: 'image/png' })],
    },
  });
  await screen.findByText('Check the values');
  const destBtn = screen.getByRole('button', {
    name: 'Save Skeletal muscle mass to',
  });
  expect(destBtn).toHaveTextContent('New: Skeletal Muscle Mass');
  fireEvent.click(destBtn);
  expect(screen.getByText('Active Mass')).toBeInTheDocument();
  expect(screen.queryByText('Hidden Muscle')).not.toBeInTheDocument();
});
