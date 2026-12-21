import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import FoodDescribeScreen from '../../src/screens/FoodDescribeScreen';
import { useEstimateFoodPhoto } from '../../src/hooks/useEstimateFoodPhoto';
import type { FoodPhotoEstimateResponse } from '@workspace/shared';

jest.mock('../../src/hooks/useEstimateFoodPhoto', () => ({
  useEstimateFoodPhoto: jest.fn(),
}));

jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({
    preferences: mockPreferences,
    isLoading: false,
  }),
}));

jest.mock('../../src/hooks/useVoiceInputLifecycle', () => ({
  useVoiceInputLifecycle: jest.fn(),
}));

jest.mock('../../src/components/ServerGate', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));

jest.mock('react-native-toast-message', () => ({
  __esModule: true,
  default: { show: jest.fn() },
}));

let mockPreferences: { voice_input_enabled?: boolean } = {
  voice_input_enabled: true,
};

const speechHandlers: Record<string, (event: any) => void> = {};
let mockRecognitionAvailable = true;

jest.mock('expo-speech-recognition', () => ({
  __esModule: true,
  ExpoSpeechRecognitionModule: {
    isRecognitionAvailable: jest.fn(() => mockRecognitionAvailable),
    getPermissionsAsync: jest.fn(async () => ({ granted: true })),
    requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
    start: jest.fn(),
    stop: jest.fn(),
    abort: jest.fn(),
  },
  useSpeechRecognitionEvent: (event: string, handler: (event: any) => void) => {
    speechHandlers[event] = handler;
  },
}));

function buildEstimate(): FoodPhotoEstimateResponse {
  return {
    meal_summary: 'Chicken and greens',
    overall_confidence: 'medium',
    confidence_reason: 'Portion estimated.',
    items: [],
    totals: {
      calories_kcal: 350,
      protein_g: 30,
      carbs_g: 10,
      fat_g: 20,
      fiber_g: 5,
      sugar_g: 3,
      total_grams: 300,
    },
    user_weight_reconciliation: '',
    clarifying_questions: [],
  };
}

describe('FoodDescribeScreen', () => {
  const parentNavigation = { popToTop: jest.fn() };
  const navigation = {
    navigate: jest.fn(),
    goBack: jest.fn(),
    getParent: jest.fn(() => parentNavigation),
  } as any;
  const mockMutate = jest.fn();
  const mockUseEstimate = useEstimateFoodPhoto as jest.MockedFunction<
    typeof useEstimateFoodPhoto
  >;

  const renderScreen = () =>
    render(
      <FoodDescribeScreen
        navigation={navigation}
        route={
          {
            key: 'k',
            name: 'Describe',
            params: { date: '2026-05-18', mealTypeId: 'lunch' },
          } as any
        }
      />
    );

  beforeEach(() => {
    jest.clearAllMocks();
    mockPreferences = { voice_input_enabled: true };
    mockRecognitionAvailable = true;
    navigation.getParent.mockReturnValue(parentNavigation);
    mockUseEstimate.mockReturnValue({
      mutate: mockMutate,
      isPending: false,
      reset: jest.fn(),
    } as any);
  });

  it('does not estimate an empty description, and enables it once text is typed', async () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByLabelText('Estimate'));
    expect(mockMutate).not.toHaveBeenCalled();

    fireEvent.changeText(
      screen.getByLabelText('Meal description'),
      '  half a chicken breast, a slice of cheddar  '
    );
    fireEvent.press(screen.getByLabelText('Estimate'));

    await waitFor(() => expect(mockMutate).toHaveBeenCalledTimes(1));
    const [input] = mockMutate.mock.calls[0];
    expect(input).toEqual(
      expect.objectContaining({
        description: 'half a chicken breast, a slice of cheddar',
        totalWeight: undefined,
        weightUnit: undefined,
      })
    );
    expect(input).not.toHaveProperty('images');
  });

  it('appends dictated speech to the description', async () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByLabelText('Dictate meal'));
    await waitFor(() =>
      expect(
        require('expo-speech-recognition').ExpoSpeechRecognitionModule.start
      ).toHaveBeenCalled()
    );

    await act(async () => {
      speechHandlers.result?.({
        isFinal: false,
        results: [{ transcript: 'two eggs' }],
      });
    });
    expect(screen.getByLabelText('Meal description').props.value).toBe(
      'two eggs'
    );

    await act(async () => {
      speechHandlers.result?.({
        isFinal: true,
        results: [{ transcript: 'two eggs with toast' }],
      });
    });
    expect(screen.getByLabelText('Meal description').props.value).toBe(
      'two eggs with toast'
    );
  });

  it('hides the microphone when voice input is off or recognition is unavailable', () => {
    mockPreferences = { voice_input_enabled: false };
    const screen = renderScreen();
    expect(screen.queryByLabelText('Dictate meal')).toBeNull();
    screen.unmount();

    mockPreferences = { voice_input_enabled: true };
    mockRecognitionAvailable = false;
    const second = renderScreen();
    expect(second.queryByLabelText('Dictate meal')).toBeNull();
  });

  it('navigates to the review screen with no photoUris on success', async () => {
    const estimate = buildEstimate();
    const screen = renderScreen();
    fireEvent.changeText(
      screen.getByLabelText('Meal description'),
      'two eggs and toast'
    );
    fireEvent.press(screen.getByLabelText('Estimate'));
    await waitFor(() => expect(mockMutate).toHaveBeenCalledTimes(1));

    const [, callbacks] = mockMutate.mock.calls[0];
    callbacks.onSuccess(estimate);

    expect(navigation.navigate).toHaveBeenCalledWith('EstimateReview', {
      date: '2026-05-18',
      estimate,
      photoUris: undefined,
      request: {
        description: 'two eggs and toast',
        totalWeight: undefined,
        weightUnit: undefined,
      },
      mealTypeId: 'lunch',
    });
  });
});
