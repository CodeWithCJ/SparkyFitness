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
});
