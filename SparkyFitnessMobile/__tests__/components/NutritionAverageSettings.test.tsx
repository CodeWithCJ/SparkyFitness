import { fireEvent, render, waitFor } from '@testing-library/react-native';
import NutritionAverageSettings from '../../src/components/reports/NutritionAverageSettings';
import {
  createTestQueryClient,
  createQueryWrapper,
} from '../hooks/queryTestUtils';
import { saveFoodStatus } from '../../src/services/api/nutritionCompletenessApi';
import { useAppPreferencesStore } from '../../src/stores/appPreferencesStore';
jest.mock('../../src/services/api/nutritionCompletenessApi', () => ({
  saveFoodStatus: jest.fn(async () => ({})),
}));
it('changes the filter and saves a food-only override for a past day', async () => {
  const rows = [
    {
      date: '2026-12-01',
      point: undefined,
      reason: 'belowGoal' as const,
      goal: 2000,
      status: null,
      dailyGoals: null,
    },
  ];
  const screen = render(<NutritionAverageSettings rows={rows} canEdit />, {
    wrapper: createQueryWrapper(createTestQueryClient()),
  });
  fireEvent.press(screen.getByText(/Review days/));
  fireEvent.press(screen.getByText('50%'));
  expect(useAppPreferencesStore.getState().nutritionMinimumPercent).toBe(50);
  fireEvent.press(screen.getByText('2026-12-01'));
  fireEvent.press(screen.getByText('Complete'));
  await waitFor(() => expect(saveFoodStatus).toHaveBeenCalled());
  expect(jest.mocked(saveFoodStatus).mock.calls[0][0]).toEqual({
    entryDate: '2026-12-01',
    status: 'complete',
  });
});
