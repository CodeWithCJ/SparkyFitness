import '../hooks/queryTestUtils';
import React from 'react';
import { Alert } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { ShoppingListItem } from '@workspace/shared';
import ShoppingListScreen from '../../src/screens/ShoppingListScreen';
import {
  addShoppingListItems,
  clearShoppingList,
  deleteShoppingListItem,
  fetchShoppingList,
  updateShoppingListItem,
} from '../../src/services/api/shoppingListApi';

jest.mock('../../src/services/api/shoppingListApi', () => ({
  fetchShoppingList: jest.fn(),
  addShoppingListItems: jest.fn(),
  addMealToShoppingList: jest.fn(),
  updateShoppingListItem: jest.fn(),
  deleteShoppingListItem: jest.fn(),
  clearShoppingList: jest.fn(),
}));
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));
jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: () => 0,
}));
jest.mock('../../src/components/Icon', () => () => null);
jest.mock('../../src/hooks/useRefetchOnFocus', () => ({
  useRefetchOnFocus: jest.fn(),
}));

const line = (overrides: Partial<ShoppingListItem>): ShoppingListItem => ({
  id: 'i1',
  name: 'Milk',
  quantity: 1,
  unit: 'l',
  checked: false,
  food_id: null,
  meal_id: null,
  meal_name: null,
  created_at: '2026-11-29T00:00:00.000Z',
  ...overrides,
});

function renderScreen() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  return render(
    <QueryClientProvider client={client}>
      <SafeAreaProvider
        initialMetrics={{
          insets: { top: 0, bottom: 0, left: 0, right: 0 },
          frame: { x: 0, y: 0, width: 390, height: 844 },
        }}
      >
        <ShoppingListScreen
          navigation={{} as never}
          route={{ key: 'list', name: 'ShoppingList', params: undefined }}
        />
      </SafeAreaProvider>
    </QueryClientProvider>
  );
}

describe('ShoppingListScreen', () => {
  beforeEach(() => jest.clearAllMocks());

  it('lists open lines first and ticked ones in the basket', async () => {
    jest.mocked(fetchShoppingList).mockResolvedValue({
      items: [
        line({ id: 'a', name: 'Eggs', quantity: 6, unit: null }),
        line({
          id: 'b',
          name: 'Salmon',
          quantity: 400,
          unit: 'g',
          meal_name: 'Lemon Salmon',
          checked: true,
        }),
      ],
    });
    const screen = renderScreen();
    expect(await screen.findByText('Eggs')).toBeTruthy();
    expect(screen.getByText('6')).toBeTruthy();
    expect(screen.getByText('In the basket (1)')).toBeTruthy();
    expect(screen.getByText('For Lemon Salmon')).toBeTruthy();
    expect(screen.getByText('400 g')).toBeTruthy();
  });

  it('reads a typed line into a name, amount and unit', async () => {
    jest.mocked(fetchShoppingList).mockResolvedValue({ items: [] });
    jest.mocked(addShoppingListItems).mockImplementation(async () => {
      // The list is read again once the add settles.
      jest
        .mocked(fetchShoppingList)
        .mockResolvedValue({ items: [line({ quantity: 2 })] });
      return { items: [line({ quantity: 2 })] };
    });
    const screen = renderScreen();
    await screen.findByText(/Nothing to buy/);

    fireEvent.changeText(screen.getByLabelText('Add an item'), '2 l milk');
    fireEvent.press(screen.getByText('Add'));
    await waitFor(() =>
      expect(addShoppingListItems).toHaveBeenCalledWith([
        { name: 'milk', quantity: 2, unit: 'l' },
      ])
    );
    expect(await screen.findByText('Milk')).toBeTruthy();
  });

  it('ticks, removes and clears lines', async () => {
    jest.mocked(fetchShoppingList).mockResolvedValue({ items: [line({})] });
    jest
      .mocked(updateShoppingListItem)
      .mockResolvedValue(line({ checked: true }));
    jest.mocked(deleteShoppingListItem).mockResolvedValue(undefined);
    jest.mocked(clearShoppingList).mockResolvedValue({ deleted: 1 });
    const alert = jest.spyOn(Alert, 'alert');
    const screen = renderScreen();

    fireEvent.press(await screen.findByRole('checkbox'));
    await waitFor(() =>
      expect(updateShoppingListItem).toHaveBeenCalledWith('i1', {
        checked: true,
      })
    );

    fireEvent.press(screen.getByLabelText('Remove Milk'));
    await waitFor(() =>
      expect(deleteShoppingListItem).toHaveBeenCalledWith('i1')
    );

    jest.mocked(fetchShoppingList).mockResolvedValue({ items: [line({})] });
    await screen.findByText('Clear list');
    fireEvent.press(screen.getByText('Clear list'));
    const buttons = alert.mock.calls[0]?.[2] ?? [];
    buttons.find((b) => b.style === 'destructive')?.onPress?.();
    await waitFor(() => expect(clearShoppingList).toHaveBeenCalledWith('all'));
  });
});
