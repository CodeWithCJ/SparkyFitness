import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { FoodPhotoEstimateResponse } from '@workspace/shared';
import i18n from '../../../src/localization/i18n';
import translations from '../../../src/localization/locales/en/translation.json';
import MealEstimateCard, {
  readMealEstimateToolResult,
} from '../../../src/components/chat/MealEstimateCard';

beforeAll(() =>
  i18n.addResourceBundle('en', 'translation', translations, true, true)
);

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => ({ navigate: mockNavigate }),
}));

let mockMessages: unknown[] = [];
jest.mock('@assistant-ui/react-native', () => ({
  useAui: () => ({
    thread: () => ({ getState: () => ({ messages: mockMessages }) }),
    message: () => ({ getState: () => ({ id: 'estimate' }) }),
  }),
}));

const mockChatPhotosToFiles = jest.fn((sources: readonly string[]) =>
  sources.map((source) => `file:///${source}`)
);
jest.mock('../../../src/utils/chatPhotoFiles', () => ({
  chatPhotosToFiles: (sources: readonly string[]) =>
    mockChatPhotosToFiles(sources),
}));

const userPhoto = (id: string, ...images: string[]) => ({
  id,
  role: 'user',
  content: [{ type: 'text', text: 'my lunch' }],
  attachments: images.map((image) => ({ content: [{ type: 'image', image }] })),
});
const estimateMessage = { id: 'estimate', role: 'assistant', content: [] };

let mockMealTypesLoading = false;
jest.mock('../../../src/hooks/useMealTypes', () => ({
  useMealTypes: () => ({
    isLoading: mockMealTypesLoading,
    mealTypes: mockMealTypesLoading
      ? []
      : [
          { id: 'mt-breakfast', name: 'breakfast' },
          { id: 'mt-lunch', name: 'lunch' },
        ],
    defaultMealTypeId: 'mt-breakfast',
  }),
}));

const macros = {
  fiber_g: 0,
  sugar_g: 0,
};

const estimate: FoodPhotoEstimateResponse = {
  meal_summary: 'Chicken Cheddar Greens',
  overall_confidence: 'medium',
  confidence_reason: '',
  items: [
    {
      name: 'Grilled Chicken Breast',
      estimated_grams: 85,
      portion_description: 'half a breast',
      preparation: 'grilled',
      calories_kcal: 140,
      protein_g: 26.4,
      carbs_g: 0,
      fat_g: 3.1,
      ...macros,
      item_confidence: 'medium',
      assumptions: [],
    },
    {
      name: 'Cheddar Cheese',
      estimated_grams: 20,
      portion_description: 'a slice',
      preparation: '',
      calories_kcal: 81,
      protein_g: 5,
      carbs_g: 0.3,
      fat_g: 6.6,
      ...macros,
      item_confidence: 'medium',
      assumptions: [],
    },
  ],
  totals: {
    calories_kcal: 221,
    protein_g: 31.4,
    carbs_g: 0.3,
    fat_g: 9.7,
    total_grams: 105,
    ...macros,
  },
  user_weight_reconciliation: '',
  clarifying_questions: [],
} as unknown as FoodPhotoEstimateResponse;

const toolPart = (overrides: Record<string, unknown> = {}) => ({
  toolName: 'sparky_estimate_meal_description',
  isError: false,
  result: {
    text: 'Meal estimate',
    estimate,
    meal_type: 'lunch',
    entry_date: '2026-12-20',
  },
  ...overrides,
});

describe('readMealEstimateToolResult', () => {
  it('reads the estimate, meal type and day from a finished estimate tool', () => {
    const read = readMealEstimateToolResult(toolPart());
    expect(read?.estimate.meal_summary).toBe('Chicken Cheddar Greens');
    expect(read?.mealType).toBe('lunch');
    expect(read?.entryDate).toBe('2026-12-20');
  });

  it('also reads the photo tool', () => {
    expect(
      readMealEstimateToolResult(
        toolPart({ toolName: 'sparky_analyze_food_image' })
      )
    ).not.toBeNull();
  });

  it('ignores other tools, errors, running calls and text results', () => {
    expect(
      readMealEstimateToolResult(toolPart({ toolName: 'sparky_manage_food' }))
    ).toBeNull();
    expect(readMealEstimateToolResult(toolPart({ isError: true }))).toBeNull();
    expect(
      readMealEstimateToolResult(toolPart({ result: undefined }))
    ).toBeNull();
    expect(
      readMealEstimateToolResult(
        toolPart({ result: '❌ Error analyzing image' })
      )
    ).toBeNull();
    expect(
      readMealEstimateToolResult(toolPart({ result: { estimate: {} } }))
    ).toBeNull();
  });

  it('drops a malformed day', () => {
    const read = readMealEstimateToolResult(
      toolPart({
        result: { estimate, meal_type: '', entry_date: 'yesterday' },
      })
    );
    expect(read?.entryDate).toBeNull();
    expect(read?.mealType).toBeNull();
  });
});

describe('MealEstimateCard', () => {
  beforeEach(() => {
    mockNavigate.mockClear();
    mockChatPhotosToFiles.mockClear();
    mockMessages = [];
    mockMealTypesLoading = false;
  });

  it('waits for the meal types before opening the review of a named meal', () => {
    mockMealTypesLoading = true;
    const read = readMealEstimateToolResult(toolPart());
    render(<MealEstimateCard result={read!} />);
    fireEvent.press(screen.getByTestId('meal-estimate-review'));
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('shows the dish, totals and ingredients', () => {
    const read = readMealEstimateToolResult(toolPart());
    render(<MealEstimateCard result={read!} />);
    expect(screen.getByText('Chicken Cheddar Greens')).toBeTruthy();
    expect(screen.getByText('Grilled Chicken Breast')).toBeTruthy();
    expect(screen.getByText('Cheddar Cheese')).toBeTruthy();
    expect(screen.getByText(/221 kcal/)).toBeTruthy();
  });

  it('opens the photo flow review screen with the estimate, day and meal type', () => {
    const read = readMealEstimateToolResult(toolPart());
    render(<MealEstimateCard result={read!} />);
    fireEvent.press(screen.getByTestId('meal-estimate-review'));
    expect(mockNavigate).toHaveBeenCalledWith('FoodPhotoFlow', {
      screen: 'EstimateReview',
      params: {
        estimate: read!.estimate,
        request: {},
        date: '2026-12-20',
        mealTypeId: 'mt-lunch',
      },
    });
  });

  it('leaves the day and meal type to the review screen when the tool gave none', () => {
    const read = readMealEstimateToolResult(toolPart({ result: { estimate } }));
    render(<MealEstimateCard result={read!} />);
    fireEvent.press(screen.getByTestId('meal-estimate-review'));
    expect(mockNavigate).toHaveBeenCalledWith('FoodPhotoFlow', {
      screen: 'EstimateReview',
      params: { estimate: read!.estimate, request: {} },
    });
  });

  const openedPhotoUris = (toolName: string) => {
    const read = readMealEstimateToolResult(toolPart({ toolName }));
    render(<MealEstimateCard result={read!} />);
    fireEvent.press(screen.getByTestId('meal-estimate-review'));
    expect(mockNavigate).toHaveBeenCalledTimes(1);
    return mockNavigate.mock.calls[0][1].params.photoUris;
  };

  it('passes on every photo the estimate was made from (#4766)', () => {
    mockMessages = [
      userPhoto('u0', 'older'),
      userPhoto('u1', 'plate', 'side'),
      estimateMessage,
    ];
    expect(openedPhotoUris('sparky_analyze_food_image')).toEqual([
      'file:///plate',
      'file:///side',
    ]);
  });

  it('never takes a photo sent after the estimate', () => {
    mockMessages = [
      userPhoto('u1', 'plate'),
      estimateMessage,
      userPhoto('u2', 'newer'),
    ];
    expect(openedPhotoUris('sparky_analyze_food_image')).toEqual([
      'file:///plate',
    ]);
  });

  it('gives a meal described in words no earlier photo', () => {
    mockMessages = [userPhoto('u1', 'plate'), estimateMessage];
    expect(openedPhotoUris('sparky_estimate_meal_description')).toBeUndefined();
    expect(mockChatPhotosToFiles).not.toHaveBeenCalled();
  });

  it('still opens the review when the photo cannot be prepared', () => {
    mockMessages = [userPhoto('u1', 'plate'), estimateMessage];
    mockChatPhotosToFiles.mockReturnValueOnce([]);
    expect(openedPhotoUris('sparky_analyze_food_image')).toBeUndefined();
  });
});
