import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { BlsBulkImportDialog } from '@/pages/Settings/BlsBulkImportDialog';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

type StatusData = {
  import: {
    status: 'idle' | 'running' | 'completed' | 'failed';
    isRunning: boolean;
    imported: number;
    updated: number;
    processed: number;
    total: number;
    error?: string | null;
    lockHeld?: boolean;
  };
  catalog: {
    releaseId: string;
    displayName: string;
    version: string;
    foodCount: number;
    importedAt: string | null;
  } | null;
};

let mockData: StatusData;
const startImport = jest.fn();
const deleteCatalog = jest.fn();
jest.mock('@/hooks/Foods/useBls', () => ({
  useBlsStatusQuery: () => ({ data: mockData }),
  useBlsBulkImportMutation: () => ({ mutate: startImport, isPending: false }),
  useDeleteBlsCatalogMutation: () => ({
    mutate: deleteCatalog,
    isPending: false,
  }),
}));

const completedImport = {
  status: 'completed' as const,
  isRunning: false,
  imported: 0,
  updated: 7140,
  processed: 7140,
  total: 7140,
};

const liveCatalog = {
  releaseId: 'release-abc',
  displayName: 'German Federal Food Code (Bundeslebensmittelschlüssel)',
  version: '4.0 (2025)',
  foodCount: 7140,
  importedAt: '2026-12-19T10:00:00Z',
};

beforeEach(() => jest.clearAllMocks());

async function chooseSource(label: string, option: string) {
  fireEvent.pointerDown(screen.getByLabelText(label));
  fireEvent.click(await screen.findByRole('option', { name: option }));
}

const zip = new File(['zip'], 'bls.zip', { type: 'application/zip' });

describe('BlsBulkImportDialog', () => {
  it('shows the last import result while a release is live', () => {
    mockData = { import: completedImport, catalog: liveCatalog };
    render(<BlsBulkImportDialog open onOpenChange={() => {}} />);

    expect(
      screen.getByText(/Last import completed successfully/)
    ).toBeInTheDocument();
    expect(screen.getByText(/7140 foods/)).toBeInTheDocument();
  });

  it('hides the last import result once the catalog is deleted', () => {
    mockData = { import: completedImport, catalog: null };
    render(<BlsBulkImportDialog open onOpenChange={() => {}} />);

    expect(
      screen.queryByText(/Last import completed successfully/)
    ).not.toBeInTheDocument();
    expect(
      screen.getByText('No BLS release has been imported on this instance yet.')
    ).toBeInTheDocument();
  });

  it('still shows a failed import when no release is live', () => {
    mockData = {
      import: {
        ...completedImport,
        status: 'failed',
        error: 'Download failed',
      },
      catalog: null,
    };
    render(<BlsBulkImportDialog open onOpenChange={() => {}} />);

    expect(
      screen.getByText('Last import failed: Download failed')
    ).toBeInTheDocument();
  });

  it('has no on/off switch of its own (the provider card toggle is the only one)', () => {
    mockData = { import: completedImport, catalog: liveCatalog };
    render(<BlsBulkImportDialog open onOpenChange={() => {}} />);

    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('names the release shown when the confirmation opened in the delete request', async () => {
    mockData = { import: completedImport, catalog: liveCatalog };
    const { rerender } = render(
      <BlsBulkImportDialog open onOpenChange={() => {}} />
    );

    fireEvent.click(screen.getByRole('button', { name: /Delete BLS Catalog/ }));
    // Another administrator replaces the release while the confirmation is
    // open: the status poll now reports a different release.
    mockData = {
      import: completedImport,
      catalog: { ...liveCatalog, releaseId: 'release-new' },
    };
    rerender(<BlsBulkImportDialog open onOpenChange={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));

    expect(deleteCatalog).toHaveBeenCalledTimes(1);
    expect(deleteCatalog).toHaveBeenCalledWith('release-abc');
  });

  it('keeps Start Import and Delete off while the catalog lock is still held after the import finished', () => {
    mockData = {
      import: { ...completedImport, lockHeld: true },
      catalog: liveCatalog,
    };
    render(<BlsBulkImportDialog open onOpenChange={() => {}} />);

    expect(screen.getByText(/The catalog is finishing up/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Start Import/ })).toBeDisabled();
    expect(
      screen.getByRole('button', { name: /Delete BLS Catalog/ })
    ).toBeDisabled();
    // Closing stays possible: nothing is running.
    for (const close of screen.getAllByRole('button', { name: 'Close' })) {
      expect(close).toBeEnabled();
    }
  });

  it('enables Start Import and Delete once the lock is free', () => {
    mockData = {
      import: { ...completedImport, lockHeld: false },
      catalog: liveCatalog,
    };
    render(<BlsBulkImportDialog open onOpenChange={() => {}} />);

    expect(screen.getByRole('button', { name: /Start Import/ })).toBeEnabled();
    expect(
      screen.getByRole('button', { name: /Delete BLS Catalog/ })
    ).toBeEnabled();
    expect(screen.queryByText(/The catalog is finishing up/)).toBeNull();
  });

  it('does not upload a ZIP the upload input no longer shows', async () => {
    mockData = { import: completedImport, catalog: liveCatalog };
    render(<BlsBulkImportDialog open onOpenChange={() => {}} />);

    await chooseSource('Source', 'Upload local ZIP archive');
    fireEvent.change(screen.getByLabelText('BLS ZIP archive'), {
      target: { files: [zip] },
    });
    expect(screen.getByRole('button', { name: /Start Import/ })).toBeEnabled();

    // Switching to the official source and back recreates the file input
    // empty, so the file chosen before must not be uploaded.
    await chooseSource('Source', 'Download from official source (Default)');
    await chooseSource('Source', 'Upload local ZIP archive');

    expect(
      (screen.getByLabelText('BLS ZIP archive') as HTMLInputElement).files
    ).toHaveLength(0);
    expect(screen.getByRole('button', { name: /Start Import/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /Start Import/ }));
    expect(startImport).not.toHaveBeenCalled();
  });

  it('offers a custom https link as a third source and sends it trimmed', async () => {
    mockData = { import: completedImport, catalog: liveCatalog };
    render(<BlsBulkImportDialog open onOpenChange={() => {}} />);

    await chooseSource('Source', 'Download from a link');
    const start = screen.getByRole('button', { name: /Start Import/ });
    // Nothing typed yet.
    expect(start).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Link to a BLS ZIP archive'), {
      target: { value: '  https://example.com/files/BLS.zip  ' },
    });
    expect(start).toBeEnabled();
    fireEvent.click(start);

    expect(startImport).toHaveBeenCalledWith({
      url: 'https://example.com/files/BLS.zip',
    });
  });

  it('keeps Start Import off for a link the server would refuse, and says why', async () => {
    mockData = { import: completedImport, catalog: liveCatalog };
    render(<BlsBulkImportDialog open onOpenChange={() => {}} />);
    await chooseSource('Source', 'Download from a link');
    const input = screen.getByLabelText('Link to a BLS ZIP archive');
    const start = screen.getByRole('button', { name: /Start Import/ });

    for (const value of ['example.com/bls.zip', 'http://example.com/bls.zip']) {
      fireEvent.change(input, { target: { value } });
      expect(start).toBeDisabled();
      expect(screen.getByText(/starts with https/)).toBeInTheDocument();
    }
    for (const value of [
      'https://user:pw@example.com/bls.zip',
      'https://example.com/bls.zip#part',
    ]) {
      fireEvent.change(input, { target: { value } });
      expect(start).toBeDisabled();
      expect(
        screen.getByText(
          /must not contain a username, a password or a #fragment/
        )
      ).toBeInTheDocument();
    }
    fireEvent.click(start);
    expect(startImport).not.toHaveBeenCalled();
  });

  it('uploads the chosen ZIP while it is still shown', async () => {
    mockData = { import: completedImport, catalog: liveCatalog };
    render(<BlsBulkImportDialog open onOpenChange={() => {}} />);

    await chooseSource('Source', 'Upload local ZIP archive');
    fireEvent.change(screen.getByLabelText('BLS ZIP archive'), {
      target: { files: [zip] },
    });
    fireEvent.click(screen.getByRole('button', { name: /Start Import/ }));

    expect(startImport).toHaveBeenCalledWith({ file: zip });
  });

  it('drops the chosen ZIP when the dialog is closed and opened again', async () => {
    mockData = { import: completedImport, catalog: liveCatalog };
    const { rerender } = render(
      <BlsBulkImportDialog open onOpenChange={() => {}} />
    );
    await chooseSource('Source', 'Upload local ZIP archive');
    fireEvent.change(screen.getByLabelText('BLS ZIP archive'), {
      target: { files: [zip] },
    });

    rerender(<BlsBulkImportDialog open={false} onOpenChange={() => {}} />);
    rerender(<BlsBulkImportDialog open onOpenChange={() => {}} />);

    expect(screen.getByRole('button', { name: /Start Import/ })).toBeDisabled();
  });
});
