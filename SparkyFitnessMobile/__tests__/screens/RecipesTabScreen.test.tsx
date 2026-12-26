import './helpers/recipeBookFeatures';
import { fireEvent, render } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import RecipesTabScreen from '../../src/screens/RecipesTabScreen';
import { useMealSearch, useMeals, useServerConnection } from '../../src/hooks';

// Needs a navigator, which these tests render without.
jest.mock('../../src/hooks/useHideNativeHeaderOnScroll', () => ({
  useHideNativeHeaderOnScroll: jest.fn(),
}));

jest.mock('../../src/hooks', () => ({
  useMeals: jest.fn(),
  useMealSearch: jest.fn(),
  useServerConnection: jest.fn(),
  useProfile: jest.fn(() => ({ profile: undefined, isLoading: false })),
  useFavorites: jest.fn(() => ({ favoriteFoods: [], favoriteMeals: [] })),
}));

jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: jest.fn(() => 0),
}));

const mockNavigation = {
  navigate: jest.fn(),
  addListener: jest.fn(() => jest.fn()),
};
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
}));

const insets = { top: 0, bottom: 0, left: 0, right: 0 };
const frame = { x: 0, y: 0, width: 390, height: 844 };

describe('RecipesTabScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useServerConnection as jest.Mock).mockReturnValue({
      isConnected: true,
      status: 'connected',
    });
    (useMeals as jest.Mock).mockReturnValue({
      meals: [],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });
    (useMealSearch as jest.Mock).mockReturnValue({
      searchResults: [],
      isSearching: false,
      isSearchActive: false,
      isSearchError: false,
      refetch: jest.fn(),
    });
  });

  const renderScreen = () =>
    render(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <RecipesTabScreen />
      </SafeAreaProvider>
    );

  it('opens a new recipe', () => {
    const screen = renderScreen();
    expect(screen.getByText('Recipes')).toBeTruthy();
    fireEvent.press(screen.getByText('New recipe'));
    expect(mockNavigation.navigate).toHaveBeenCalledWith('MealAdd');
  });

  // A separate render: the navigation guard holds further taps until the
  // screen is focused again, as it would be after returning from MealAdd.
  it('opens the rest of Library', () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByLabelText('Open Library'));
    expect(mockNavigation.navigate).toHaveBeenCalledWith('LibraryHub');
  });
});
