import { mockRecipeBook } from './helpers/recipeBookFeatures';
import '../hooks/queryTestUtils';
import React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ImportedRecipe } from '@workspace/shared';
import RecipeSourceImportScreen from '../../src/screens/RecipeSourceImportScreen';
import { readRecipeSource } from '../../src/services/api/recipeImportApi';
import { ApiError } from '../../src/services/api/errors';
import { pickRecipePhoto } from '../../src/utils/pickImage';
import type { RootStackScreenProps } from '../../src/types/navigation';

let mockScope: string | null = 'server:owner';
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => ({ navigate: jest.fn() }),
}));
jest.mock('../../src/hooks/useRecipeImport', () => ({
  useRecipeImportAccess: () => mockScope,
  observeRecipeImportOwner: () => ({
    isCurrent: () => true,
    unsubscribe: jest.fn(),
  }),
}));
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));
jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: () => 0,
}));
jest.mock('../../src/utils/pickImage', () => ({
  pickRecipePhoto: jest.fn(),
}));
jest.mock('../../src/services/api/recipeImportApi', () => ({
  ...jest.requireActual('../../src/services/api/recipeImportApi'),
  readRecipeSource: jest.fn(),
}));

const mockRead = readRecipeSource as jest.MockedFunction<
  typeof readRecipeSource
>;
const mockPick = pickRecipePhoto as jest.MockedFunction<typeof pickRecipePhoto>;

const recipe: ImportedRecipe = {
  method: 'structured',
  name: 'Lemon Salmon',
  description: null,
  servings: 4,
  prepMinutes: null,
  cookMinutes: null,
  sourceUrl: 'https://example.com/salmon',
  imageUrl: null,
  tags: [],
  steps: [],
  ingredients: [],
};

function renderScreen() {
  const navigation = { replace: jest.fn() };
  const client = new QueryClient({
    // No garbage-collection timer, so Jest can exit when the suite ends.
    defaultOptions: { mutations: { retry: false, gcTime: Infinity } },
  });
  const tree = () => (
    <QueryClientProvider client={client}>
      <SafeAreaProvider
        initialMetrics={{
          insets: { top: 0, bottom: 0, left: 0, right: 0 },
          frame: { x: 0, y: 0, width: 390, height: 844 },
        }}
      >
        <RecipeSourceImportScreen
          navigation={
            navigation as unknown as RootStackScreenProps<'RecipeSourceImport'>['navigation']
          }
          route={{
            key: 'source',
            name: 'RecipeSourceImport',
            params: undefined,
          }}
        />
      </SafeAreaProvider>
    </QueryClientProvider>
  );
  const screen = render(tree());
  const refresh = (enabled: boolean) => {
    mockRecipeBook.enabled = enabled;
    screen.rerender(tree());
  };
  return { navigation, refresh, ...screen };
}

describe('RecipeSourceImportScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockScope = 'server:owner';
  });

  it('guards a restored import route while the recipe book is off', () => {
    mockRecipeBook.enabled = false;
    const screen = renderScreen();
    expect(screen.getByTestId('feature-off-view')).toBeTruthy();
    expect(mockRead).not.toHaveBeenCalled();
    fireEvent.press(screen.getByText('Turn on'));
    expect(mockRecipeBook.setFeatureOn).toHaveBeenCalledWith(
      'recipeBook',
      true
    );
  });

  it('keeps the selected source and its input across a pause only for the same owner', () => {
    const screen = renderScreen();
    fireEvent.changeText(
      screen.getByLabelText('Recipe web address'),
      'https://example.com/soup'
    );
    fireEvent.press(screen.getByText('Paste text'));
    fireEvent.changeText(
      screen.getByLabelText('Recipe text'),
      'Chop two carrots'
    );
    screen.refresh(false);
    expect(screen.getByTestId('feature-off-view')).toBeTruthy();
    screen.refresh(true);
    expect(screen.getByDisplayValue('Chop two carrots')).toBeTruthy();
    fireEvent.press(screen.getByText('Web link'));
    expect(screen.getByDisplayValue('https://example.com/soup')).toBeTruthy();
    screen.refresh(false);
    mockScope = 'server:other';
    screen.refresh(true);
    expect(screen.queryByDisplayValue('https://example.com/soup')).toBeNull();
    expect(mockRead).not.toHaveBeenCalled();
  });

  it('ignores a read started before pausing even after resuming', async () => {
    let finish!: (value: ImportedRecipe) => void;
    const pending = new Promise<ImportedRecipe>((resolve) => {
      finish = resolve;
    });
    mockRead.mockReturnValueOnce(pending);
    const screen = renderScreen();
    fireEvent.changeText(
      screen.getByLabelText('Recipe web address'),
      'https://example.com/soup'
    );
    fireEvent.press(screen.getByText('Read recipe'));
    await waitFor(() => expect(mockRead).toHaveBeenCalledTimes(1));
    screen.refresh(false);
    screen.refresh(true);
    await act(async () => {
      finish(recipe);
      await pending;
    });
    expect(screen.navigation.replace).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('https://example.com/soup')).toBeTruthy();
  });

  it('reads a link and opens the meal editor with the recipe', async () => {
    mockRead.mockResolvedValue(recipe);
    const { navigation, getByLabelText, getByText } = renderScreen();

    fireEvent.changeText(
      getByLabelText('Recipe web address'),
      ' https://example.com/salmon '
    );
    fireEvent.press(getByText('Read recipe'));

    await waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith('MealAdd', {
        importedRecipe: recipe,
      })
    );
    expect(mockRead).toHaveBeenCalledWith({
      kind: 'url',
      url: 'https://example.com/salmon',
    });
  });

  it('words the server reason when the page has no recipe', async () => {
    mockRead.mockRejectedValue(
      new ApiError(
        'No recipe',
        422,
        JSON.stringify({ code: 'NO_RECIPE_FOUND' })
      )
    );
    const { navigation, getByLabelText, getByText, findByText } =
      renderScreen();

    fireEvent.changeText(
      getByLabelText('Recipe web address'),
      'https://example.com'
    );
    fireEvent.press(getByText('Read recipe'));

    expect(await findByText('No recipe could be found there.')).toBeTruthy();
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it('sends a chosen photo as JPEG', async () => {
    mockRead.mockResolvedValue({ ...recipe, method: 'ai' });
    mockPick.mockResolvedValue({
      status: 'ok',
      image: { uri: 'file:///photo.jpg', base64: 'abc123' },
    });
    const { navigation, getByText, findByLabelText, refresh } = renderScreen();

    fireEvent.press(getByText('Photo'));
    fireEvent.press(getByText('Choose photo'));
    await findByLabelText('Photo of a recipe');
    refresh(false);
    refresh(true);
    await findByLabelText('Photo of a recipe');
    await waitFor(() => fireEvent.press(getByText('Read recipe')));

    await waitFor(() =>
      expect(mockRead).toHaveBeenCalledWith({
        kind: 'image',
        image: 'abc123',
        mimeType: 'image/jpeg',
      })
    );
    await waitFor(() => expect(navigation.replace).toHaveBeenCalled());
  });

  it('asks for the own profile while acting for someone else', () => {
    mockScope = null;
    const { getByText, queryByText } = renderScreen();
    expect(
      getByText('Switch to your own profile to import or sync recipes.')
    ).toBeTruthy();
    expect(queryByText('Read recipe')).toBeNull();
  });
});
