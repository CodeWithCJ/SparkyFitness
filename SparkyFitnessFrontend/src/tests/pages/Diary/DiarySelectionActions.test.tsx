import '@testing-library/jest-dom';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { todayInZone } from '@workspace/shared';
import { apiCall } from '@/api/api';
import { toast } from '@/hooks/use-toast';
import MealCard from '@/pages/Diary/MealCard';
import DiarySelectionActions from '@/pages/Diary/DiarySelectionActions';
import type { DiarySelection } from '@/hooks/Diary/useDiarySelectionActions';
import type { FoodEntry } from '@/types/food';

const mockOwner = 'd2950e18-8c12-4ed4-aab1-05d43f5687dd';
const mockType = '7c24687e-6ec7-45ed-94d6-05e3f19063cd';
const food = 'a67017ed-e8b8-4006-ac0d-446deff6b93c';
const logged = '5263c377-23da-4fbd-9bfd-6f894c80c109';
const sourceDate = '2026-01-01';
let mockNarrow = false;
jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    nutrientDisplayPreferences: [],
    loggingLevel: 'ERROR',
    timezone: 'UTC',
    getDateRelationToToday: () => 'past',
    timeFormat: '24h',
  }),
}));
jest.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => mockNarrow }));
jest.mock('@/hooks/Diary/useMealTypes', () => ({
  useMealTypes: () => ({
    data: [{ id: mockType, name: 'Breakfast', default_time: '00:00' }],
  }),
}));
jest.mock('@/hooks/Diary/useFoodEntries', () => ({
  useCopyFoodEntriesFromYesterdayMutation: () => ({ mutate: jest.fn() }),
  useUpdateFoodEntryMutation: () => ({ mutateAsync: jest.fn() }),
  useUpdateFoodEntryMealMutation: () => ({ mutateAsync: jest.fn() }),
}));
jest.mock('@/components/FoodSearch/FoodSearch', () => () => null);
jest.mock('@/components/AllergenBadges', () => () => null);
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ activeUserId: mockOwner }),
}));
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'actor' } }),
}));
jest.mock('@/api/Auth/auth', () => ({
  fetchIdentityUser: async () => ({
    activeUserId: mockOwner,
    authenticatedUserId: 'actor',
  }),
}));
jest.mock('@/api/api', () => ({
  apiCall: jest.fn(),
  HttpApiError: jest.requireActual('@/api/api').HttpApiError,
}));
jest.mock('@/hooks/use-toast', () => ({ toast: jest.fn() }));

const api = jest.mocked(apiCall);
const totals = {
  calories: 100,
  protein: 1,
  carbs: 1,
  fat: 1,
  dietary_fiber: 1,
};
const common = {
  entry_date: sourceDate,
  meal_type: 'breakfast',
  quantity: 1,
  unit: 'cup',
};
function Breakfast() {
  const [selection, update] = useState<DiarySelection>({
    rows: null,
    busy: false,
  });
  return (
    <>
      <MealCard
        meal={{
          name: 'Breakfast',
          typeId: mockType,
          type: 'breakfast',
          selectedDate: sourceDate,
          entries: [
            { ...common, id: food, food_name: 'Oats' } as FoodEntry,
            { ...common, id: 'unselected', food_name: 'Coffee' } as FoodEntry,
            {
              ...common,
              id: logged,
              user_id: mockOwner,
              name: 'Shake',
              foods: [],
            },
          ],
        }}
        selection={selection}
        onSelectionChange={update}
        totals={totals}
        selectedDate={sourceDate}
        onFoodSelect={jest.fn()}
        onEditEntry={jest.fn()}
        onRemoveEntry={jest.fn()}
        getEntryNutrition={() => totals}
        onCopyClick={jest.fn()}
        onCopyFamilyClick={jest.fn()}
        onConvertToMealClick={jest.fn()}
        energyUnit="kcal"
        convertEnergy={(value) => value}
      />
      {selection.rows && (
        <DiarySelectionActions
          rows={selection.rows}
          sourceDate={sourceDate}
          timeChoice={{ enabled: false, change: jest.fn() }}
          busy={selection.busy}
          update={update}
        />
      )}
    </>
  );
}
const button = (name: string) => screen.getByRole('button', { name });
const checkbox = (name: string) =>
  screen.getByRole('checkbox', { name: 'Select ' + name });
function select(narrow = false) {
  mockNarrow = narrow;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Breakfast />
      </MemoryRouter>
    </QueryClientProvider>
  );
  fireEvent.click(button('Select'));
  expect(button('Copy')).toBeDisabled();
  fireEvent.click(checkbox('Oats'));
  fireEvent.click(checkbox('Coffee'));
  fireEvent.click(checkbox('Coffee'));
  fireEvent.click(checkbox('Shake'));
  expect(screen.getByText('2 selected')).toBeInTheDocument();
}
function confirm(name: string) {
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', { name })
  );
}
beforeEach(() => {
  jest.clearAllMocks();
  api
    .mockReset()
    .mockImplementation(async (url) =>
      url.endsWith('/capabilities')
        ? { atomic: true, entries: true }
        : { copied: 2, skippedEmpty: 0, replayed: false }
    );
});
it.each([false, true])(
  'copies just the checked rows at Now on narrow layout %s',
  async (narrow) => {
    select(narrow);
    fireEvent.click(button('Copy'));
    fireEvent.click(button('Now'));
    expect(screen.getByRole('switch')).toBeChecked();
    confirm('Copy');
    expect(await screen.findByRole('button', { name: 'Select' })).toBeEnabled();
    expect(api).toHaveBeenLastCalledWith(
      '/v2/meal-copies',
      expect.objectContaining({
        body: expect.objectContaining({
          kind: 'entries',
          sourceDate,
          targetDate: todayInZone('UTC'),
          targetMealTypeId: mockType,
          foodEntryIds: [food],
          loggedMealIds: [logged],
          useCurrentTime: true,
          expectedOwnerId: mockOwner,
        }),
      })
    );
  }
);
it('keeps selection and sends no copy on a whole-meal-only server', async () => {
  select();
  api.mockResolvedValueOnce({ atomic: true });
  fireEvent.click(button('Copy'));
  confirm('Copy');
  await waitFor(() => expect(checkbox('Oats')).toBeEnabled());
  expect(api).toHaveBeenCalledTimes(1);
  expect(toast).toHaveBeenCalledWith(
    expect.objectContaining({ title: 'Server update required' })
  );
});
it('moves selected rows together without changing their times', async () => {
  select();
  fireEvent.click(button('Move'));
  expect(screen.queryByRole('switch')).toBeNull();
  confirm('Move');
  expect(await screen.findByRole('button', { name: 'Select' })).toBeEnabled();
  expect(api).toHaveBeenCalledWith('/food-entries/move', {
    method: 'POST',
    body: {
      sourceDate,
      targetDate: todayInZone('UTC'),
      targetMealTypeId: mockType,
      foodEntryIds: [food],
      loggedMealIds: [logged],
    },
  });
});
it('confirms one atomic delete and keeps the full selection on failure', async () => {
  select();
  api
    .mockRejectedValueOnce(new Error('failed'))
    .mockResolvedValueOnce(undefined);
  fireEvent.click(button('Delete'));
  confirm('Cancel');
  expect(api).not.toHaveBeenCalled();
  fireEvent.click(button('Delete'));
  confirm('Delete');
  await waitFor(() => expect(checkbox('Oats')).toBeEnabled());
  expect(checkbox('Oats')).toBeChecked();
  expect(checkbox('Shake')).toBeChecked();
  expect(api).toHaveBeenCalledTimes(1);
  expect(api).toHaveBeenCalledWith('/food-entries/delete-selected', {
    method: 'POST',
    body: { sourceDate, foodEntryIds: [food], loggedMealIds: [logged] },
  });
  fireEvent.click(button('Delete'));
  confirm('Delete');
  expect(await screen.findByRole('button', { name: 'Select' })).toBeEnabled();
  expect(api).toHaveBeenCalledTimes(2);
  expect(api.mock.calls[1]).toEqual(api.mock.calls[0]);
});
