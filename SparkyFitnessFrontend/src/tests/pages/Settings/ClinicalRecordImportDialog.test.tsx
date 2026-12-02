import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ClinicalRecordImportDialog from '@/pages/Settings/ClinicalRecordImportDialog';
import * as clinicalRecordsApi from '@/api/ClinicalRecords/clinicalRecordsApi';
import type { ClinicalImportPreviewResponse } from '@/api/ClinicalRecords/clinicalRecordsApi';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock('@/hooks/Settings/useWebFeatures', () => ({
  useWebFeatures: () => ({
    isShown: () => true,
    isEnabled: () => true,
  }),
}));
jest.mock('@/api/ClinicalRecords/clinicalRecordsApi');
jest.mock('@/hooks/use-toast', () => ({ toast: jest.fn() }));

const api = jest.mocked(clinicalRecordsApi);

const renderWithQueryClient = (ui: React.ReactElement) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>
  );
};

describe('ClinicalRecordImportDialog', () => {
  const previewData: ClinicalImportPreviewResponse = {
    vitalsCount: 1,
    labsCount: 1,
    sourceDocuments: ['DOC0001.XML'],
    vitals: [
      {
        kind: 'systolic',
        sparkyType: 'blood_pressure_systolic',
        value: 122,
        unit: 'mmHg',
        rawDate: '20261127',
        isoDate: '2026-11-27',
        recordedAt: '2026-11-27T10:00:00Z',
      },
    ],
    labs: [
      {
        markerName: 'Glucose',
        loinc: '2345-7',
        entryDate: '2026-11-27',
        recordedAt: '2026-11-27T10:00:00Z',
        valueNumeric: 92,
        unit: 'mg/dL',
        refRangeLow: 70,
        refRangeHigh: 99,
      },
    ],
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders file upload prompt when open', () => {
    renderWithQueryClient(
      <ClinicalRecordImportDialog open={true} onOpenChange={jest.fn()} />
    );
    expect(screen.getByText(/Choose File/i)).toBeInTheDocument();
  });

  it('previews vitals and labs upon file selection', async () => {
    api.previewClinicalRecords.mockResolvedValueOnce(previewData);

    renderWithQueryClient(
      <ClinicalRecordImportDialog open={true} onOpenChange={jest.fn()} />
    );

    const input = document.querySelector(
      'input[type="file"]'
    ) as HTMLInputElement;
    const file = new File(['<xml></xml>'], 'DOC0001.XML', { type: 'text/xml' });

    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText(/document\(s\) detected/i)).toBeInTheDocument();
      expect(screen.getByText('122')).toBeInTheDocument();
    });
  });

  it('imports selected vitals and labs', async () => {
    api.previewClinicalRecords.mockResolvedValueOnce(previewData);
    api.executeClinicalImport.mockResolvedValueOnce({
      vitalsImported: 1,
      vitalsSkipped: 0,
      labsImported: 1,
      labsSkipped: 0,
      errors: [],
    });

    const onImportComplete = jest.fn();
    const onOpenChange = jest.fn();

    renderWithQueryClient(
      <ClinicalRecordImportDialog
        open={true}
        onOpenChange={onOpenChange}
        onImportComplete={onImportComplete}
      />
    );

    const input = document.querySelector(
      'input[type="file"]'
    ) as HTMLInputElement;
    const file = new File(['<xml></xml>'], 'DOC0001.XML', { type: 'text/xml' });

    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText(/Import 2 Records/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText(/Import 2 Records/i));

    await waitFor(() => {
      expect(api.executeClinicalImport).toHaveBeenCalledWith({
        clientRequestId: expect.any(String),
        vitals: previewData.vitals,
        labs: previewData.labs,
        immunizations: [],
      });
      expect(onImportComplete).toHaveBeenCalled();
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });

  it('filters out non-numeric labs when sending import payload', async () => {
    const previewWithQualitative: ClinicalImportPreviewResponse = {
      ...previewData,
      labsCount: 2,
      labs: [
        previewData.labs[0]!,
        {
          markerName: 'COVID-19 Rapid',
          entryDate: '2026-11-27',
          recordedAt: '2026-11-27T10:00:00Z',
          valueText: 'Negative',
        },
      ],
    };

    api.previewClinicalRecords.mockResolvedValueOnce(previewWithQualitative);
    api.executeClinicalImport.mockResolvedValueOnce({
      vitalsImported: 1,
      vitalsSkipped: 0,
      labsImported: 1,
      labsSkipped: 1,
      errors: [],
    });

    renderWithQueryClient(
      <ClinicalRecordImportDialog open={true} onOpenChange={jest.fn()} />
    );

    const input = document.querySelector(
      'input[type="file"]'
    ) as HTMLInputElement;
    const file = new File(['<xml></xml>'], 'DOC0001.XML', { type: 'text/xml' });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText(/Import 2 Records/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText(/Import 2 Records/i));

    await waitFor(() => {
      expect(api.executeClinicalImport).toHaveBeenCalledWith({
        clientRequestId: expect.any(String),
        vitals: previewData.vitals,
        labs: [previewData.labs[0]],
        immunizations: [],
      });
    });
  });

  it('imports vaccines found in the document', async () => {
    const vaccine = {
      vaccineName: 'Influenza',
      vaccineCode: '141',
      administeredOn: '2026-10-01',
      doseNumber: 1,
    };
    api.previewClinicalRecords.mockResolvedValueOnce({
      ...previewData,
      immunizationsCount: 1,
      immunizations: [vaccine],
    });
    api.executeClinicalImport.mockResolvedValueOnce({
      vitalsImported: 1,
      vitalsSkipped: 0,
      labsImported: 1,
      labsSkipped: 0,
      immunizationsImported: 1,
      immunizationsSkipped: 0,
      errors: [],
    });

    renderWithQueryClient(
      <ClinicalRecordImportDialog open={true} onOpenChange={jest.fn()} />
    );

    const input = document.querySelector(
      'input[type="file"]'
    ) as HTMLInputElement;
    const file = new File(['<xml></xml>'], 'DOC0001.XML', { type: 'text/xml' });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText(/Import 3 Records/i)).toBeInTheDocument();
    });
    expect(screen.getByText('Immunizations (1)')).toBeInTheDocument();

    fireEvent.click(screen.getByText(/Import 3 Records/i));

    await waitFor(() => {
      expect(api.executeClinicalImport).toHaveBeenCalledWith({
        clientRequestId: expect.any(String),
        vitals: previewData.vitals,
        labs: previewData.labs,
        immunizations: [vaccine],
      });
    });
  });
});
