import { fireEvent, render } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import DiaryMealSections from '../../src/components/DiaryMealSections';
import type { MealType } from '../../src/types/mealTypes';
import type { FoodEntry } from '../../src/types/foodEntries';
import { useFoodEntriesRange } from '../../src/hooks/useFoodEntriesRange';

const mockCopy = jest.fn();
const mockChoice = {
  retry: undefined as (() => void) | undefined,
  visible: true,
  enabled: false,
  skipPrompt: true,
  change: jest.fn(),
};
jest.mock('../../src/hooks/useCopyTime', () => ({
  useCopyTime: () => mockChoice,
}));

jest.mock('../../src/hooks/useCopyFromYesterday', () => ({
  useCopyFromYesterday: () => ({
    copyFromYesterday: mockCopy,
    isPending: false,
  }),
}));
jest.mock('../../src/hooks/useFoodEntriesRange', () => ({
  useFoodEntriesRange: jest.fn(),
}));
jest.mock('../../src/components/SwipeableFoodRow', () => () => null);

const types = ['breakfast', 'Brunch', 'lunch', 'dinner', 'snacks'].map(
  (name, i): MealType => ({
    id: 'meal-' + i,
    name,
    user_id: name === 'Brunch' ? 'user-1' : null,
    sort_order: i,
    is_visible: true,
    show_in_quick_log: true,
    created_at: '',
  })
);
const oats: FoodEntry = {
  id: 'oats',
  meal_type_id: types[0].id,
  meal_type: 'breakfast',
  food_name: 'Oats',
  quantity: 1,
  unit: 'g',
  serving_size: 100,
  calories: 390,
  entry_date: '2026-02-28',
};

it('opens food search in an empty meal and offers only the matching previous meal', () => {
  const search = jest.fn();
  jest.mocked(useFoodEntriesRange).mockReturnValue({
    data: [oats],
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  });
  const client = new QueryClient();
  const content = (entries: FoodEntry[], offline = false) => (
    <QueryClientProvider client={client}>
      <DiaryMealSections
        offline={offline}
        foodEntries={entries}
        mealTypes={types}
        date="2026-03-01"
        onSearch={search}
      />
    </QueryClientProvider>
  );
  const view = render(content([]));
  expect(useFoodEntriesRange).toHaveBeenCalledWith({
    enabled: true,
    startDate: '2026-02-28',
    endDate: '2026-02-28',
  });
  expect(view.getAllByRole('button', { name: /, Add Food$/ })).toHaveLength(
    types.length
  );
  fireEvent.press(view.getAllByRole('button', { name: /, Add Food$/ })[1]);
  expect(view.queryByText('Scan Food')).toBeNull();
  expect(search).toHaveBeenCalledWith(types[1].id);
  expect(view.getByText('Oats')).toBeTruthy();
  const copy = view.getByText('Copy from yesterday');
  expect(copy).toHaveProp('numberOfLines', 1);
  expect(view.getAllByRole('button', { name: /, Add Food$/ })[2]).toHaveProp(
    'hitSlop',
    8
  );
  fireEvent.press(copy);
  fireEvent.press(copy);
  expect(mockCopy).toHaveBeenCalledTimes(1);
  expect(mockCopy.mock.calls[0][0]).toEqual({
    kind: 'selected',
    mealIds: [types[0].id],
    targetDate: '2026-03-01',
  });
  view.rerender(content([{ ...oats, entry_date: '2026-03-01' }]));
  expect(view.queryByText('Copy from yesterday')).toBeNull();
  view.rerender(content([], true));
  expect(view.getAllByRole('button', { name: /, Add Food$/ })).toHaveLength(
    types.length
  );
  expect(view.queryByText('Copy from yesterday')).toBeNull();
  expect(useFoodEntriesRange).toHaveBeenLastCalledWith({
    enabled: false,
    startDate: '2026-02-28',
    endDate: '2026-02-28',
  });
});

it('confirms the inline shortcut before saving the local preference', () => {
  mockCopy.mockClear();
  mockChoice.skipPrompt = false;
  jest.mocked(useFoodEntriesRange).mockReturnValue({
    data: [oats],
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  });
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <DiaryMealSections
        foodEntries={[]}
        mealTypes={types}
        date="2026-03-01"
        onSearch={jest.fn()}
      />
    </QueryClientProvider>
  );
  expect(
    view.queryByText('Set eaten time to the current time of day')
  ).toBeNull();
  fireEvent.press(view.getByText('Copy from yesterday'));
  expect(mockCopy).not.toHaveBeenCalled();
  fireEvent(
    view.getByLabelText('Set eaten time to the current time of day'),
    'valueChange',
    true
  );
  fireEvent.press(view.getByText('Remember my choice and don’t ask again'));
  fireEvent.press(view.getByText('Copy'));
  expect(mockChoice.change).toHaveBeenCalledWith(true, true);
  expect(mockCopy.mock.calls[0][0].useCurrentTime).toBe(true);
});

it('offers retry in place of a blocked yesterday shortcut', () => {
  const retry = jest.fn();
  jest.mocked(useFoodEntriesRange).mockReturnValue({
    data: [oats],
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  });
  mockChoice.visible = false;
  mockChoice.retry = retry;
  try {
    const view = render(
      <QueryClientProvider client={new QueryClient()}>
        <DiaryMealSections
          foodEntries={[]}
          mealTypes={types}
          date="2026-03-01"
          onSearch={jest.fn()}
        />
      </QueryClientProvider>
    );
    expect(view.queryByText('Copy from yesterday')).toBeNull();
    fireEvent.press(view.getByText('Retry'));
    expect(retry).toHaveBeenCalledTimes(1);
  } finally {
    mockChoice.visible = true;
    mockChoice.retry = undefined;
  }
});
