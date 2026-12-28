import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { RecipeSourceImportDialog } from '@/components/recipes/RecipeSourceImportDialog';
import { HttpApiError } from '@/api/api';
import { renderWithClient } from '../../test-utils';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

jest.mock('@/hooks/Settings/useFeatureChoices', () => ({
  useSetWebFeatureChoice: () => ({
    state: 'ready',
    isPending: false,
    setFeatureOn: jest.fn(),
  }),
}));

const mockRead = jest.fn();
jest.mock('@/api/Foods/recipeImportService', () => ({
  readRecipeSource: (...args: unknown[]) => mockRead(...args),
}));

describe('RecipeSourceImportDialog', () => {
  beforeEach(() => jest.clearAllMocks());

  it('keeps a selected photo across a pause without sending it', () => {
    const props = {
      open: true,
      onOpenChange: jest.fn(),
      onImported: jest.fn(),
    };
    const { rerender } = renderWithClient(
      <RecipeSourceImportDialog {...props} />
    );
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Photo' }));
    const file = new File(['sample'], 'soup.jpg', { type: 'image/jpeg' });
    const input = screen.getByLabelText<HTMLInputElement>('Photo of a recipe');
    fireEvent.change(input, { target: { files: [file] } });
    rerender(<RecipeSourceImportDialog {...props} paused />);
    expect(input).not.toBeVisible();
    expect(input).toBeDisabled();
    rerender(<RecipeSourceImportDialog {...props} />);
    expect(
      screen.getByLabelText<HTMLInputElement>('Photo of a recipe').files?.[0]
    ).toBe(file);
    expect(screen.getByText('Read recipe')).toBeEnabled();
    expect(mockRead).not.toHaveBeenCalled();
  });

  it('ignores late results from before the pause and lets the user retry', async () => {
    const props = {
      open: true,
      onOpenChange: jest.fn(),
      onImported: jest.fn(),
    };
    const { rerender } = renderWithClient(
      <RecipeSourceImportDialog {...props} />
    );
    const recipe = { name: 'Soup', ingredients: [] };
    let finish!: () => void;
    const pending = new Promise((resolve) => {
      finish = () => resolve(recipe);
    });
    mockRead.mockReturnValueOnce(pending).mockResolvedValueOnce(recipe);
    fireEvent.change(screen.getByLabelText('Recipe web address'), {
      target: { value: 'https://example.com/soup' },
    });
    fireEvent.click(screen.getByText('Read recipe'));
    await waitFor(() => expect(mockRead).toHaveBeenCalledTimes(1));
    rerender(<RecipeSourceImportDialog {...props} paused />);
    rerender(<RecipeSourceImportDialog {...props} />);
    await act(async () => {
      finish();
      await pending;
    });
    expect(props.onImported).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('https://example.com/soup')).toBeVisible();
    fireEvent.click(screen.getByText('Read recipe'));
    await waitFor(() => expect(props.onImported).toHaveBeenCalledTimes(1));
    expect(mockRead).toHaveBeenCalledTimes(2);
  });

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
