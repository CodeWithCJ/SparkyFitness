import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import * as ImagePicker from 'expo-image-picker';
import FoodScanScreen from '../../src/screens/FoodScanScreen';
import {
  lookupBarcodeV2,
  scanNutritionLabel,
  type BarcodeLookupResult,
  type LabelScanResult,
} from '../../src/services/api/externalFoodSearchApi';
import { ApiError } from '../../src/services/api/errors';
import { TimeoutError } from '../../src/utils/concurrency';
import { fireSuccessHaptic } from '../../src/services/haptics';
import { useActiveAiServiceSetting } from '../../src/hooks/useActiveAiServiceSetting';
import {
  hasSeenFoodPhotoIntro,
  markFoodPhotoIntroSeen,
} from '../../src/services/foodPhotoIntro';

jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({ preferences: undefined }),
}));
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));

jest.mock('../../src/services/api/externalFoodSearchApi', () => ({
  lookupBarcodeV2: jest.fn(),
  scanNutritionLabel: jest.fn(),
}));

jest.mock('../../src/services/haptics', () => ({
  fireSuccessHaptic: jest.fn(),
}));

jest.mock('../../src/hooks/useActiveAiServiceSetting', () => ({
  useActiveAiServiceSetting: jest.fn(),
}));

jest.mock('../../src/services/foodPhotoIntro', () => ({
  hasSeenFoodPhotoIntro: jest.fn().mockResolvedValue(true),
  markFoodPhotoIntroSeen: jest.fn().mockResolvedValue(undefined),
}));

describe('FoodScanScreen', () => {
  const mockLookupBarcodeV2 = lookupBarcodeV2 as jest.MockedFunction<
    typeof lookupBarcodeV2
  >;
  const mockScanNutritionLabel = scanNutritionLabel as jest.MockedFunction<
    typeof scanNutritionLabel
  >;
  const mockFireSuccessHaptic = fireSuccessHaptic as jest.MockedFunction<
    typeof fireSuccessHaptic
  >;
  const mockUseActiveAiServiceSetting =
    useActiveAiServiceSetting as jest.MockedFunction<
      typeof useActiveAiServiceSetting
    >;
  const mockHasSeenFoodPhotoIntro =
    hasSeenFoodPhotoIntro as jest.MockedFunction<typeof hasSeenFoodPhotoIntro>;

  const mockNavigation = {
    replace: jest.fn(),
    goBack: jest.fn(),
    navigate: jest.fn(),
    dispatch: jest.fn(),
    isFocused: jest.fn(() => true),
    addListener: jest.fn(() => jest.fn()),
    setOptions: jest.fn(),
  } as any;

  const mockRoute = {
    key: 'FoodScan-key',
    name: 'FoodScan' as const,
    params: undefined,
  };

  const insets = { top: 0, bottom: 0, left: 0, right: 0 };
  const frame = { x: 0, y: 0, width: 390, height: 844 };

  const existingFoodResult = {
    source: 'local',
    food: {
      id: 'food-1',
      name: 'Greek Yogurt',
      brand: 'Sparky',
      default_variant: {
        id: 'variant-1',
        serving_size: 170,
        serving_unit: 'g',
        calories: 100,
        protein: 18,
        carbs: 6,
        fat: 0,
        dietary_fiber: null,
        saturated_fat: null,
        sodium: null,
        sugars: null,
        trans_fat: null,
        potassium: null,
        calcium: null,
        iron: null,
        cholesterol: null,
        vitamin_a: null,
        vitamin_c: null,
      },
    },
  } as any;

  const renderScreen = () =>
    render(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <FoodScanScreen navigation={mockNavigation} route={mockRoute} />
      </SafeAreaProvider>
    );

  beforeEach(() => {
    jest.clearAllMocks();
    mockScanNutritionLabel.mockReset();
    // Default: AI configured with google so Photo segment is unlocked.
    mockUseActiveAiServiceSetting.mockReturnValue({
      data: {
        id: 's',
        service_name: 'gemini',
        service_type: 'google',
        is_active: true,
      },
      isLoading: false,
    } as any);
    mockHasSeenFoodPhotoIntro.mockResolvedValue(true);
  });

  const renderScreenWithRoute = (params: any = undefined) =>
    render(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <FoodScanScreen
          navigation={mockNavigation}
          route={{ ...mockRoute, params }}
        />
      </SafeAreaProvider>
    );

  it('fires a success haptic when barcode lookup finds an existing food', async () => {
    mockLookupBarcodeV2.mockResolvedValue(existingFoodResult);
    const screen = renderScreen();

    fireEvent(screen.getByTestId('camera-view'), 'onBarcodeScanned', {
      data: '012345678905',
    });

    await waitFor(() => {
      expect(mockFireSuccessHaptic).toHaveBeenCalledTimes(1);
    });
    expect(mockNavigation.replace).toHaveBeenCalledWith(
      'FoodEntryAdd',
      expect.objectContaining({
        item: expect.objectContaining({
          id: 'food-1',
          barcode: '012345678905',
        }),
        barcodeLookup: expect.objectContaining({
          barcode: '012345678905',
          providerId: 'local',
        }),
      })
    );
  });

  it.each([
    ['11111111-1111-4111-8111-111111111111', 'Resolved configured source'],
    ['openfoodfacts-fallback', 'Open Food Facts fallback'],
  ])(
    'uses resolved source metadata for %s rather than the requested provider',
    async (providerId, providerName) => {
      const result: BarcodeLookupResult = {
        source: 'openfoodfacts',
        providerId,
        providerName,
        food: {
          name: 'Provider milk',
          brand: 'Example',
          barcode: '1234567890123',
          provider_type: 'openfoodfacts',
          provider_external_id: '1234567890123',
          is_custom: false,
          default_variant: {
            serving_size: 100,
            serving_unit: 'ml',
            calories: 50,
            protein: 3,
            carbs: 5,
            fat: 2,
            is_default: true,
          },
        },
      };
      mockLookupBarcodeV2.mockResolvedValue(result);
      const requestedProvider = '22222222-2222-4222-8222-222222222222';
      const screen = renderScreenWithRoute({ providerId: requestedProvider });
      fireEvent(screen.getByTestId('camera-view'), 'onBarcodeScanned', {
        data: '1234567890123',
      });
      await waitFor(() =>
        expect(mockNavigation.replace).toHaveBeenCalledWith(
          'FoodEntryAdd',
          expect.objectContaining({
            barcodeLookup: expect.objectContaining({
              providerId,
              providerName,
            }),
          })
        )
      );
      expect(mockLookupBarcodeV2).toHaveBeenCalledWith(
        '1234567890123',
        requestedProvider,
        expect.any(AbortSignal)
      );
    }
  );

  it('preserves meal-plan selection context after a barcode lookup', async () => {
    mockLookupBarcodeV2.mockResolvedValue(existingFoodResult);
    const mealPlanTarget = {
      dayOfWeek: 5,
      mealTypeId: 'dinner',
      mealTypeName: 'Dinner',
    };
    const screen = renderScreenWithRoute({
      pickerMode: 'meal-plan',
      returnDepth: 2,
      mealPlanTarget,
    });

    fireEvent(screen.getByTestId('camera-view'), 'onBarcodeScanned', {
      data: '012345678905',
    });

    await waitFor(() =>
      expect(mockNavigation.replace).toHaveBeenCalledWith(
        'FoodEntryAdd',
        expect.objectContaining({
          pickerMode: 'meal-plan',
          returnDepth: 2,
          mealPlanTarget,
        })
      )
    );
  });

  describe('scanning for a recipe import ingredient', () => {
    const recipeImportTarget = {
      draftKey: 'recipe-draft',
      ingredientId: 'yogurt',
      quantity: 250,
      unit: 'g',
    };
    const importParams = {
      pickerMode: 'meal-builder',
      returnDepth: 2,
      recipeImportTarget,
    };

    it('keeps the ingredient after a barcode lookup', async () => {
      mockLookupBarcodeV2.mockResolvedValue(existingFoodResult);
      const screen = renderScreenWithRoute(importParams);

      fireEvent(screen.getByTestId('camera-view'), 'onBarcodeScanned', {
        data: '012345678905',
      });

      await waitFor(() =>
        expect(mockNavigation.replace).toHaveBeenCalledWith(
          'FoodEntryAdd',
          expect.objectContaining(importParams)
        )
      );
    });

    it('keeps the ingredient when an unknown barcode is added manually', async () => {
      mockLookupBarcodeV2.mockResolvedValue({
        source: 'remote',
        food: null,
      } as any);
      const screen = renderScreenWithRoute(importParams);

      fireEvent(screen.getByTestId('camera-view'), 'onBarcodeScanned', {
        data: '012345678905',
      });
      fireEvent.press(await screen.findByText('Add Food Manually'));

      expect(mockNavigation.replace).toHaveBeenCalledWith(
        'FoodForm',
        expect.objectContaining({
          ...importParams,
          mode: 'create-food',
          barcode: '012345678905',
        })
      );
    });
  });

  it.each(['action-tag', 'container-link'] as const)(
    'keeps %s picking after a barcode lookup instead of logging',
    async (pickerMode) => {
      mockLookupBarcodeV2.mockResolvedValue(existingFoodResult);
      const screen = renderScreenWithRoute({ pickerMode, returnDepth: 2 });

      fireEvent(screen.getByTestId('camera-view'), 'onBarcodeScanned', {
        data: '012345678905',
      });

      await waitFor(() =>
        expect(mockNavigation.replace).toHaveBeenCalledWith(
          'FoodEntryAdd',
          expect.objectContaining({ pickerMode, returnDepth: 2 })
        )
      );
    }
  );

  describe('store label codes (Code 128 / Code 39)', () => {
    const scanCode = (screen: ReturnType<typeof renderScreen>, data: string) =>
      fireEvent(screen.getByTestId('camera-view'), 'onBarcodeScanned', {
        data,
        type: 'code128',
      });

    it('ignores a noisy read that is neither a product nor a label code', () => {
      const screen = renderScreen();
      scanCode(screen, 'ab');
      scanCode(screen, 'ab');
      expect(mockLookupBarcodeV2).not.toHaveBeenCalled();
    });

    it('needs the same label code twice in a row before looking it up', async () => {
      mockLookupBarcodeV2.mockResolvedValue({
        source: 'not_found',
        food: null,
      });
      const screen = renderScreen();

      scanCode(screen, 'X00157JH7R');
      expect(mockLookupBarcodeV2).not.toHaveBeenCalled();
      // A different partial read resets the confirmation.
      scanCode(screen, 'X00157JH');
      expect(mockLookupBarcodeV2).not.toHaveBeenCalled();
      scanCode(screen, 'X00157JH');

      await waitFor(() => {
        expect(mockLookupBarcodeV2).toHaveBeenCalledWith(
          'X00157JH',
          undefined,
          expect.anything()
        );
      });
    });

    it('explains an unlinked label code instead of suggesting a rescan', async () => {
      mockLookupBarcodeV2.mockResolvedValue({
        source: 'not_found',
        food: null,
      });
      const screen = renderScreen();
      scanCode(screen, 'X00157JH7R');
      scanCode(screen, 'X00157JH7R');

      await waitFor(() => {
        expect(
          screen.getByText(/This code isn't linked to a food yet/)
        ).toBeTruthy();
      });
      expect(screen.getByText('X00157JH7R')).toBeTruthy();
    });

    it('looks a typed label code up uppercased', async () => {
      mockLookupBarcodeV2.mockResolvedValue({
        source: 'not_found',
        food: null,
      });
      const screen = renderScreen();

      fireEvent.press(screen.getByText('Type Barcode Instead'));
      fireEvent.changeText(
        screen.getByPlaceholderText('Barcode or label code'),
        'x00157jh7r'
      );
      fireEvent.press(screen.getByText('Look Up'));

      await waitFor(() => {
        expect(mockLookupBarcodeV2).toHaveBeenCalledWith(
          'X00157JH7R',
          undefined,
          expect.anything()
        );
      });
    });

    it('rejects a typed code with spaces without a lookup', () => {
      const screen = renderScreen();

      fireEvent.press(screen.getByText('Type Barcode Instead'));
      fireEvent.changeText(
        screen.getByPlaceholderText('Barcode or label code'),
        'X 1'
      );
      fireEvent.press(screen.getByText('Look Up'));

      expect(mockLookupBarcodeV2).not.toHaveBeenCalled();
    });
  });

  it('does not fire a success haptic when barcode lookup finds no match', async () => {
    mockLookupBarcodeV2.mockResolvedValue({
      source: 'remote',
      food: null,
    } as any);
    const screen = renderScreen();

    fireEvent(screen.getByTestId('camera-view'), 'onBarcodeScanned', {
      data: '012345678905',
    });

    await waitFor(() => {
      expect(screen.getByText('No match for barcode')).toBeTruthy();
    });
    expect(mockFireSuccessHaptic).not.toHaveBeenCalled();
    expect(mockNavigation.replace).not.toHaveBeenCalled();
  });

  it('passes all verified Yazio barcode portions with gram descriptions to FoodEntryAdd', async () => {
    mockLookupBarcodeV2.mockResolvedValue({
      source: 'yazio',
      food: {
        id: 'remote-food-1',
        name: 'Apple',
        brand: 'Yazio',
        barcode: '1234567890123',
        provider_type: 'yazio',
        provider_external_id: 'yazio-apple-1',
        provider_verified: true,
        default_variant: {
          id: 'remote-variant-1',
          serving_size: 1,
          serving_unit: 'piece',
          serving_description: '1 piece (200 g)',
          calories: 50,
          protein: 1,
          carbs: 10,
          fat: 1,
        },
        variants: [
          {
            id: 'remote-variant-1',
            serving_size: 1,
            serving_unit: 'piece',
            serving_description: '1 piece (200 g)',
            calories: 50,
            protein: 1,
            carbs: 10,
            fat: 1,
          },
          {
            id: 'remote-variant-2',
            serving_size: 200,
            serving_unit: 'g',
            serving_description: '200 g',
            calories: 50,
            protein: 1,
            carbs: 10,
            fat: 1,
          },
          {
            id: 'remote-variant-3',
            serving_size: 1,
            serving_unit: 'package',
            serving_description: '1 package (400 g)',
            calories: 100,
            protein: 2,
            carbs: 20,
            fat: 2,
          },
        ],
      },
    } as any);
    const screen = renderScreen();

    fireEvent(screen.getByTestId('camera-view'), 'onBarcodeScanned', {
      data: '1234567890123',
    });

    await waitFor(() => {
      expect(mockNavigation.replace).toHaveBeenCalledWith(
        'FoodEntryAdd',
        expect.objectContaining({
          item: expect.objectContaining({
            source: 'external',
            barcode: '1234567890123',
            provider_type: 'yazio',
            provider_external_id: 'yazio-apple-1',
            provider_verified: true,
            servingDescription: '1 piece (200 g)',
            externalVariants: expect.arrayContaining([
              expect.objectContaining({
                serving_size: 1,
                serving_unit: 'piece',
                serving_description: '1 piece (200 g)',
              }),
              expect.objectContaining({
                serving_size: 200,
                serving_unit: 'g',
                serving_description: '200 g',
              }),
              expect.objectContaining({
                serving_size: 1,
                serving_unit: 'package',
                serving_description: '1 package (400 g)',
              }),
            ]),
          }),
        })
      );
    });
  });

  it('shows the lookup-failed recovery card with the server message when lookup throws', async () => {
    mockLookupBarcodeV2.mockRejectedValue(
      new ApiError(
        'Bad Gateway',
        502,
        JSON.stringify({
          error: 'FatSecret API error (code 21): Invalid IP address detected',
        })
      )
    );
    const screen = renderScreen();

    fireEvent(screen.getByTestId('camera-view'), 'onBarcodeScanned', {
      data: '012345678905',
    });

    await waitFor(() => {
      expect(screen.getByText('Lookup failed')).toBeTruthy();
    });
    expect(
      screen.getByText(
        'FatSecret API error (code 21): Invalid IP address detected'
      )
    ).toBeTruthy();
    // The misleading not-found copy is not shown for a real failure.
    expect(screen.queryByText('No match for barcode')).toBeNull();
    // The flow stays recoverable.
    expect(screen.getByText('Scan Nutrition Label')).toBeTruthy();
    expect(screen.getByText('Add Food Manually')).toBeTruthy();
    expect(mockFireSuccessHaptic).not.toHaveBeenCalled();
  });

  it('falls back to generic copy when a thrown lookup carries no server message', async () => {
    mockLookupBarcodeV2.mockRejectedValue(new Error('network down'));
    const screen = renderScreen();

    fireEvent(screen.getByTestId('camera-view'), 'onBarcodeScanned', {
      data: '012345678905',
    });

    await waitFor(() => {
      expect(screen.getByText('Lookup failed')).toBeTruthy();
    });
    expect(
      screen.getByText("Couldn't look up this barcode. Please try again.")
    ).toBeTruthy();
  });

  it('says what is possible when an unknown barcode is scanned with no connection', async () => {
    mockLookupBarcodeV2.mockRejectedValue(
      new TypeError('Network request failed')
    );
    const screen = renderScreen();

    fireEvent(screen.getByTestId('camera-view'), 'onBarcodeScanned', {
      data: '012345678905',
    });

    await waitFor(() => {
      expect(
        screen.getByText(
          "No connection. This barcode isn't in the foods saved on your phone."
        )
      ).toBeTruthy();
    });
    // The flow stays recoverable.
    expect(screen.getByText('Add Food Manually')).toBeTruthy();
  });

  it('does not retrigger haptics while a scan lookup is locked', async () => {
    let resolveLookup: ((value: BarcodeLookupResult) => void) | undefined;
    mockLookupBarcodeV2.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveLookup = resolve;
        })
    );

    const screen = renderScreen();
    const queuedScan = screen.getByTestId('camera-view').props
      .onBarcodeScanned as (event: { data: string }) => Promise<void>;
    await act(async () => {
      void queuedScan({ data: '012345678905' });
      void queuedScan({ data: '012345678905' });
    });

    expect(mockLookupBarcodeV2).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveLookup?.(existingFoodResult);
    });

    await waitFor(() => {
      expect(mockFireSuccessHaptic).toHaveBeenCalledTimes(1);
    });
  });

  it('does not fire a success haptic for manual barcode lookup success', async () => {
    mockLookupBarcodeV2.mockResolvedValue(existingFoodResult);
    const screen = renderScreen();

    fireEvent.press(screen.getByText('Type Barcode Instead'));
    fireEvent.changeText(
      screen.getByPlaceholderText('Barcode or label code'),
      '012345678905'
    );
    fireEvent.press(screen.getByText('Look Up'));

    await waitFor(() => {
      expect(mockNavigation.replace).toHaveBeenCalledWith(
        'FoodEntryAdd',
        expect.objectContaining({
          item: expect.objectContaining({ id: 'food-1' }),
        })
      );
    });
    expect(mockFireSuccessHaptic).not.toHaveBeenCalled();
  });

  describe('Photo segment gating', () => {
    it('shows the setup gate when AI is unconfigured (after switching to Photo)', async () => {
      mockUseActiveAiServiceSetting.mockReturnValue({
        data: null,
        isLoading: false,
      } as any);
      const screen = renderScreen();

      fireEvent.press(screen.getByText('Photo'));

      await waitFor(() => {
        expect(
          screen.getByText(/AI photo estimates aren.t set up/)
        ).toBeTruthy();
      });
    });

    it('shows the gate via effect when initialMode=photo and AI is unconfigured', async () => {
      mockUseActiveAiServiceSetting.mockReturnValue({
        data: null,
        isLoading: false,
      } as any);
      const screen = renderScreenWithRoute({ initialMode: 'photo' });

      await waitFor(() => {
        expect(
          screen.getByText(/AI photo estimates aren.t set up/)
        ).toBeTruthy();
      });
    });

    it('treats any configured provider (e.g. mistral) as dispatchable: no gate, Photo available', async () => {
      // Attempt-all: mistral is dispatched server-side, so the gate must NOT
      // show and the Photo capture UI (library button) is available.
      mockUseActiveAiServiceSetting.mockReturnValue({
        data: {
          id: 's',
          service_name: 'mistral-large',
          service_type: 'mistral',
          is_active: true,
        },
        isLoading: false,
      } as any);
      const screen = renderScreenWithRoute({ initialMode: 'photo' });

      await waitFor(() => {
        expect(screen.getByLabelText('Choose photo from library')).toBeTruthy();
      });
      expect(screen.queryByText(/AI photo estimates aren.t set up/)).toBeNull();
    });

    it('pushes the intro screen on first Photo use when the user has not seen it', async () => {
      mockHasSeenFoodPhotoIntro.mockResolvedValue(false);
      const screen = renderScreen();

      fireEvent.press(screen.getByText('Photo'));

      await waitFor(() => {
        expect(mockNavigation.navigate).toHaveBeenCalledWith('FoodPhotoIntro', {
          date: undefined,
        });
      });
    });

    it('does NOT push the intro when the user has seen it', async () => {
      mockHasSeenFoodPhotoIntro.mockResolvedValue(true);
      const screen = renderScreen();

      fireEvent.press(screen.getByText('Photo'));

      // Give the effect a tick to resolve.
      await act(async () => {
        await Promise.resolve();
      });
      expect(mockNavigation.navigate).not.toHaveBeenCalledWith(
        'FoodPhotoIntro',
        expect.anything()
      );
    });

    it('hides the Photo segment when pickerMode is meal-builder', () => {
      const screen = renderScreenWithRoute({ pickerMode: 'meal-builder' });
      // Barcode + Label remain available; Photo is removed so meal-builder
      // scans can't accidentally drop into the diary-logging flow.
      expect(screen.getByText('Barcode')).toBeTruthy();
      expect(screen.getByText('Label')).toBeTruthy();
      expect(screen.queryByText('Photo')).toBeNull();
    });

    it('hides the diary-only Photo segment in meal-plan mode', () => {
      const screen = renderScreenWithRoute({ pickerMode: 'meal-plan' });

      expect(screen.getByText('Barcode')).toBeTruthy();
      expect(screen.getByText('Label')).toBeTruthy();
      expect(screen.queryByText('Photo')).toBeNull();
    });

    it('hides the diary-only Photo segment when picking for an NFC tag', () => {
      const screen = renderScreenWithRoute({ pickerMode: 'action-tag' });

      expect(screen.getByText('Barcode')).toBeTruthy();
      expect(screen.queryByText('Photo')).toBeNull();
    });

    it('coerces initialMode=photo to barcode in meal-builder mode', () => {
      const screen = renderScreenWithRoute({
        pickerMode: 'meal-builder',
        initialMode: 'photo',
      });
      // No Photo segment, no AI gate — the scan opens on barcode instead.
      expect(screen.queryByText('Photo')).toBeNull();
      expect(screen.queryByText(/AI photo estimates aren.t set up/)).toBeNull();
    });
  });

  describe('capture-label mode', () => {
    const params = { mode: 'capture-label', returnKey: 'FoodForm-edit-key' };

    it('returns unchanged when the photo picker is cancelled', async () => {
      jest
        .mocked(ImagePicker.launchImageLibraryAsync)
        .mockResolvedValueOnce({ canceled: true, assets: null });
      const screen = renderScreenWithRoute(params);
      await act(async () =>
        fireEvent.press(
          screen.getByLabelText('Choose label photo from library')
        )
      );
      expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
      expect(mockNavigation.dispatch).not.toHaveBeenCalled();
      expect(mockScanNutritionLabel).not.toHaveBeenCalled();
    });

    it('returns unchanged when choosing a photo fails', async () => {
      jest
        .mocked(ImagePicker.launchImageLibraryAsync)
        .mockRejectedValueOnce(new Error('Photo unavailable'));
      const screen = renderScreenWithRoute(params);
      await act(async () =>
        fireEvent.press(
          screen.getByLabelText('Choose label photo from library')
        )
      );
      expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
      expect(mockNavigation.dispatch).not.toHaveBeenCalled();
    });

    const takeLabelPhoto = async () => {
      jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValueOnce({
        canceled: false,
        assets: [
          {
            uri: 'file:///label.jpg',
            width: 800,
            height: 400,
            base64: 'label-base64',
          },
        ],
      });
      const screen = renderScreenWithRoute(params);
      expect(screen.queryByText('Barcode')).toBeNull();
      expect(screen.queryByText('Photo')).toBeNull();
      await act(async () => {
        fireEvent.press(
          screen.getByLabelText('Choose label photo from library')
        );
      });
      return screen;
    };

    it('returns a partial result to the same form without creating a food', async () => {
      const result = { calories: 0, protein: 12, fiber: null };
      mockScanNutritionLabel.mockResolvedValueOnce(result as LabelScanResult);
      const screen = await takeLabelPhoto();
      await act(async () => fireEvent.press(screen.getByText('Use Photo')));
      expect(mockNavigation.dispatch).toHaveBeenCalledWith(
        expect.objectContaining({
          source: 'FoodForm-edit-key',
          payload: {
            params: {
              pendingNutritionLabelScan: { result, nonce: expect.any(Number) },
            },
          },
        })
      );
      expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
      expect(mockNavigation.replace).not.toHaveBeenCalled();
      expect(mockLookupBarcodeV2).not.toHaveBeenCalled();
    });

    it('leaves the form unchanged on cancel', () => {
      const screen = renderScreenWithRoute(params);
      fireEvent.press(screen.getByLabelText('Go back'));
      expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
      expect(mockNavigation.dispatch).not.toHaveBeenCalled();
      expect(mockScanNutritionLabel).not.toHaveBeenCalled();
    });

    it('returns without changing the form when analysis fails', async () => {
      mockScanNutritionLabel.mockRejectedValueOnce(new Error('Scan failed'));
      const screen = await takeLabelPhoto();
      await act(async () => fireEvent.press(screen.getByText('Use Photo')));
      expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
      expect(mockNavigation.dispatch).not.toHaveBeenCalled();
      expect(mockNavigation.replace).not.toHaveBeenCalled();
    });

    it('treats a malformed successful response as a scan error', async () => {
      mockScanNutritionLabel.mockResolvedValueOnce(
        null as unknown as Awaited<ReturnType<typeof scanNutritionLabel>>
      );
      const screen = await takeLabelPhoto();
      await act(async () => fireEvent.press(screen.getByText('Use Photo')));
      expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
      expect(mockNavigation.dispatch).not.toHaveBeenCalled();
    });

    it('discards a result when the scanner was closed during analysis', async () => {
      let resolveScan: (result: LabelScanResult) => void = () => {};
      mockScanNutritionLabel.mockImplementationOnce(
        () =>
          new Promise<LabelScanResult>((resolve) => {
            resolveScan = resolve;
          })
      );
      const screen = await takeLabelPhoto();
      await act(async () => fireEvent.press(screen.getByText('Use Photo')));
      fireEvent.press(screen.getByLabelText('Go back'));
      await act(async () => resolveScan({ calories: 500 } as LabelScanResult));
      expect(mockNavigation.dispatch).not.toHaveBeenCalled();
      expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
    });
  });

  describe('capture-barcode mode', () => {
    const captureRoute = {
      key: 'FoodScan-key',
      name: 'FoodScan' as const,
      params: {
        mode: 'capture-barcode' as const,
        returnKey: 'EditBarcode-key',
      },
    };

    const mockDispatch = jest.fn();
    const captureNavigation = {
      ...mockNavigation,
      dispatch: mockDispatch,
    } as any;

    const renderCapture = () =>
      render(
        <SafeAreaProvider initialMetrics={{ insets, frame }}>
          <FoodScanScreen navigation={captureNavigation} route={captureRoute} />
        </SafeAreaProvider>
      );

    beforeEach(() => {
      mockDispatch.mockClear();
    });

    it('dispatches setParams to the returnKey on scan without calling lookup', async () => {
      const screen = renderCapture();

      fireEvent(screen.getByTestId('camera-view'), 'onBarcodeScanned', {
        data: '012345678905',
      });

      await waitFor(() => {
        expect(mockDispatch).toHaveBeenCalledTimes(1);
      });
      const dispatched = mockDispatch.mock.calls[0][0];
      expect(dispatched.source).toBe('EditBarcode-key');
      expect(dispatched.payload).toEqual(
        expect.objectContaining({
          params: expect.objectContaining({
            pendingScannedBarcode: '012345678905',
          }),
        })
      );
      expect(mockLookupBarcodeV2).not.toHaveBeenCalled();
      expect(captureNavigation.goBack).toHaveBeenCalledTimes(1);
    });

    it('hides the Label and Photo segments', () => {
      const screen = renderCapture();
      expect(screen.getByText('Barcode')).toBeTruthy();
      expect(screen.queryByText('Label')).toBeNull();
      expect(screen.queryByText('Photo')).toBeNull();
    });

    it('manual submit dispatches to returnKey without lookup', async () => {
      const screen = renderCapture();

      fireEvent.press(screen.getByText('Type Barcode Instead'));
      fireEvent.changeText(
        screen.getByPlaceholderText('Barcode or label code'),
        '012345678905'
      );
      fireEvent.press(screen.getByText('Use Barcode'));

      await waitFor(() => {
        expect(mockDispatch).toHaveBeenCalledTimes(1);
      });
      expect(mockLookupBarcodeV2).not.toHaveBeenCalled();
    });
  });

  describe('Active-AI refresh', () => {
    it('refetches the active-AI setting when re-tapping the Photo segment', async () => {
      const refetch = jest.fn();
      mockUseActiveAiServiceSetting.mockReturnValue({
        data: null,
        isLoading: false,
        refetch,
      } as any);
      const screen = renderScreen();

      // Switch to Photo — gate appears.
      fireEvent.press(screen.getByText('Photo'));
      await waitFor(() => {
        expect(
          screen.getByText(/AI photo estimates aren.t set up/)
        ).toBeTruthy();
      });

      // Re-tap Photo while still on Photo — should refetch.
      fireEvent.press(screen.getByText('Photo'));
      expect(refetch).toHaveBeenCalled();
    });
  });

  describe('Photo library picker', () => {
    const mockLaunchLibrary =
      ImagePicker.launchImageLibraryAsync as jest.MockedFunction<
        typeof ImagePicker.launchImageLibraryAsync
      >;
    const mockMarkSeen = markFoodPhotoIntroSeen as jest.MockedFunction<
      typeof markFoodPhotoIntroSeen
    >;

    beforeEach(() => {
      mockLaunchLibrary.mockReset();
    });

    it('exposes the library button only in photo mode when AI is configured', async () => {
      const screen = renderScreen();
      // Not visible on barcode mode.
      expect(screen.queryByLabelText('Choose photo from library')).toBeNull();

      fireEvent.press(screen.getByText('Photo'));
      await waitFor(() => {
        expect(screen.getByLabelText('Choose photo from library')).toBeTruthy();
      });
    });

    it('hides the library button when AI photo is not available', async () => {
      mockUseActiveAiServiceSetting.mockReturnValue({
        data: null,
        isLoading: false,
      } as any);
      const screen = renderScreenWithRoute({ initialMode: 'photo' });

      await waitFor(() => {
        expect(
          screen.getByText(/AI photo estimates aren.t set up/)
        ).toBeTruthy();
      });
      expect(screen.queryByLabelText('Choose photo from library')).toBeNull();
    });

    it('routes a picked photo into the FoodPhotoFlow > Improve screen', async () => {
      mockLaunchLibrary.mockResolvedValue({
        canceled: false,
        assets: [{ uri: 'file:///picked.jpg' } as any],
      } as any);

      const screen = renderScreenWithRoute({ initialMode: 'photo' });
      await waitFor(() => {
        expect(screen.getByLabelText('Choose photo from library')).toBeTruthy();
      });

      await act(async () => {
        fireEvent.press(screen.getByLabelText('Choose photo from library'));
      });

      await waitFor(() => {
        expect(mockLaunchLibrary).toHaveBeenCalledTimes(1);
      });
      expect(mockMarkSeen).toHaveBeenCalled();
      expect(mockNavigation.replace).toHaveBeenCalledWith('FoodPhotoFlow', {
        screen: 'Improve',
        params: {
          date: undefined,
          photo: {
            uri: 'file:///picked.jpg-manipulated.jpg',
            mimeType: 'image/jpeg',
          },
          photos: [
            {
              uri: 'file:///picked.jpg-manipulated.jpg',
              mimeType: 'image/jpeg',
            },
          ],
          mealTypeId: undefined,
        },
      });
    });

    it('does nothing when the user cancels the system picker', async () => {
      mockLaunchLibrary.mockResolvedValue({ canceled: true } as any);

      const screen = renderScreenWithRoute({ initialMode: 'photo' });
      await waitFor(() => {
        expect(screen.getByLabelText('Choose photo from library')).toBeTruthy();
      });

      await act(async () => {
        fireEvent.press(screen.getByLabelText('Choose photo from library'));
      });

      await waitFor(() => {
        expect(mockLaunchLibrary).toHaveBeenCalledTimes(1);
      });
      expect(mockNavigation.replace).not.toHaveBeenCalled();
    });

    it('ignores a second tap while the picker is still resolving', async () => {
      let resolveLaunch: ((value: any) => void) | undefined;
      mockLaunchLibrary.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveLaunch = resolve;
          })
      );

      const screen = renderScreenWithRoute({ initialMode: 'photo' });
      await waitFor(() => {
        expect(screen.getByLabelText('Choose photo from library')).toBeTruthy();
      });

      const button = screen.getByLabelText('Choose photo from library');
      await act(async () => {
        fireEvent.press(button);
        fireEvent.press(button);
      });

      expect(mockLaunchLibrary).toHaveBeenCalledTimes(1);

      await act(async () => {
        resolveLaunch?.({ canceled: true });
      });
    });

    it('logs error and shows restart toast when picker fails with unregistered ActivityResultLauncher', async () => {
      mockLaunchLibrary.mockRejectedValue(
        new Error(
          "Call to function 'ExponentImagePicker.launchImageLibraryAsync' has been rejected. → Caused by: java.lang.IllegalStateException: Attempting to launch an unregistered ActivityResultLauncher with contract expo.modules.imagepicker.contracts.ImageLibraryContract"
        )
      );

      const screen = renderScreenWithRoute({ initialMode: 'photo' });
      await waitFor(() => {
        expect(screen.getByLabelText('Choose photo from library')).toBeTruthy();
      });

      await act(async () => {
        fireEvent.press(screen.getByLabelText('Choose photo from library'));
      });

      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          text2: 'Unable to open gallery. Please restart the app.',
        })
      );
    });
  });
  it('localizes timeout lookup failures and keeps recovery actions visible', async () => {
    mockLookupBarcodeV2.mockRejectedValue(new TimeoutError('Request', 30000));
    const screen = renderScreen();
    fireEvent(screen.getByTestId('camera-view'), 'onBarcodeScanned', {
      data: '012345678905',
    });
    await waitFor(() => expect(screen.getByText('Lookup failed')).toBeTruthy());
    expect(
      screen.getByText('Request timed out. Check your server connection.')
    ).toBeTruthy();
    expect(screen.queryByText('No match for barcode')).toBeNull();
    expect(screen.getByText('Scan Nutrition Label')).toBeTruthy();
  });

  it('exposes selected state for scan mode tabs', () => {
    const screen = renderScreen();
    const barcodeTab = screen.getByText('Barcode').parent?.parent;
    const labelTab = screen.getByText('Label').parent?.parent;
    expect(barcodeTab?.props.accessibilityState?.selected).toBe(true);
    expect(labelTab?.props.accessibilityState?.selected).toBe(false);
    fireEvent.press(screen.getByText('Label'));
    expect(
      screen.getByText('Barcode').parent?.parent?.props.accessibilityState
        ?.selected
    ).toBe(false);
    expect(
      screen.getByText('Label').parent?.parent?.props.accessibilityState
        ?.selected
    ).toBe(true);
  });
});
