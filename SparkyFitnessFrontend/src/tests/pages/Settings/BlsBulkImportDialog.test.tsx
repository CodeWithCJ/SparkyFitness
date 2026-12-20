import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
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
  };
  catalog: {
    displayName: string;
    version: string;
    foodCount: number;
    importedAt: string | null;
  } | null;
};

let mockData: StatusData;
jest.mock('@/hooks/Foods/useBls', () => ({
  useBlsStatusQuery: () => ({ data: mockData }),
  useBlsBulkImportMutation: () => ({ mutate: jest.fn(), isPending: false }),
  useDeleteBlsCatalogMutation: () => ({ mutate: jest.fn(), isPending: false }),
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
  displayName: 'German Federal Food Code (Bundeslebensmittelschlüssel)',
  version: '4.0 (2025)',
  foodCount: 7140,
  importedAt: '2026-12-19T10:00:00Z',
};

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
});
