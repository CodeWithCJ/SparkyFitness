import React, { type PropsWithChildren } from 'react';
import { Alert } from 'react-native';
import Toast from 'react-native-toast-message';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useDiaryEntrySelection } from '../../src/hooks/useDiaryEntrySelection';
import { serverConfigsQueryKey } from '../../src/hooks/queryKeys';
import { beginAccountChange } from '../../src/offline/accountGeneration';
import { notifyAccountChanged } from '../../src/offline/events';
import { ApiError } from '../../src/services/api/errors';
import {
  getActiveServerConfig,
  type ServerConfig,
} from '../../src/services/storage';
import {
  deleteDiaryEntries,
  deleteFoodEntry,
  moveDiaryEntries,
} from '../../src/services/api/foodEntriesApi';
import { deleteFoodEntryMeal } from '../../src/services/api/foodEntryMealsApi';
import type { FoodEntry } from '../../src/types/foodEntries';

jest.mock('../../src/services/storage', () => ({
  getActiveServerConfig: jest.fn().mockResolvedValue({ id: 'other-server' }),
}));
jest.mock('../../src/services/api/foodEntriesApi', () => ({
  deleteDiaryEntries: jest.fn(),
  deleteFoodEntry: jest.fn(),
  moveDiaryEntries: jest.fn(),
}));
jest.mock('../../src/services/api/foodEntryMealsApi', () => ({
  deleteFoodEntryMeal: jest.fn(),
}));
jest.mock('../../src/offline/foodEntryUpdateHandOver', () => ({
  dropSupersededUpdate: jest.fn().mockResolvedValue(undefined),
}));

const date = '2026-11-24';
const targetDate = '2026-11-25';
const displayedServer: ServerConfig = {
  id: 'test-server',
  url: 'http://example.invalid',
  apiKey: 'test-key',
};

function food(id: string, meal?: string): FoodEntry {
  return {
    id,
    food_name: id,
    entry_date: date,
    meal_type: 'Breakfast',
    meal_type_id: 'breakfast',
    quantity: 1,
    unit: 'serving',
    serving_size: 1,
    calories: 100,
    food_entry_meal_id: meal,
  };
}

const oats = food('Oats');
const banana = food('Banana');
const coffee = food('Coffee');
const ingredient1 = food('A', 'group');
const ingredient2 = food('B', 'group');
const all = [oats, banana, coffee, ingredient1, ingredient2];

function renderSelection(entries = all) {
  const client = new QueryClient();
  const moveSheetRef = { current: null };
  client.setQueryData(serverConfigsQueryKey, { activeConfig: displayedServer });
  const rendered = renderHook(
    () =>
      useDiaryEntrySelection({ date, entries, enabled: true, moveSheetRef }),
    {
      wrapper: ({ children }: PropsWithChildren) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    }
  );
  return { ...rendered, client };
}

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

it('moves only the selected entries and refreshes the selection on success', async () => {
  const { result } = renderSelection();
  act(() => result.current.rowSelection(oats)?.onToggle?.());
  expect(result.current.selectedCount).toBe(1);
  act(() => result.current.rowSelection(banana)?.onToggle?.());
  expect(result.current.selectedCount).toBe(2);
  act(() => result.current.openMove());

  expect(result.current.move.isDestinationDisabled(date, 'breakfast')).toBe(
    true
  );
  expect(
    result.current.move.isDestinationDisabled(targetDate, 'breakfast')
  ).toBe(false);

  act(() => result.current.move.onConfirm(targetDate, 'dinner'));

  await waitFor(() => expect(result.current.isSelecting).toBe(false));
  expect(moveDiaryEntries).toHaveBeenCalledWith(
    {
      sourceDate: date,
      targetDate,
      targetMealTypeId: 'dinner',
      foodEntryIds: ['Oats', 'Banana'],
      loggedMealIds: [],
    },
    displayedServer
  );
  expect(getActiveServerConfig).not.toHaveBeenCalled();
});

it('starts a new selection after an account change on the mounted diary', async () => {
  const { client, result } = renderSelection();
  act(() => result.current.rowSelection(oats)?.onToggle?.());
  expect(result.current.selectedCount).toBe(1);

  const nextServer = { ...displayedServer, id: 'next-server' };
  await act(async () => {
    await beginAccountChange(async () => true);
    client.setQueryData(serverConfigsQueryKey, { activeConfig: nextServer });
    notifyAccountChanged();
  });

  expect(result.current.isSelecting).toBe(false);
  act(() => result.current.rowSelection(banana)?.onToggle?.());
  act(() => result.current.openMove());
  act(() => result.current.move.onConfirm(targetDate, 'dinner'));

  await waitFor(() => expect(result.current.isSelecting).toBe(false));
  expect(moveDiaryEntries).toHaveBeenCalledWith(
    expect.objectContaining({ foodEntryIds: ['Banana'] }),
    nextServer
  );
});

it('moves a whole diary meal and includes a logged meal only once', async () => {
  const { result } = renderSelection();
  act(() => result.current.openMove(all));
  act(() => result.current.move.onConfirm(date, 'dinner'));

  await waitFor(() => expect(result.current.isPending).toBe(false));
  expect(moveDiaryEntries).toHaveBeenCalledWith(
    {
      sourceDate: date,
      targetDate: date,
      targetMealTypeId: 'dinner',
      foodEntryIds: ['Oats', 'Banana', 'Coffee'],
      loggedMealIds: ['group'],
    },
    displayedServer
  );
});

it('does not write when the picker, delete confirmation, or selection is cancelled', () => {
  const { result } = renderSelection();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  act(() => result.current.rowSelection(coffee)?.onToggle?.());
  act(() => result.current.openMove());
  act(() => result.current.move.onDismiss());
  expect(result.current.selectedCount).toBe(1);

  act(() => result.current.confirmDelete());
  expect(alert.mock.calls[0][2]?.[0].style).toBe('cancel');
  act(() => result.current.cancelSelection());

  expect(result.current.isSelecting).toBe(false);
  expect(moveDiaryEntries).not.toHaveBeenCalled();
  expect(deleteDiaryEntries).not.toHaveBeenCalled();
  expect(deleteFoodEntry).not.toHaveBeenCalled();
  expect(deleteFoodEntryMeal).not.toHaveBeenCalled();
});

it('submits one mixed selection, keeps it on failure and clears it on success', async () => {
  const { result } = renderSelection();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest
    .mocked(deleteDiaryEntries)
    .mockRejectedValueOnce(new Error('Unavailable'));

  act(() => result.current.rowSelection(oats)?.onToggle?.());
  act(() => result.current.rowSelection(ingredient1)?.onToggle?.());
  expect(result.current.selectedCount).toBe(2);
  expect(result.current.rowSelection(ingredient2)?.selected).toBe(true);

  act(() => result.current.confirmDelete());
  act(() => alert.mock.calls[0][2]?.[1].onPress?.());
  await waitFor(() => expect(result.current.isPending).toBe(false));
  expect(deleteDiaryEntries).toHaveBeenCalledTimes(1);
  expect(deleteDiaryEntries).toHaveBeenCalledWith(
    { sourceDate: date, foodEntryIds: ['Oats'], loggedMealIds: ['group'] },
    displayedServer
  );
  expect(result.current.selectedCount).toBe(2);
  expect(result.current.rowSelection(oats)?.selected).toBe(true);
  expect(result.current.rowSelection(ingredient1)?.selected).toBe(true);

  act(() => result.current.confirmDelete());
  act(() => alert.mock.calls[1][2]?.[1].onPress?.());
  await waitFor(() => expect(result.current.isSelecting).toBe(false));
  expect(deleteDiaryEntries).toHaveBeenCalledTimes(2);
  expect(deleteFoodEntry).not.toHaveBeenCalled();
  expect(deleteFoodEntryMeal).not.toHaveBeenCalled();
});

it.each([
  [
    '<html><pre>Cannot POST /api/food-entries/delete-selected</pre></html>',
    'Update the server to delete selected entries.',
  ],
  ['missing upstream', 'Check the diary before trying again.'],
])(
  'keeps the selection and gives the right advice for a delete 404 with %s',
  async (body, advice) => {
    const { result } = renderSelection();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    jest
      .mocked(deleteDiaryEntries)
      .mockRejectedValueOnce(new ApiError('Not found', 404, body));

    act(() => result.current.rowSelection(oats)?.onToggle?.());
    act(() => result.current.confirmDelete());
    act(() => alert.mock.calls[0][2]?.[1].onPress?.());
    await waitFor(() => expect(result.current.isPending).toBe(false));

    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({ text2: advice })
    );
    expect(result.current.rowSelection(oats)?.selected).toBe(true);
  }
);

it('ignores a delete confirmation from the previous account', async () => {
  const { result } = renderSelection();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  act(() => result.current.rowSelection(oats)?.onToggle?.());
  act(() => result.current.confirmDelete());
  await act(async () => {
    await beginAccountChange(async () => true);
    notifyAccountChanged();
  });
  act(() => alert.mock.calls[0][2]?.[1].onPress?.());
  expect(deleteDiaryEntries).not.toHaveBeenCalled();
});
