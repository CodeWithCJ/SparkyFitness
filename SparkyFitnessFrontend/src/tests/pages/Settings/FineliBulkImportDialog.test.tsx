import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { FineliBulkImportDialog } from '@/pages/Settings/FineliBulkImportDialog';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

const startImport = jest.fn();
jest.mock('@/hooks/Foods/useFineli', () => ({
  useFineliStatusQuery: () => ({ data: undefined }),
  useFineliBulkImportMutation: () => ({
    mutate: startImport,
    isPending: false,
  }),
  useDeleteFineliCatalogMutation: () => ({
    mutate: jest.fn(),
    isPending: false,
  }),
}));

describe('FineliBulkImportDialog', () => {
  beforeEach(() => jest.clearAllMocks());

  it('sends the administrator to Fineli and only takes an upload', () => {
    render(<FineliBulkImportDialog open onOpenChange={() => {}} />);

    expect(
      screen.getByRole('link', { name: /Open Fineli website/ })
    ).toHaveAttribute('href', 'https://fineli.fi/fineli/en/avoin-data');
    expect(screen.queryByLabelText('Source')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start Import' })).toBeDisabled();
  });

  it('imports the chosen file', () => {
    render(<FineliBulkImportDialog open onOpenChange={() => {}} />);
    const zip = new File(['zip'], 'fineli.zip', { type: 'application/zip' });

    fireEvent.change(screen.getByLabelText('Fineli ZIP archive'), {
      target: { files: [zip] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Start Import' }));

    expect(startImport).toHaveBeenCalledWith(zip);
  });
});
