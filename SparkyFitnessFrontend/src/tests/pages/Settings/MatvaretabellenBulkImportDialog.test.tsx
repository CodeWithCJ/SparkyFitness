import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { MatvaretabellenBulkImportDialog } from '@/pages/Settings/MatvaretabellenBulkImportDialog';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

const startImport = jest.fn();
jest.mock('@/hooks/Foods/useMatvaretabellen', () => ({
  useMatvaretabellenStatusQuery: () => ({ data: undefined }),
  useMatvaretabellenBulkImportMutation: () => ({
    mutate: startImport,
    isPending: false,
  }),
  useDeleteMatvaretabellenCatalogMutation: () => ({
    mutate: jest.fn(),
    isPending: false,
  }),
}));

describe('MatvaretabellenBulkImportDialog', () => {
  beforeEach(() => jest.clearAllMocks());

  it('starts the official download by default and offers an optional ZIP upload', () => {
    render(<MatvaretabellenBulkImportDialog open onOpenChange={() => {}} />);

    expect(screen.getByLabelText('Source')).toBeInTheDocument();
    expect(document.querySelector('input[type="file"]')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Start Import' }));
    expect(startImport).toHaveBeenCalledWith(undefined);
  });

  it('forwards an uploaded ZIP file when upload source is selected', () => {
    render(<MatvaretabellenBulkImportDialog open onOpenChange={() => {}} />);

    fireEvent.click(screen.getByRole('combobox'));
    fireEvent.click(screen.getByText('Upload local ZIP archive'));

    const fileInput = document.querySelector(
      'input[type="file"]'
    ) as HTMLInputElement | null;
    expect(fileInput).not.toBeNull();

    const zipFile = new File(['zip'], 'matvaretabellen.zip', {
      type: 'application/zip',
    });
    fireEvent.change(fileInput!, { target: { files: [zipFile] } });
    fireEvent.click(screen.getByRole('button', { name: 'Start Import' }));

    expect(startImport).toHaveBeenCalledWith({ file: zipFile });
  });
});
