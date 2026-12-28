import { mockRecipeBook } from './helpers/recipeBookFeatures';
import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { pressActionByAccessibilityLabel } from './helpers/nativeHeaderTestUtils';
import CookModeScreen from '../../src/screens/CookModeScreen';
import { useMeal } from '../../src/hooks';
import { playRestCompleteSound } from '../../src/services/sounds';
import {
  cancelCookingTimerNotification,
  scheduleCookingTimerNotification,
} from '../../src/services/notifications';
import type { Meal } from '../../src/types/meals';

const mockNavigation = {
  navigate: jest.fn(),
  goBack: jest.fn(),
  setOptions: jest.fn(),
};
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
}));
jest.mock('expo-keep-awake', () => ({ useKeepAwake: jest.fn() }));
jest.mock('../../src/hooks', () => ({ useMeal: jest.fn() }));
jest.mock('../../src/components/NoteMarkdown', () => {
  const { Text } = require('react-native');
  return { NoteMarkdown: ({ text }: { text: string }) => <Text>{text}</Text> };
});
jest.mock('../../src/components/Icon', () => () => null);
jest.mock('../../src/services/sounds', () => ({
  playRestCompleteSound: jest.fn(),
}));
jest.mock('../../src/services/haptics', () => ({
  fireSuccessHaptic: jest.fn(),
}));
jest.mock('../../src/services/notifications', () => ({
  scheduleCookingTimerNotification: jest.fn(async () => true),
  cancelCookingTimerNotification: jest.fn(async () => true),
}));

const meal = {
  id: 'meal-1',
  user_id: 'user-1',
  name: 'Lemon Salmon',
  is_public: false,
  serving_size: 1,
  serving_unit: 'serving',
  total_servings: 2,
  created_at: '2026-11-01T00:00:00.000Z',
  updated_at: '2026-11-01T00:00:00.000Z',
  recipe_steps: [
    { text: 'Season the fish.', section: 'Fish', timer_seconds: null },
    { text: 'Bake for 2 minutes.', section: 'Fish', timer_seconds: null },
  ],
  foods: [
    {
      id: 'mf-1',
      food_id: 'food-1',
      variant_id: 'v-1',
      quantity: 400,
      unit: 'g',
      food_name: 'Salmon',
      serving_size: 100,
      serving_unit: 'g',
      calories: 208,
      protein: 20,
      carbs: 0,
      fat: 13,
    },
  ],
} as unknown as Meal;

function cookScreen() {
  return (
    <CookModeScreen
      navigation={mockNavigation as never}
      route={{
        key: 'cook',
        name: 'CookMode',
        params: { mealId: 'meal-1' },
      }}
    />
  );
}

function renderScreen() {
  return render(cookScreen());
}

describe('CookModeScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    (useMeal as jest.Mock).mockReturnValue({
      meal,
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('guards a restored cooking route before reading a meal', () => {
    mockRecipeBook.enabled = false;
    const screen = renderScreen();
    expect(useMeal).not.toHaveBeenCalled();
    expect(screen.getByTestId('feature-off-view')).toBeTruthy();
    fireEvent.press(screen.getByText('Turn on'));
    expect(mockRecipeBook.setFeatureOn).toHaveBeenCalledWith(
      'recipeBook',
      true
    );
  });

  it('keeps a close action when the recipe book turns off during cooking', () => {
    const screen = renderScreen();
    expect(screen.getByText('Step 1 of 2')).toBeTruthy();
    // Only inspect header actions installed after the preference loads.
    mockNavigation.setOptions.mockClear();
    mockRecipeBook.enabled = false;
    screen.rerender(cookScreen());
    expect(screen.getByTestId('feature-off-view')).toBeTruthy();
    pressActionByAccessibilityLabel(screen, mockNavigation, 'Close');
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
    expect(mockRecipeBook.setFeatureOn).not.toHaveBeenCalled();
  });

  it('steps through the recipe and finishes on the last step', () => {
    const { getByText, queryByText } = renderScreen();
    expect(getByText('Step 1 of 2')).toBeTruthy();
    expect(getByText('Season the fish.')).toBeTruthy();
    expect(queryByText('Start timer')).toBeNull();

    fireEvent.press(getByText('Next'));
    expect(getByText('Step 2 of 2')).toBeTruthy();
    fireEvent.press(getByText('Done cooking'));
    expect(mockNavigation.goBack).toHaveBeenCalled();
  });

  it('runs the timer read from a step and rings when it ends', () => {
    const { getByText, getAllByText } = renderScreen();
    fireEvent.press(getByText('Next'));
    expect(getByText('2:00')).toBeTruthy();

    fireEvent.press(getByText('Start timer'));
    expect(scheduleCookingTimerNotification).toHaveBeenCalled();
    act(() => {
      jest.advanceTimersByTime(30_000);
    });
    expect(getAllByText(/1:30/).length).toBeGreaterThan(0);

    act(() => {
      jest.advanceTimersByTime(91_000);
    });
    expect(playRestCompleteSound).toHaveBeenCalledTimes(1);
    expect(getByText('Time is up')).toBeTruthy();
    expect(cancelCookingTimerNotification).toHaveBeenCalled();
  });

  it('scales the ingredients and ticks them off', () => {
    const { getByText, getByLabelText, getByRole } = renderScreen();
    fireEvent.press(getByText('Ingredients'));
    expect(getByText('400 g')).toBeTruthy();

    fireEvent.press(getByLabelText('More servings'));
    expect(getByText('600 g')).toBeTruthy();

    const row = getByRole('checkbox');
    expect(row.props.accessibilityState).toEqual({ checked: false });
    fireEvent.press(row);
    expect(getByRole('checkbox').props.accessibilityState).toEqual({
      checked: true,
    });
  });
});
