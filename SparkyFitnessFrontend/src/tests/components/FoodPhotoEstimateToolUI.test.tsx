import type { ComponentProps } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { FoodPhotoEstimateResponse } from '@workspace/shared';

const state = {
  thread: {
    messages: [
      {
        id: 'user-1',
        role: 'user',
        content: [{ type: 'image', image: 'data:image/png;base64,AAAA' }],
      },
      { id: 'assistant-1', role: 'assistant', content: [] },
    ],
  },
  message: { id: 'assistant-1' },
};

jest.mock('@assistant-ui/react', () => ({
  useAuiState: (selector: (s: typeof state) => unknown) => selector(state),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    timezone: 'UTC',
    energyUnit: 'kcal',
    convertEnergy: (value: number) => value,
    getEnergyUnitString: () => 'kcal',
  }),
}));
jest.mock('@/hooks/Diary/useMealTypes', () => ({
  useMealTypes: () => ({
    data: [{ name: 'lunch', is_visible: true }],
  }),
}));
jest.mock('@/hooks/Diary/useFoodEntries', () => ({
  useSetFoodEntryImagesMutation: () => ({ mutateAsync: jest.fn() }),
  useSetFoodEntryMealImagesMutation: () => ({ mutateAsync: jest.fn() }),
}));
jest.mock('@/hooks/useInvalidateKeys', () => ({
  useDiaryInvalidation: () => jest.fn(),
}));
const mockLogEstimate = jest.fn();
jest.mock('@/hooks/Foods/useFoodPhotoEstimate', () => ({
  useLogFoodPhotoEstimate: () => ({
    mutateAsync: mockLogEstimate,
    isPending: false,
  }),
}));
jest.mock('@/components/MealBuilder', () => () => null);

import { FoodPhotoEstimateToolUI } from '@/components/ai/FoodPhotoEstimateToolUI';

const estimate: FoodPhotoEstimateResponse = {
  meal_summary: 'Eggs and toast',
  overall_confidence: 'high',
  confidence_reason: '',
  items: [
    {
      name: 'Eggs',
      estimated_grams: 100,
      portion_description: '2 eggs',
      preparation: 'scrambled',
      calories_kcal: 150,
      protein_g: 12,
      carbs_g: 2,
      fat_g: 10,
      fiber_g: 0,
      sugar_g: 1,
      item_confidence: 'high',
      assumptions: [],
    },
  ],
  totals: {
    calories_kcal: 150,
    protein_g: 12,
    carbs_g: 2,
    fat_g: 10,
    fiber_g: 0,
    sugar_g: 1,
    total_grams: 100,
  },
  user_weight_reconciliation: '',
  clarifying_questions: [],
};

const propsFor = (toolName: string) =>
  ({
    toolName,
    toolCallId: 'call',
    args: {},
    argsText: '{}',
    result: { estimate },
    status: { type: 'complete' },
  }) as unknown as ComponentProps<typeof FoodPhotoEstimateToolUI>;

const propsWithEmptySummary = (toolName: string) =>
  ({
    ...propsFor(toolName),
    result: { estimate: { ...estimate, meal_summary: '' } },
  }) as unknown as ComponentProps<typeof FoodPhotoEstimateToolUI>;

beforeEach(() => {
  mockLogEstimate.mockReset();
});

describe('FoodPhotoEstimateToolUI for a described meal', () => {
  it('shows no photo-attach toggle for the text tool even with an earlier image', () => {
    const { container } = render(
      <FoodPhotoEstimateToolUI
        {...propsFor('sparky_estimate_meal_description')}
      />
    );
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByText('Meal Estimate')).toBeInTheDocument();
    expect(
      container.querySelector('.lucide-utensils-crossed')
    ).toBeInTheDocument();
    expect(container.querySelector('.lucide-camera')).not.toBeInTheDocument();
    expect(screen.getByText(/log it again later/)).toBeInTheDocument();
    expect(screen.queryByText(/without a photo/)).not.toBeInTheDocument();
  });

  it('still offers the photo-attach toggle for the photo tool', () => {
    const { container } = render(
      <FoodPhotoEstimateToolUI {...propsFor('sparky_analyze_food_image')} />
    );
    expect(screen.getByRole('checkbox')).toBeInTheDocument();
    expect(screen.getByText('Meal Photo Estimate')).toBeInTheDocument();
    expect(container.querySelector('.lucide-camera')).toBeInTheDocument();
    expect(
      container.querySelector('.lucide-utensils-crossed')
    ).not.toBeInTheDocument();
    expect(screen.getByText(/without a photo/)).toBeInTheDocument();
  });

  it('uses "Meal" as the fallback name for the text tool only', () => {
    render(
      <FoodPhotoEstimateToolUI
        {...propsWithEmptySummary('sparky_estimate_meal_description')}
      />
    );
    expect(screen.getByDisplayValue('Meal')).toBeInTheDocument();
  });

  it('keeps "Photo Meal" as the fallback name for the photo tool', () => {
    render(
      <FoodPhotoEstimateToolUI
        {...propsWithEmptySummary('sparky_analyze_food_image')}
      />
    );
    expect(screen.getByDisplayValue('Photo Meal')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Meal')).not.toBeInTheDocument();
  });

  it('keeps "Photo estimate" as the saved photo fallback and uses "Meal" for text', async () => {
    const originalMessages = state.thread.messages;
    state.thread.messages = [
      { id: 'assistant-1', role: 'assistant', content: [] },
    ];
    mockLogEstimate.mockResolvedValue({
      food_entry_meal_id: null,
      food_entry_ids: ['entry-1'],
    });
    try {
      const photo = render(
        <FoodPhotoEstimateToolUI
          {...propsWithEmptySummary('sparky_analyze_food_image')}
        />
      );
      fireEvent.change(screen.getByDisplayValue('Photo Meal'), {
        target: { value: '' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Log to Diary' }));
      await waitFor(() => expect(mockLogEstimate).toHaveBeenCalledTimes(1));
      expect(mockLogEstimate.mock.calls[0][0]).toMatchObject({
        name: 'Photo estimate',
        save_as_meal: { name: 'Photo estimate' },
      });
      photo.unmount();

      mockLogEstimate.mockClear();
      render(
        <FoodPhotoEstimateToolUI
          {...propsWithEmptySummary('sparky_estimate_meal_description')}
        />
      );
      fireEvent.change(screen.getByDisplayValue('Meal'), {
        target: { value: '' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Log to Diary' }));
      await waitFor(() => expect(mockLogEstimate).toHaveBeenCalledTimes(1));
      expect(mockLogEstimate.mock.calls[0][0]).toMatchObject({
        name: 'Meal',
        save_as_meal: { name: 'Meal' },
      });
    } finally {
      state.thread.messages = originalMessages;
    }
  });
});
