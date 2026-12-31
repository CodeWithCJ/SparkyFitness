import './helpers/recipeBookFeatures';
import { FlatList } from 'react-native';
import { fireEvent, render, within } from '@testing-library/react-native';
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

let mockNativeTabs = false;
jest.mock('../../src/services/nativeTabBarPreference', () => ({
  ...jest.requireActual('../../src/services/nativeTabBarPreference'),
  useNativeIOSTabsActive: () => mockNativeTabs,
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
    mockNativeTabs = false;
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

  // The native header covers whatever sits above the scroll view and takes its
  // taps, so with native tabs the buttons and the search scroll in the list.
  describe('with native iOS tabs', () => {
    beforeEach(() => {
      mockNativeTabs = true;
    });

    const mockMealsState = (state: object) =>
      (useMeals as jest.Mock).mockReturnValue({
        meals: [],
        isLoading: false,
        isError: false,
        refetch: jest.fn(),
        ...state,
      });

    it.each([
      ['loaded', {}],
      ['loading', { isLoading: true }],
      ['failed', { isError: true }],
    ])('keeps the buttons and search in the list while %s', (_, state) => {
      mockMealsState(state);
      const screen = renderScreen();
      const list = screen.UNSAFE_getByType(FlatList);
      expect(list.props.contentInsetAdjustmentBehavior).toBe('automatic');
      expect(within(list).getByPlaceholderText('Search meals...')).toBeTruthy();
      fireEvent.press(within(list).getByLabelText('Open Library'));
      expect(mockNavigation.navigate).toHaveBeenCalledWith('LibraryHub');
    });

    it('keeps the Library button in the list with no server', () => {
      (useServerConnection as jest.Mock).mockReturnValue({
        isConnected: false,
        status: 'notConfigured',
        isFetching: false,
        refetch: jest.fn(),
      });
      const screen = renderScreen();
      const list = within(screen.UNSAFE_getByType(FlatList));
      expect(list.getByLabelText('Open Library')).toBeTruthy();
      expect(list.getByText('No server configured')).toBeTruthy();
      expect(screen.queryByPlaceholderText('Search meals...')).toBeNull();
    });

    it('keeps the same search field while a search is loading', () => {
      const screen = renderScreen();
      const field = screen.getByPlaceholderText('Search meals...');
      (useMealSearch as jest.Mock).mockReturnValue({
        searchResults: [],
        isSearching: true,
        isSearchActive: true,
        isSearchError: false,
        refetch: jest.fn(),
      });
      fireEvent.changeText(field, 'soup');
      const after = screen.getByPlaceholderText('Search meals...');
      expect(after).toBe(field);
      expect(after.props.value).toBe('soup');
      expect(screen.getByText('Loading meals...')).toBeTruthy();
    });
  });
});
