import { act, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { renderWithClient } from '@/tests/test-utils';
import ClinicalRecordImportDialog from '@/pages/Settings/ClinicalRecordImportDialog';
import { toast } from '@/hooks/use-toast';
import * as clinicalRecordsApi from '@/api/ClinicalRecords/clinicalRecordsApi';
import type { ClinicalImportPreviewResponse } from '@/api/ClinicalRecords/clinicalRecordsApi';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
const mockHiddenFeatures = new Set<string>();
jest.mock('@/hooks/Settings/useWebFeatures', () => ({
  useWebFeatures: () => ({
    isShown: (key: string) => !mockHiddenFeatures.has(key),
    isEnabled: (key: string) => !mockHiddenFeatures.has(key),
  }),
}));
jest.mock('@/api/ClinicalRecords/clinicalRecordsApi');
jest.mock('@/hooks/use-toast', () => ({ toast: jest.fn() }));

const api = jest.mocked(clinicalRecordsApi);

const renderWithQueryClient = renderWithClient;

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
    mockHiddenFeatures.clear();
  });

  it('renders file upload prompt when open', () => {
    renderWithQueryClient(
      <ClinicalRecordImportDialog open={true} onOpenChange={jest.fn()} />
    );
    expect(screen.getByText(/Choose File/i)).toBeInTheDocument();
  });

  it('does not read a file into memory when preview rejects it', async () => {
    api.previewClinicalRecords.mockRejectedValueOnce(new Error('413'));
    renderWithQueryClient(
      <ClinicalRecordImportDialog open={true} onOpenChange={jest.fn()} />
    );
    const read = jest.fn().mockResolvedValue(new ArrayBuffer(0));
    const file = new File([], 'large.zip');
    Object.defineProperties(file, {
      size: { value: 21 * 1024 * 1024 },
      arrayBuffer: { value: read },
    });
    fireEvent.change(document.querySelector('input[type="file"]')!, {
      target: { files: [file] },
    });
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ description: '413' })
      )
    );
    expect(read).not.toHaveBeenCalled();
    expect(screen.getByText(/Choose File/i)).toBeEnabled();
  });

  it('discards a late file read after another file replaces it', async () => {
    api.previewClinicalRecords
      .mockResolvedValueOnce(previewData)
      .mockResolvedValueOnce({
        ...previewData,
        labs: [],
        labsCount: 0,
      });
    renderWithQueryClient(
      <ClinicalRecordImportDialog open={true} onOpenChange={jest.fn()} />
    );
    let finish!: (buffer: ArrayBuffer) => void;
    const pending = new Promise<ArrayBuffer>((resolve) => {
      finish = resolve;
    });
    const read = jest.fn(() => pending);
    const file = new File([], 'first.xml');
    Object.defineProperty(file, 'arrayBuffer', { value: read });
    const input = document.querySelector('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(read).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: /Processing/ })).toBeDisabled();
    fireEvent.change(input, {
      target: { files: [new File([], 'second.xml')] },
    });
    expect(await screen.findByText(/Import 1 Record/i)).toBeInTheDocument();
    await act(async () => {
      finish(new ArrayBuffer(1));
    });
    expect(screen.getByText(/Import 1 Record/i)).toBeInTheDocument();
    expect(screen.queryByText(/Import 2 Records/i)).not.toBeInTheDocument();
  });

  it('reuses the import key on retry and gives a fresh preview of the same file a new key', async () => {
    api.previewClinicalRecords.mockResolvedValue(previewData);
    api.executeClinicalImport.mockRejectedValue(new Error('Response lost'));
    const screenForFile = () =>
      renderWithQueryClient(
        <ClinicalRecordImportDialog open={true} onOpenChange={jest.fn()} />
      );
    const file = new File(['<xml></xml>'], 'DOC0001.XML', { type: 'text/xml' });
    // Exercise the secure-context path, where hashing the file used to
    // produce the same retry key every time.
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => new ArrayBuffer(3),
    });
    const original = Object.getOwnPropertyDescriptor(crypto, 'subtle');
    Object.defineProperty(crypto, 'subtle', {
      configurable: true,
      value: { digest: async () => new ArrayBuffer(32) },
    });
    try {
      const choose = async () => {
        fireEvent.change(document.querySelector('input[type="file"]')!, {
          target: { files: [file] },
        });
        return screen.findByText(/Import 2 Records/i);
      };
      const submit = async (button: HTMLElement, attempt: number) => {
        fireEvent.click(button);
        await waitFor(() =>
          expect(api.executeClinicalImport).toHaveBeenCalledTimes(attempt)
        );
        await waitFor(() => expect(button).toBeEnabled());
        return api.executeClinicalImport.mock.calls[attempt - 1]?.[0]
          .clientRequestId;
      };
      const first = screenForFile();
      const button = await choose();
      const key = await submit(button, 1);
      expect(key).toMatch(/^[a-f0-9-]{36}$/i);
      expect(await submit(button, 2)).toBe(key);
      first.unmount();
      screenForFile();
      const fresh = await submit(await choose(), 3);
      expect(fresh).toMatch(/^[a-f0-9-]{36}$/i);
      expect(fresh).not.toBe(key);
      for (const [payload] of api.executeClinicalImport.mock.calls) {
        expect(payload.labFileId).toBe('00000000-0000-4000-8000-000000000000');
      }
    } finally {
      if (original) Object.defineProperty(crypto, 'subtle', original);
      else Reflect.deleteProperty(crypto, 'subtle');
      api.executeClinicalImport.mockReset();
      api.previewClinicalRecords.mockReset();
    }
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

  it('counts vaccines in the summary when lab results are hidden', async () => {
    mockHiddenFeatures.add('labResults');
    api.previewClinicalRecords.mockResolvedValueOnce({
      ...previewData,
      immunizationsCount: 1,
      immunizations: [
        {
          vaccineName: 'Influenza',
          vaccineCode: '141',
          administeredOn: '2026-10-01',
          doseNumber: 1,
        },
      ],
    });
    renderWithQueryClient(
      <ClinicalRecordImportDialog open={true} onOpenChange={jest.fn()} />
    );
    const input = document.querySelector(
      'input[type="file"]'
    ) as HTMLInputElement;
    fireEvent.change(input, {
      target: {
        files: [new File(['<xml></xml>'], 'DOC0001.XML', { type: 'text/xml' })],
      },
    });
    expect(
      await screen.findByText('1 vitals · 1 vaccines')
    ).toBeInTheDocument();
  });

  it.each([
    [[], '1 vitals · 1 lab results · 1 vaccines'],
    [['immunizations'], '1 vitals · 1 lab results'],
  ])('summarises the counts with %j hidden', async (hidden, expected) => {
    hidden.forEach((key) => mockHiddenFeatures.add(key));
    api.previewClinicalRecords.mockResolvedValueOnce({
      ...previewData,
      immunizationsCount: 1,
      immunizations: [
        {
          vaccineName: 'Influenza',
          vaccineCode: '141',
          administeredOn: '2026-10-01',
          doseNumber: 1,
        },
      ],
    });
    renderWithQueryClient(
      <ClinicalRecordImportDialog open={true} onOpenChange={jest.fn()} />
    );
    const input = document.querySelector(
      'input[type="file"]'
    ) as HTMLInputElement;
    fireEvent.change(input, {
      target: {
        files: [new File(['<xml></xml>'], 'DOC0001.XML', { type: 'text/xml' })],
      },
    });
    expect(await screen.findByText(expected)).toBeInTheDocument();
  });

  it('reports future-dated vaccines as their own skip reason, not a duplicate', async () => {
    api.previewClinicalRecords.mockResolvedValueOnce({
      ...previewData,
      immunizationsCount: 1,
      immunizations: [
        {
          vaccineName: 'Influenza',
          vaccineCode: '141',
          administeredOn: '2999-10-01',
          doseNumber: 1,
        },
      ],
    });
    api.executeClinicalImport.mockResolvedValueOnce({
      vitalsImported: 1,
      vitalsSkipped: 0,
      labsImported: 1,
      labsSkipped: 0,
      immunizationsImported: 0,
      immunizationsSkipped: 0,
      immunizationsFutureSkipped: 1,
      errors: [],
    });
    renderWithQueryClient(
      <ClinicalRecordImportDialog open={true} onOpenChange={jest.fn()} />
    );
    const input = document.querySelector(
      'input[type="file"]'
    ) as HTMLInputElement;
    fireEvent.change(input, {
      target: {
        files: [new File(['<xml></xml>'], 'DOC0001.XML', { type: 'text/xml' })],
      },
    });
    fireEvent.click(await screen.findByText(/Import 3 Records/i));

    await waitFor(() => expect(toast).toHaveBeenCalled());
    const description = jest.mocked(toast).mock.calls[0]?.[0].description;
    expect(description).toContain('1 dated in the future');
    expect(description).not.toContain('duplicate');
  });
});
