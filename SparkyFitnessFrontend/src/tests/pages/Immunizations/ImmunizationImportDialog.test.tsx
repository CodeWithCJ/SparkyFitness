import { fireEvent, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { renderWithClient } from '@/tests/test-utils';
import * as immunizationApi from '@/api/Immunizations/immunizationsApi';
import ImmunizationImportDialog from '@/pages/Immunizations/ImmunizationImportDialog';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock('@/api/Immunizations/immunizationsApi');
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({ timezone: 'UTC' }),
}));
jest.mock('@/hooks/use-toast', () => ({ toast: jest.fn() }));

const api = jest.mocked(immunizationApi);

const record = (over: Record<string, unknown> = {}) => ({
  vaccine_name: 'Influenza',
  administered_on: '2025-10-01',
  dose_number: null,
  lot_number: null,
  administered_by: 'Walgreens',
  site: null,
  already_recorded: false,
  ...over,
});

const renderDialog = (onOpenChange = jest.fn()) => {
  renderWithClient(
    <ImmunizationImportDialog open onOpenChange={onOpenChange} />
  );
  return onOpenChange;
};

const pick = (name = 'record.pdf', type = 'application/pdf') =>
  fireEvent.change(screen.getByTestId('immunization-file'), {
    target: { files: [new File(['hello'], name, { type })] },
  });

beforeEach(() => jest.clearAllMocks());

describe('ImmunizationImportDialog', () => {
  it('scans the chosen file and lists the vaccines found', async () => {
    api.scanImmunizations.mockResolvedValue({
      records: [record(), record({ vaccine_name: 'Tdap' })],
    });
    renderDialog();
    pick();
    expect(await screen.findByDisplayValue('Tdap')).toBeInTheDocument();
    expect(api.scanImmunizations).toHaveBeenCalledWith(
      'aGVsbG8=',
      'application/pdf'
    );
    expect(screen.getByText('Save 2 immunizations')).toBeInTheDocument();
  });

  it('starts a vaccine already recorded that day unchecked and saves only the checked ones', async () => {
    api.scanImmunizations.mockResolvedValue({
      records: [
        record({ already_recorded: true }),
        record({ vaccine_name: 'Tdap', administered_on: '2026-05-04' }),
      ],
    });
    api.importImmunizations.mockResolvedValue({ created: 1 });
    const onOpenChange = renderDialog();
    pick();
    expect(await screen.findByText('Already recorded')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Save 1 immunization'));
    await waitFor(() => expect(api.importImmunizations).toHaveBeenCalled());
    expect(api.importImmunizations.mock.calls[0]?.[0]).toEqual({
      records: [
        {
          vaccine_name: 'Tdap',
          administered_on: '2026-05-04',
          dose_number: null,
          lot_number: null,
          administered_by: 'Walgreens',
          site: null,
        },
      ],
    });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('shows a scan failure inline and keeps the file picker', async () => {
    api.scanImmunizations.mockRejectedValue(new Error('No AI service'));
    renderDialog();
    pick();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not read that record. No AI service'
    );
    expect(screen.getByText('Choose a PDF or photo')).toBeInTheDocument();
  });

  it('refuses a photo over the size limit without reading it', async () => {
    renderDialog();
    const big = new File([new Uint8Array(7 * 1024 * 1024)], 'big.jpg', {
      type: 'image/jpeg',
    });
    fireEvent.change(screen.getByTestId('immunization-file'), {
      target: { files: [big] },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'too large to read'
    );
    expect(api.scanImmunizations).not.toHaveBeenCalled();
  });

  it('saves a corrected name and date', async () => {
    api.scanImmunizations.mockResolvedValue({ records: [record()] });
    api.importImmunizations.mockResolvedValue({ created: 1 });
    renderDialog();
    pick();
    fireEvent.change(await screen.findByLabelText(/^Vaccine name for/), {
      target: { value: ' Vaxigrip ' },
    });
    fireEvent.change(screen.getByLabelText(/^Date given for/), {
      target: { value: '2025-10-07' },
    });
    fireEvent.click(screen.getByText('Save 1 immunization'));
    await waitFor(() => expect(api.importImmunizations).toHaveBeenCalled());
    expect(api.importImmunizations.mock.calls[0]?.[0].records[0]).toMatchObject(
      { vaccine_name: 'Vaxigrip', administered_on: '2025-10-07' }
    );
  });

  it('keeps the review as it was sent while it saves', async () => {
    api.scanImmunizations.mockResolvedValue({ records: [record()] });
    api.importImmunizations.mockReturnValue(new Promise(() => {}));
    renderDialog();
    pick();
    fireEvent.click(await screen.findByText('Save 1 immunization'));
    await waitFor(() =>
      expect(screen.getByLabelText(/^Vaccine name for/)).toBeDisabled()
    );
    expect(screen.getByLabelText(/^Date given for/)).toBeDisabled();
    expect(screen.getByRole('checkbox')).toBeDisabled();
  });

  it('frees the review again when the save fails', async () => {
    api.scanImmunizations.mockResolvedValue({ records: [record()] });
    api.importImmunizations.mockRejectedValue(new Error('offline'));
    renderDialog();
    pick();
    fireEvent.change(await screen.findByLabelText(/^Vaccine name for/), {
      target: { value: 'Vaxigrip' },
    });
    fireEvent.click(screen.getByText('Save 1 immunization'));
    await waitFor(() => expect(api.importImmunizations).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByLabelText(/^Vaccine name for/)).toBeEnabled()
    );
    expect(screen.getByLabelText(/^Vaccine name for/)).toHaveValue('Vaxigrip');
    expect(screen.getByLabelText(/^Date given for/)).toBeEnabled();
    expect(screen.getByRole('checkbox')).toBeEnabled();
  });

  it('starts marked vaccines unchecked and says why', async () => {
    api.scanImmunizations.mockResolvedValue({
      records: [
        record({ review_reasons: ['hard_to_read', 'out_of_order'] }),
        record({ vaccine_name: 'Tdap' }),
      ],
    });
    renderDialog();
    pick();
    expect(await screen.findByText(/^Hard to read/)).toBeInTheDocument();
    expect(screen.getByText(/out of order/)).toBeInTheDocument();
    expect(screen.getByText('Save 1 immunization')).toBeEnabled();
  });

  it('asks for a date before it saves a vaccine that has none', async () => {
    api.scanImmunizations.mockResolvedValue({
      records: [record({ administered_on: null })],
    });
    renderDialog();
    pick();
    expect(await screen.findByText('No date could be read.')).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox'));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Enter the date it was given.'
    );
    expect(screen.getByText('Save 1 immunization')).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/^Date given for/), {
      target: { value: '2025-10-07' },
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('Save 1 immunization')).toBeEnabled();
  });

  it('says when only the text of the PDF was read', async () => {
    api.scanImmunizations.mockResolvedValue({
      records: [record()],
      text_only: true,
    });
    renderDialog();
    pick();
    expect(await screen.findByRole('status')).toHaveTextContent(
      /Only the text of this PDF/
    );
  });
});
