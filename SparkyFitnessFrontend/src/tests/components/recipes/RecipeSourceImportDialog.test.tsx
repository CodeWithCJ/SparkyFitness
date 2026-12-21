import { fireEvent, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { RecipeSourceImportDialog } from '@/components/recipes/RecipeSourceImportDialog';
import { HttpApiError } from '@/api/api';
import { renderWithClient } from '../../test-utils';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

const mockRead = jest.fn();
jest.mock('@/api/Foods/recipeImportService', () => ({
  readRecipeSource: (...args: unknown[]) => mockRead(...args),
}));

describe('RecipeSourceImportDialog', () => {
  beforeEach(() => jest.clearAllMocks());

  it('reads a web link and hands the recipe over', async () => {
    const recipe = { name: 'Soup', ingredients: [] };
    mockRead.mockResolvedValue(recipe);
    const onImported = jest.fn();
    renderWithClient(
      <RecipeSourceImportDialog
        open
        onOpenChange={jest.fn()}
        onImported={onImported}
      />
    );
    fireEvent.change(screen.getByLabelText('Recipe web address'), {
      target: { value: ' https://example.com/soup ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Read recipe' }));
    await waitFor(() => expect(onImported).toHaveBeenCalledWith(recipe));
    expect(mockRead).toHaveBeenCalledWith({
      kind: 'url',
      url: 'https://example.com/soup',
    });
  });

  it('words the error the server names', async () => {
    mockRead.mockRejectedValue(new HttpApiError('blocked', 403, 'URL_BLOCKED'));
    renderWithClient(
      <RecipeSourceImportDialog
        open
        onOpenChange={jest.fn()}
        onImported={jest.fn()}
      />
    );
    fireEvent.change(screen.getByLabelText('Recipe web address'), {
      target: { value: 'http://10.0.0.1/' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Read recipe' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That address is on a private network and cannot be read.'
    );
  });

  it('keeps Read recipe off until something is entered', () => {
    renderWithClient(
      <RecipeSourceImportDialog
        open
        onOpenChange={jest.fn()}
        onImported={jest.fn()}
      />
    );
    expect(screen.getByRole('button', { name: 'Read recipe' })).toBeDisabled();
  });
});
