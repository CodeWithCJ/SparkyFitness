import React, { type PropsWithChildren } from 'react';
import { Alert } from 'react-native';
import Toast from 'react-native-toast-message';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useDiaryEntrySelection } from '../../src/hooks/useDiaryEntrySelection';
import { getDeviceTimezone } from '../../src/utils/dateUtils';
import {
  dailySummaryQueryKey,
  profileQueryKey,
  recentMealsQueryKeyRoot,
  serverConfigsQueryKey,
} from '../../src/hooks/queryKeys';
import { beginAccountChange } from '../../src/offline/accountGeneration';
import { notifyAccountChanged } from '../../src/offline/events';
import { ApiError } from '../../src/services/api/errors';
import {
  getActiveServerConfig,
  type ServerConfig,
} from '../../src/services/storage';
import {
  deleteDiaryEntries,
  canCopyMealsAtomically,
  submitMealCopy,
  updateFoodEntry,
  deleteFoodEntry,
  moveDiaryEntries,
} from '../../src/services/api/foodEntriesApi';
import {
  deleteFoodEntryMeal,
  updateFoodEntryMeal,
} from '../../src/services/api/foodEntryMealsApi';
import type { FoodEntry } from '../../src/types/foodEntries';

const mockOfferJump = jest.fn();
jest.mock('../../src/hooks/useOfferJumpToCopiedDay', () => ({
  useOfferJumpToCopiedDay: () => mockOfferJump,
}));
jest.mock('../../src/services/storage', () => ({
  getActiveServerConfig: jest.fn().mockResolvedValue({ id: 'other-server' }),
}));
jest.mock('../../src/services/api/foodEntriesApi', () => ({
  deleteDiaryEntries: jest.fn(),
  canCopyMealsAtomically: jest.fn().mockResolvedValue(true),
  submitMealCopy: jest
    .fn()
    .mockResolvedValue({ copied: 2, skippedEmpty: 0, replayed: false }),
  updateFoodEntry: jest.fn(),
  deleteFoodEntry: jest.fn(),
  moveDiaryEntries: jest.fn(),
}));
jest.mock('../../src/services/api/foodEntryMealsApi', () => ({
  deleteFoodEntryMeal: jest.fn(),
  updateFoodEntryMeal: jest.fn(),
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
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const sheet = { present: jest.fn(), dismiss: jest.fn() };
  const destinationSheetRef = { current: sheet };
  client.setQueryData(profileQueryKey, {
    id: 'e94280b5-466d-4ae0-8acf-ab95d35c4c76',
  });
  client.setQueryData(serverConfigsQueryKey, { activeConfig: displayedServer });
  const rendered = renderHook(
    (selectedDate: string) =>
      useDiaryEntrySelection({
        date: selectedDate,
        entries,
        enabled: true,
        destinationSheetRef,
      }),
    {
      initialProps: date,
      wrapper: ({ children }: PropsWithChildren) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    }
  );
  return { ...rendered, client, sheet };
}

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

it('dismisses only an open destination sheet when changing days or cancelling', () => {
  const { result, rerender, sheet } = renderSelection();
  rerender(targetDate);
  act(() => result.current.cancelSelection());
  rerender(date);
  expect(sheet.dismiss).not.toHaveBeenCalled();

  act(() => result.current.rowSelection(oats)?.onToggle?.());
  act(() => result.current.openCopy());
  expect(sheet.present).toHaveBeenCalledTimes(1);
  rerender(targetDate);
  expect(sheet.dismiss).toHaveBeenCalledTimes(1);
  expect(result.current.isSelecting).toBe(false);

  act(() => result.current.openMove(all));
  act(() => result.current.destination.onDismiss());
  act(() => result.current.cancelSelection());
  expect(sheet.dismiss).toHaveBeenCalledTimes(1);
});

it('moves only the selected entries and refreshes the selection on success', async () => {
  const { result } = renderSelection();
  act(() => result.current.rowSelection(oats)?.onToggle?.());
  expect(result.current.selectedCount).toBe(1);
  act(() => result.current.rowSelection(banana)?.onToggle?.());
  expect(result.current.selectedCount).toBe(2);
  act(() => result.current.openMove());

  expect(
    result.current.destination.isDestinationDisabled(date, 'breakfast')
  ).toBe(true);
  expect(
    result.current.destination.isDestinationDisabled(targetDate, 'breakfast')
  ).toBe(false);

  act(() => result.current.destination.onConfirm(targetDate, 'dinner'));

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
  act(() => result.current.destination.onConfirm(targetDate, 'dinner'));

  await waitFor(() => expect(result.current.isSelecting).toBe(false));
  expect(moveDiaryEntries).toHaveBeenCalledWith(
    expect.objectContaining({ foodEntryIds: ['Banana'] }),
    nextServer
  );
});

it('moves a whole diary meal and includes a logged meal only once', async () => {
  const { result } = renderSelection();
  act(() => result.current.openMove(all));
  act(() => result.current.destination.onConfirm(date, 'dinner'));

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
  act(() => result.current.destination.onDismiss());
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

const breakfastFood = food('fc179ffb-b359-477c-af9b-523c0afa01cd');
const loggedId = '6813d129-9fb8-4892-8b1d-e374ad9b2d93';
const lunch = {
  ...food('A', loggedId),
  meal_type: 'Lunch',
  meal_type_id: 'lunch',
};
const lunchSecond = { ...lunch, id: 'B' };
const targetMealTypeId = 'b902d91b-a635-4454-8b2d-1a86eb3bbdcc';

it('copies selected foods and whole logged meals atomically, then starts a fresh copy', async () => {
  jest.mocked(getActiveServerConfig).mockResolvedValue(displayedServer);
  const { result, sheet, client } = renderSelection([
    breakfastFood,
    banana,
    lunch,
    lunchSecond,
  ]);
  const invalidate = jest.spyOn(client, 'invalidateQueries');
  act(() => result.current.rowSelection(breakfastFood)?.onToggle?.());
  act(() => result.current.rowSelection(lunch)?.onToggle?.());
  expect(result.current.selectedCount).toBe(2);
  expect(result.current.rowSelection(lunchSecond)?.selected).toBe(true);
  act(() => result.current.openCopy());
  expect(sheet.present).toHaveBeenCalledWith(date, null, 'Breakfast');
  expect(result.current.destination).toMatchObject({ kind: 'copy', count: 2 });
  act(() =>
    result.current.destination.onConfirm(targetDate, targetMealTypeId, true)
  );
  await waitFor(() => expect(result.current.isSelecting).toBe(false));
  expect(canCopyMealsAtomically).toHaveBeenCalledWith(displayedServer, true);
  expect(submitMealCopy).toHaveBeenCalledTimes(1);
  expect(submitMealCopy).toHaveBeenCalledWith(
    {
      client_id: expect.any(String),
      expectedOwnerId: 'e94280b5-466d-4ae0-8acf-ab95d35c4c76',
      kind: 'entries',
      sourceDate: date,
      foodEntryIds: [breakfastFood.id],
      loggedMealIds: [loggedId],
      targetDate,
      targetMealTypeId,
      useCurrentTime: true,
      copyTimezone: getDeviceTimezone(),
    },
    displayedServer
  );
  expect(invalidate).toHaveBeenCalledWith(
    expect.objectContaining({ queryKey: dailySummaryQueryKey(targetDate) })
  );
  expect(invalidate).toHaveBeenCalledWith(
    expect.objectContaining({ queryKey: recentMealsQueryKeyRoot })
  );
  expect(sheet.dismiss).toHaveBeenCalledTimes(1);
  expect(mockOfferJump).toHaveBeenCalledWith(date, targetDate);
  expect(result.current.selectedCount).toBe(0);
  expect(moveDiaryEntries).not.toHaveBeenCalled();

  act(() => result.current.rowSelection(breakfastFood)?.onToggle?.());
  act(() => result.current.openCopy());
  expect(
    result.current.destination.isDestinationDisabled(date, 'breakfast')
  ).toBe(false);
  act(() =>
    result.current.destination.onConfirm(targetDate, targetMealTypeId, false)
  );
  await waitFor(() => expect(result.current.isSelecting).toBe(false));
  const calls = jest.mocked(submitMealCopy).mock.calls;
  expect(calls).toHaveLength(2);
  expect(calls[1][0]).toMatchObject({
    kind: 'entries',
    foodEntryIds: [breakfastFood.id],
    loggedMealIds: [],
    useCurrentTime: false,
  });
  expect(calls[1][0]).not.toHaveProperty('copyTimezone');
  expect(calls[1][0].client_id).not.toBe(calls[0][0].client_id);
  expect(sheet.dismiss).toHaveBeenCalledTimes(2);
});

it('retains the selection on an uncertain copy and clears it after a confirmed retry', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.mocked(getActiveServerConfig).mockResolvedValue(displayedServer);
  jest
    .mocked(submitMealCopy)
    .mockRejectedValueOnce(new Error('lost reply'))
    .mockResolvedValueOnce({ copied: 1, skippedEmpty: 0, replayed: true });
  const { result, sheet } = renderSelection([breakfastFood]);
  act(() => result.current.rowSelection(breakfastFood)?.onToggle?.());
  act(() => result.current.openCopy());
  act(() =>
    result.current.destination.onConfirm(targetDate, targetMealTypeId, true)
  );
  await waitFor(() => expect(submitMealCopy).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(result.current.isPending).toBe(false));
  expect(result.current.selectedCount).toBe(1);
  expect(sheet.dismiss).not.toHaveBeenCalled();
  act(() =>
    result.current.destination.onConfirm(targetDate, targetMealTypeId, false)
  );
  await waitFor(() => expect(alert).toHaveBeenCalled());
  expect(alert.mock.calls[0][1]).toContain('Selected entries');
  expect(alert.mock.calls[0][1]).toContain('Use current time');
  act(() => alert.mock.calls[0][2]?.[1].onPress?.());
  await waitFor(() => expect(result.current.isSelecting).toBe(false));
  const calls = jest.mocked(submitMealCopy).mock.calls;
  expect(calls).toHaveLength(2);
  expect(calls[1]).toEqual(calls[0]);
});

it('leaves an unsupported selection intact without writing individual entries', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.mocked(canCopyMealsAtomically).mockResolvedValueOnce(false);
  const { result } = renderSelection([breakfastFood]);
  act(() => result.current.rowSelection(breakfastFood)?.onToggle?.());
  act(() => result.current.openCopy());
  act(() =>
    result.current.destination.onConfirm(targetDate, targetMealTypeId, false)
  );
  await waitFor(() =>
    expect(alert).toHaveBeenCalledWith(
      'Server update required',
      expect.stringContaining('selected diary entries')
    )
  );
  expect(submitMealCopy).not.toHaveBeenCalled();
  expect(result.current.selectedCount).toBe(1);
});

it('sets the eaten time once per selected food or logged meal', async () => {
  const { result } = renderSelection();
  act(() => result.current.rowSelection(oats)?.onToggle?.());
  act(() => result.current.rowSelection(ingredient1)?.onToggle?.());
  act(() => result.current.applyTime('12:15'));
  await waitFor(() => expect(result.current.isSelecting).toBe(false));
  expect(updateFoodEntry).toHaveBeenCalledWith(
    oats.id,
    { entry_time: '12:15' },
    displayedServer
  );
  expect(updateFoodEntryMeal).toHaveBeenCalledTimes(1);
  expect(updateFoodEntryMeal).toHaveBeenCalledWith(
    'group',
    { entry_time: '12:15' },
    displayedServer
  );
});
