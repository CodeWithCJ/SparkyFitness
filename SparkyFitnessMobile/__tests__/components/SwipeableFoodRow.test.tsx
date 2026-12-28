import React from 'react';
import { Alert } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import {
  createQueryWrapper,
  createTestQueryClient,
} from '../hooks/queryTestUtils';
import SwipeableFoodRow from '../../src/components/SwipeableFoodRow';
import type { FoodEntry } from '../../src/types/foodEntries';

const mockNavigate = jest.fn();
const mockOpenLightbox = jest.fn();
const mockGetImageSource = jest.fn((path: string) => ({
  uri: `https://server/api${path}`,
  headers: {},
}));

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

jest.mock('../../src/components/LightboxProvider', () => ({
  useOpenLightbox: () => mockOpenLightbox,
}));

jest.mock('../../src/components/FoodImageSourceProvider', () => ({
  useFoodImageSourceContext: () => mockGetImageSource,
}));

jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: { name: string }) => <View testID={`icon-${name}`} />,
  };
});

const createEntry = (overrides: Partial<FoodEntry> = {}): FoodEntry => ({
  id: 'entry-1',
  food_id: 'food-1',
  user_id: 'user-1',
  meal_type: 'breakfast',
  quantity: 100,
  unit: 'g',
  variant_id: 'variant-1',
  food_name: 'Greek Yogurt',
  brand_name: 'Sparky',
  entry_date: '2026-05-06',
  serving_size: 100,
  serving_unit: 'g',
  calories: 120,
  protein: 15,
  carbs: 8,
  fat: 2,
  ...overrides,
});

describe('SwipeableFoodRow', () => {
  const renderRow = (ui: React.ReactElement) =>
    render(ui, { wrapper: createQueryWrapper(createTestQueryClient()) });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('opens serving adjustment from the calorie affordance', () => {
    const entry = createEntry();
    const onAdjustServing = jest.fn();

    const screen = renderRow(
      <SwipeableFoodRow
        entry={entry}
        nutrition={{ calories: 120, protein: 15, carbs: 8, fat: 2 }}
        onAdjustServing={onAdjustServing}
      />
    );

    fireEvent.press(screen.getByText(/120 kcal/));

    expect(onAdjustServing).toHaveBeenCalledWith(entry);
  });

  it('opens the food entry view from the row body for standalone entries', () => {
    const entry = createEntry();

    const screen = renderRow(
      <SwipeableFoodRow
        entry={entry}
        nutrition={{ calories: 120, protein: 15, carbs: 8, fat: 2 }}
        onAdjustServing={jest.fn()}
      />
    );

    fireEvent.press(screen.getByText(/Greek Yogurt/));

    expect(mockNavigate).toHaveBeenCalledWith('FoodEntryView', { entry });
  });

  it('routes meal-component tap to EditLoggedMeal', () => {
    const entry = createEntry({ food_entry_meal_id: 'fem-1' });

    const screen = renderRow(
      <SwipeableFoodRow
        entry={entry}
        nutrition={{ calories: 120, protein: 15, carbs: 8, fat: 2 }}
        onAdjustServing={jest.fn()}
      />
    );

    fireEvent.press(screen.getByText(/Greek Yogurt/));

    expect(mockNavigate).toHaveBeenCalledWith('EditLoggedMeal', {
      foodEntryMealId: 'fem-1',
    });
  });

  it('does not surface the quick-adjust affordance for meal components', () => {
    const entry = createEntry({ food_entry_meal_id: 'fem-1' });
    const onAdjustServing = jest.fn();

    const screen = renderRow(
      <SwipeableFoodRow
        entry={entry}
        nutrition={{ calories: 120, protein: 15, carbs: 8, fat: 2 }}
        onAdjustServing={onAdjustServing}
      />
    );

    // Just text — no button.
    fireEvent.press(screen.getByText(/120 kcal/));
    expect(onAdjustServing).not.toHaveBeenCalled();
  });

  it('omits "Adjust serving" from the long-press menu for meal components', () => {
    const entry = createEntry({ food_entry_meal_id: 'fem-1' });
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});

    const screen = renderRow(
      <SwipeableFoodRow
        entry={entry}
        nutrition={{ calories: 120, protein: 15, carbs: 8, fat: 2 }}
        onAdjustServing={jest.fn()}
      />
    );

    fireEvent(screen.getByText(/Greek Yogurt/), 'longPress');

    expect(alertSpy).toHaveBeenCalled();
    const buttons = alertSpy.mock.calls[0][2] as { text: string }[];
    const labels = buttons.map((b) => b.text);
    expect(labels).not.toContain('Adjust serving');
    expect(labels).toEqual(expect.arrayContaining(['Delete', 'Cancel']));

    alertSpy.mockRestore();
  });

  it('keeps the long-press handler when the row switches to a checkbox', () => {
    const onToggle = jest.fn();
    const entry = createEntry();
    const nutrition = { calories: 120, protein: 15, carbs: 8, fat: 2 };
    const screen = renderRow(
      <SwipeableFoodRow
        entry={entry}
        nutrition={nutrition}
        selection={{ active: false, selected: false, onToggle }}
      />
    );

    fireEvent(screen.getByText('Greek Yogurt'), 'longPress');
    expect(onToggle).toHaveBeenCalledTimes(1);

    screen.rerender(
      <SwipeableFoodRow
        entry={entry}
        nutrition={nutrition}
        selection={{ active: true, selected: true, onToggle }}
      />
    );
    const checkbox = screen.getByRole('checkbox', { checked: true });
    fireEvent(checkbox, 'longPress');

    expect(onToggle).toHaveBeenCalledTimes(2);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  describe('the Diary read from the phone while offline', () => {
    const nutrition = { calories: 120, protein: 15, carbs: 8, fat: 2 };

    it('still opens the entry from the phone, so it can be edited offline', () => {
      const screen = renderRow(
        <SwipeableFoodRow
          entry={createEntry()}
          nutrition={nutrition}
          onAdjustServing={jest.fn()}
        />
      );

      fireEvent.press(screen.getByText('Greek Yogurt'));

      expect(mockNavigate).toHaveBeenCalledWith('FoodEntryView', {
        entry: expect.objectContaining({ id: 'entry-1' }),
      });
    });

    it('opens the amount sheet for an entry waiting to upload, and the menu offers adjust and delete', () => {
      const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation();
      const onAdjustServing = jest.fn();
      const screen = renderRow(
        <SwipeableFoodRow
          entry={createEntry({ id: 'pending-abc' })}
          nutrition={nutrition}
          onAdjustServing={onAdjustServing}
        />
      );

      fireEvent.press(screen.getByText('Greek Yogurt'));
      expect(onAdjustServing).toHaveBeenCalledTimes(1);
      expect(mockNavigate).not.toHaveBeenCalled();

      fireEvent(screen.getByText('Greek Yogurt'), 'longPress');
      const buttons = alertSpy.mock.calls[0][2] as { text: string }[];
      expect(buttons.map((button) => button.text)).toEqual([
        'Adjust serving',
        'Delete',
        'Cancel',
      ]);
    });

    it('deletes a component of a logged meal through the meal, which is kept on the phone', () => {
      const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation();
      const screen = renderRow(
        <SwipeableFoodRow
          entry={createEntry({ food_entry_meal_id: 'fem-1' })}
          nutrition={nutrition}
        />
      );

      fireEvent(screen.getByText('Greek Yogurt'), 'longPress');

      const buttons = alertSpy.mock.calls[0][2] as { text: string }[];
      expect(buttons.map((button) => button.text)).toEqual([
        'Delete',
        'Cancel',
      ]);
    });

    it('treats an entry waiting to upload the same way, even with the server up', () => {
      const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation();
      const onAdjustServing = jest.fn();
      const screen = renderRow(
        <SwipeableFoodRow
          entry={createEntry({ id: 'pending-abc' })}
          nutrition={nutrition}
          onAdjustServing={onAdjustServing}
        />
      );

      fireEvent.press(screen.getByText('Greek Yogurt'));
      expect(mockNavigate).not.toHaveBeenCalled();
      expect(onAdjustServing).toHaveBeenCalledTimes(1);

      fireEvent(screen.getByText('Greek Yogurt'), 'longPress');
      const buttons = alertSpy.mock.calls[0][2] as { text: string }[];
      expect(buttons.map((button) => button.text)).toEqual([
        'Adjust serving',
        'Delete',
        'Cancel',
      ]);
    });
  });

  describe('thumbnail placeholder alignment', () => {
    const nutrition = { calories: 120, protein: 15, carbs: 8, fat: 2 };

    it('renders no thumbnail when an entry has no image and reserveThumbnailSpace is omitted', () => {
      const screen = renderRow(
        <SwipeableFoodRow entry={createEntry()} nutrition={nutrition} />
      );

      expect(
        screen.queryByTestId('food-thumbnail', { includeHiddenElements: true })
      ).toBeNull();
    });

    it('renders a decorative food placeholder when reserveThumbnailSpace is true and entry has no image', () => {
      const screen = renderRow(
        <SwipeableFoodRow
          entry={createEntry()}
          nutrition={nutrition}
          reserveThumbnailSpace
        />
      );

      // Hidden from the accessibility tree so screen readers read the row once.
      expect(screen.queryByTestId('food-thumbnail')).toBeNull();
      const thumbnail = screen.getByTestId('food-thumbnail', {
        includeHiddenElements: true,
      });
      expect(thumbnail).toBeTruthy();
      expect(
        screen.getByTestId('icon-food', { includeHiddenElements: true })
      ).toBeTruthy();
      expect(thumbnail.props.accessibilityRole).toBeUndefined();
    });

    it('uses the meal icon placeholder for a logged meal without an image', () => {
      const screen = renderRow(
        <SwipeableFoodRow
          entry={createEntry({ food_entry_meal_id: 'fem-1' })}
          nutrition={nutrition}
          reserveThumbnailSpace
        />
      );

      expect(
        screen.getByTestId('food-thumbnail', { includeHiddenElements: true })
      ).toBeTruthy();
      expect(
        screen.getByTestId('icon-meal', { includeHiddenElements: true })
      ).toBeTruthy();
    });

    it('opens food details when tapping the placeholder tile', () => {
      const entry = createEntry();
      const screen = renderRow(
        <SwipeableFoodRow
          entry={entry}
          nutrition={nutrition}
          reserveThumbnailSpace
        />
      );

      fireEvent.press(
        screen.getByTestId('food-thumbnail', { includeHiddenElements: true })
      );

      expect(mockNavigate).toHaveBeenCalledWith('FoodEntryView', { entry });
      expect(mockOpenLightbox).not.toHaveBeenCalled();
    });

    it('opens the long-press menu when long-pressing the placeholder tile', () => {
      const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation();
      const screen = renderRow(
        <SwipeableFoodRow
          entry={createEntry()}
          nutrition={nutrition}
          onAdjustServing={jest.fn()}
          reserveThumbnailSpace
        />
      );

      fireEvent(
        screen.getByTestId('food-thumbnail', { includeHiddenElements: true }),
        'longPress'
      );

      expect(alertSpy).toHaveBeenCalled();
      alertSpy.mockRestore();
    });

    it('toggles selection when tapping the placeholder tile in multi-select mode', () => {
      const onToggle = jest.fn();
      const screen = renderRow(
        <SwipeableFoodRow
          entry={createEntry()}
          nutrition={nutrition}
          reserveThumbnailSpace
          selection={{ active: true, selected: false, onToggle }}
        />
      );

      fireEvent.press(
        screen.getByTestId('food-thumbnail', { includeHiddenElements: true })
      );

      expect(onToggle).toHaveBeenCalledTimes(1);
      expect(mockNavigate).not.toHaveBeenCalled();
      expect(mockOpenLightbox).not.toHaveBeenCalled();
    });

    it('still opens the lightbox when tapping a real food photo', () => {
      const entry = createEntry({
        food_images: ['/uploads/foods/f1/photo.jpg'],
      });
      const screen = renderRow(
        <SwipeableFoodRow
          entry={entry}
          nutrition={nutrition}
          reserveThumbnailSpace
        />
      );

      fireEvent.press(screen.getByTestId('food-thumbnail'));

      expect(mockOpenLightbox).toHaveBeenCalledWith(
        ['/uploads/foods/f1/photo.jpg'],
        0,
        'Greek Yogurt'
      );
      expect(mockNavigate).not.toHaveBeenCalled();
    });
  });
});
