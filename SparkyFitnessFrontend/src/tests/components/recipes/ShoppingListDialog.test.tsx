import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ShoppingListItem } from '@workspace/shared';
import { ShoppingListDialog } from '@/components/recipes/ShoppingListDialog';
import * as api from '@/api/Foods/shoppingListService';

jest.mock('@/api/Foods/shoppingListService', () => ({
  fetchShoppingList: jest.fn(),
  addShoppingListItems: jest.fn(),
  addMealToShoppingList: jest.fn(),
  updateShoppingListItem: jest.fn(),
  deleteShoppingListItem: jest.fn(),
  clearShoppingList: jest.fn(),
}));

jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ activeUserId: 'user-1' }),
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

function renderDialog() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ShoppingListDialog open onOpenChange={jest.fn()} />
    </QueryClientProvider>
  );
}

describe('ShoppingListDialog', () => {
  beforeEach(() => jest.clearAllMocks());

  it('shows open and ticked lines and ticks one off', async () => {
    jest.mocked(api.fetchShoppingList).mockResolvedValue({
      items: [
        line({}),
        line({ id: 'i2', name: 'Salmon', checked: true, meal_name: 'Dinner' }),
      ],
    });
    jest
      .mocked(api.updateShoppingListItem)
      .mockResolvedValue(line({ checked: true }));
    renderDialog();
    expect(await screen.findByText('Milk')).toBeTruthy();
    expect(screen.getByText('In the basket (1)')).toBeTruthy();
    expect(screen.getByText('For Dinner')).toBeTruthy();

    fireEvent.click(screen.getAllByRole('checkbox')[0]!);
    await waitFor(() =>
      expect(api.updateShoppingListItem).toHaveBeenCalledWith('i1', {
        checked: true,
      })
    );
  });

  it('reads a typed line into a name, amount and unit', async () => {
    jest.mocked(api.fetchShoppingList).mockResolvedValue({ items: [] });
    jest.mocked(api.addShoppingListItems).mockResolvedValue({ items: [] });
    renderDialog();
    await screen.findByText(/Nothing to buy/);
    fireEvent.change(screen.getByLabelText('Add an item'), {
      target: { value: '500 g flour' },
    });
    fireEvent.click(screen.getByText('Add'));
    await waitFor(() =>
      expect(api.addShoppingListItems).toHaveBeenCalledWith([
        { name: 'flour', quantity: 500, unit: 'g' },
      ])
    );
  });
});
