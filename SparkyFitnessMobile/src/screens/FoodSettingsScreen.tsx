import {
  SettingsTarget,
  SettingsTargetScrollView,
} from '../components/SettingsTarget';
import React, { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { View, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';

import BottomSheetPicker from '../components/BottomSheetPicker';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import Switch from '../components/ui/Switch';
import { FOOD_QUANTITY_MODES, type FoodQuantityMode } from '@workspace/shared';
import { usePreferences } from '../hooks/usePreferences';
import { useFoodLoggingPreferences } from '../hooks/useFoodLoggingPreferences';
import { useExternalProviders } from '../hooks/useExternalProviders';
import { updatePreferences } from '../services/api/preferencesApi';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { preferencesQueryKey } from '../hooks/queryKeys';
import SettingsRow, { SettingsRowGroup } from '../components/SettingsRow';
import { ALL_PROVIDERS_VALUE } from '../constants/foodProviders';
import type { UserPreferences } from '../types/preferences';
import type { RootStackScreenProps } from '../types/navigation';

type FoodSettingsScreenProps = RootStackScreenProps<'FoodSettings'>;

const FoodSettingsScreen: React.FC<FoodSettingsScreenProps> = ({
  navigation,
}) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const usesNativeHeader = useNativeIOSHeadersActive();
  const queryClient = useQueryClient();
  const { preferences } = usePreferences();
  const { providers } = useExternalProviders();
  const { providers: barcodeProviders } = useExternalProviders({
    supportsBarcode: true,
  });

  const providerOptions = useMemo(() => {
    const opts = providers.map((p) => ({
      label: p.provider_name,
      value: p.id,
    }));
    // Mirrors the food-search provider menu, which only offers the aggregated
    // view with more than one provider.
    if (providers.length > 1) {
      opts.unshift({
        label: t('foodSearch.menu.allProviders', {
          defaultValue: 'All Providers',
        }),
        value: ALL_PROVIDERS_VALUE,
      });
    }
    return opts;
  }, [providers, t]);

  const barcodeProviderOptions = useMemo(
    () =>
      barcodeProviders.map((p) => ({ label: p.provider_name, value: p.id })),
    [barcodeProviders]
  );

  const barcodeProviderId = preferences?.default_barcode_provider_id ?? '';
  // "All Providers" is only offered above one provider, so below that the sentinel
  // has no matching option and the picker would show the placeholder; fall back
  // to the stored single-provider choice without clearing the preference.
  //
  // A stored provider that is no longer active resolves to the first active one,
  // matching the search screen and web's resolveFoodProviderId. That is the
  // provider the next search actually runs against, so showing the placeholder
  // here would contradict it. An unset default stays empty, so the placeholder
  // still means "nothing chosen" rather than "chose something that is gone".
  const storedFoodProviderId = preferences?.default_food_data_provider_id;
  const foodDataProviderId =
    preferences?.food_search_all_providers_default && providers.length > 1
      ? ALL_PROVIDERS_VALUE
      : storedFoodProviderId
        ? (providers.find((p) => p.id === storedFoodProviderId)?.id ??
          providers[0]?.id ??
          '')
        : '';
  const autoScale = preferences?.auto_scale_open_food_facts_imports ?? true;
  const barcodeFallback = preferences?.barcode_fallback_open_food_facts ?? true;
  const showNetCarbs = preferences?.show_net_carbs ?? false;
  const {
    quantityMode,
    carbDisplayBasis,
    foodServingUnit,
    shareFoodsPublic,
    shareExercisesPublic,
  } = useFoodLoggingPreferences();

  const quantityModeOptions = useMemo(
    () => [
      {
        value: 'current',
        label: t('foodSettings.startQuantity.current', {
          defaultValue: 'The serving’s size (usually 100 g)',
        }),
      },
      {
        value: 'serving',
        label: t('foodSettings.startQuantity.serving', {
          defaultValue: 'The food’s labelled serving, when it has one',
        }),
      },
      {
        value: 'last_used',
        label: t('foodSettings.startQuantity.lastUsed', {
          defaultValue: 'The amount I logged last time',
        }),
      },
      {
        value: 'blank',
        label: t('foodSettings.startQuantity.blank', {
          defaultValue: 'Empty, I type the amount',
        }),
      },
    ],
    [t]
  );

  const mutation = useMutation({
    mutationFn: (data: Partial<UserPreferences>) => updatePreferences(data),
    onMutate: async (data) => {
      await queryClient.cancelQueries({ queryKey: preferencesQueryKey });
      const previous =
        queryClient.getQueryData<UserPreferences>(preferencesQueryKey);
      queryClient.setQueryData<UserPreferences>(preferencesQueryKey, (old) =>
        old ? { ...old, ...data } : (data as UserPreferences)
      );
      return { previous };
    },
    onError: (_err, _data, context) => {
      if (context?.previous) {
        queryClient.setQueryData(preferencesQueryKey, context.previous);
      }
      Toast.show({
        type: 'error',
        text1: t('foodSettings.errors.error', { defaultValue: 'Error' }),
        text2: t('foodSettings.errors.updateFailed', {
          defaultValue: 'Failed to update setting.',
        }),
      });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: preferencesQueryKey });
    },
  });

  const handleBarcodeProviderChange = useCallback(
    (value: string) => mutation.mutate({ default_barcode_provider_id: value }),
    [mutation]
  );

  const handleFoodProviderChange = useCallback(
    (value: string) => {
      if (value === ALL_PROVIDERS_VALUE) {
        // Leave default_food_data_provider_id alone: it is a uuid column that
        // cannot store the sentinel, and keeping it means turning "All Providers"
        // back off restores the provider the user had picked.
        mutation.mutate({ food_search_all_providers_default: true });
        return;
      }
      mutation.mutate({
        default_food_data_provider_id: value,
        food_search_all_providers_default: false,
      });
    },
    [mutation]
  );

  const handleAutoScaleToggle = useCallback(
    (value: boolean) =>
      mutation.mutate({ auto_scale_open_food_facts_imports: value }),
    [mutation]
  );

  const handleBarcodeFallbackToggle = useCallback(
    (value: boolean) =>
      mutation.mutate({ barcode_fallback_open_food_facts: value }),
    [mutation]
  );

  const handleQuantityModeChange = useCallback(
    (value: string) => {
      const mode = FOOD_QUANTITY_MODES.find((m) => m === value);
      if (mode) {
        mutation.mutate({
          default_food_quantity_mode: mode as FoodQuantityMode,
        });
      }
    },
    [mutation]
  );

  const handleShareFoodsToggle = useCallback(
    (value: boolean) => mutation.mutate({ default_food_share_public: value }),
    [mutation]
  );

  const handleShareExercisesToggle = useCallback(
    (value: boolean) =>
      mutation.mutate({ default_exercise_share_public: value }),
    [mutation]
  );

  const handleShowNetCarbsToggle = useCallback(
    (value: boolean) => mutation.mutate({ show_net_carbs: value }),
    [mutation]
  );

  const handleCarbBasisToggle = useCallback(
    (isUkEu: boolean) =>
      mutation.mutate({
        carb_display_basis: isUkEu ? 'excluding_fiber' : 'total',
      }),
    [mutation]
  );

  const handleImperialServingUnitToggle = useCallback(
    (isImperial: boolean) =>
      mutation.mutate({
        default_food_serving_unit: isImperial ? 'imperial' : 'metric',
      }),
    [mutation]
  );

  const header = useScreenHeader({
    title: t('foodSettings.title', { defaultValue: 'Food Settings' }),
    left: { kind: 'back' },
  });

  return (
    <View className="flex-1 bg-background">
      {header}
      <SettingsTargetScrollView
        contentContainerStyle={{
          padding: 16,
          paddingTop: 16,
          paddingBottom: insets.bottom + 80 + activeWorkoutBarPadding,
        }}
        contentInsetAdjustmentBehavior={
          usesNativeHeader ? 'automatic' : 'never'
        }
      >
        {/* Meal Types */}
        <SettingsRowGroup>
          <SettingsTarget id="mealTypes">
            <SettingsRow
              icon="meal"
              title={t('foodSettings.mealTypes.title', {
                defaultValue: 'Meal Types',
              })}
              subtitle={t('foodSettings.mealTypes.subtitle', {
                defaultValue:
                  'Add, edit, reorder, or delete custom meal categories',
              })}
              onPress={() => navigation.navigate('MealTypeSettings')}
            />
          </SettingsTarget>
          <SettingsTarget id="allergens">
            <SettingsRow
              icon="warning"
              title={t('foodSettings.allergens.title', {
                defaultValue: 'Allergens',
              })}
              subtitle={t('foodSettings.allergens.subtitle', {
                defaultValue:
                  'Get warnings on foods and scans that contain allergens you track',
              })}
              onPress={() => navigation.navigate('AllergenSettings')}
            />
          </SettingsTarget>
        </SettingsRowGroup>

        <SettingsRowGroup
          title={t('foodSettings.nutrients.title', {
            defaultValue: 'Nutrients',
          })}
        >
          <SettingsTarget id="customNutrients">
            <SettingsRow
              title={t('foodSettings.nutrients.custom', {
                defaultValue: 'Custom Nutrients',
              })}
              subtitle={t('foodSettings.nutrients.customSubtitle', {
                defaultValue: 'Create and edit your own nutrients',
              })}
              onPress={() => navigation.navigate('CustomNutrients')}
            />
          </SettingsTarget>
          <SettingsTarget id="nutrientDisplay">
            <SettingsRow
              title={t('foodSettings.nutrients.display', {
                defaultValue: 'Nutrient Display',
              })}
              subtitle={t('foodSettings.nutrients.displaySubtitle', {
                defaultValue:
                  'Choose and order the nutrients shown in each view',
              })}
              onPress={() => navigation.navigate('NutrientDisplaySettings')}
            />
          </SettingsTarget>
        </SettingsRowGroup>

        {/* {t('foodSettings.netCarbs.title', { defaultValue: 'Show Net Carbs' })} */}
        <SettingsTarget id="netCarbs" spaced>
          <View className="bg-surface rounded-xl p-3 mb-4 shadow-sm">
            <View className="flex-row justify-between items-center">
              <Text className="text-base font-semibold text-text-primary flex-shrink">
                {t('foodSettings.netCarbs.title', {
                  defaultValue: 'Show Net Carbs',
                })}
              </Text>
              <Switch
                onValueChange={handleShowNetCarbsToggle}
                value={showNetCarbs}
              />
            </View>
            <Text className="text-text-secondary text-sm mt-4">
              {t('foodSettings.netCarbs.description', {
                defaultValue:
                  'When enabled, carbohydrate summaries display net carbs (total carbs − fiber), and a Total Carbs row is added in nutrient breakdowns.',
              })}
            </Text>
          </View>
        </SettingsTarget>

        {/* Starting quantity when logging a food (#3929) */}
        <SettingsTarget id="startQuantity" spaced>
          <View className="bg-surface rounded-xl p-3 mb-4 shadow-sm">
            <View className="flex-row items-center justify-between">
              <Text className="text-base font-semibold text-text-primary flex-shrink">
                {t('foodSettings.startQuantity.title', {
                  defaultValue: 'Starting Quantity',
                })}
              </Text>
              <BottomSheetPicker
                value={quantityMode}
                options={quantityModeOptions}
                onSelect={handleQuantityModeChange}
                title={t('foodSettings.startQuantity.pickerTitle', {
                  defaultValue: 'Starting Quantity',
                })}
                containerStyle={{ flex: 1, maxWidth: 200, marginLeft: 16 }}
              />
            </View>
            <Text className="text-text-secondary text-sm mt-4">
              {t('foodSettings.startQuantity.description', {
                defaultValue:
                  'Where the amount starts when you open a food to log.',
              })}
            </Text>
          </View>
        </SettingsTarget>

        {/* Share new foods and exercises publicly by default (#2435) */}
        <View className="bg-surface rounded-xl p-3 mb-4 shadow-sm">
          <SettingsTarget id="shareFoods">
            <View className="flex-row justify-between items-center">
              <Text className="text-base font-semibold text-text-primary flex-shrink">
                {t('foodSettings.shareFoods.title', {
                  defaultValue: 'Share New Foods Publicly',
                })}
              </Text>
              <Switch
                accessibilityLabel={t('foodSettings.shareFoods.title', {
                  defaultValue: 'Share New Foods Publicly',
                })}
                onValueChange={handleShareFoodsToggle}
                value={shareFoodsPublic}
              />
            </View>
          </SettingsTarget>
          <Text className="text-text-secondary text-sm mt-4">
            {t('foodSettings.shareFoods.description', {
              defaultValue:
                'When on, the share switch on a new food starts on. You can still change it for each food.',
            })}
          </Text>
          <SettingsTarget id="shareExercises">
            <View className="flex-row justify-between items-center mt-4">
              <Text className="text-base font-semibold text-text-primary flex-shrink">
                {t('foodSettings.shareExercises.title', {
                  defaultValue: 'Share New Exercises Publicly',
                })}
              </Text>
              <Switch
                accessibilityLabel={t('foodSettings.shareExercises.title', {
                  defaultValue: 'Share New Exercises Publicly',
                })}
                onValueChange={handleShareExercisesToggle}
                value={shareExercisesPublic}
              />
            </View>
          </SettingsTarget>
          <Text className="text-text-secondary text-sm mt-4">
            {t('foodSettings.shareExercises.description', {
              defaultValue:
                'When on, the share switch on a new exercise starts on. You can still change it for each exercise.',
            })}
          </Text>
          <SettingsTarget id="carbBasis">
            <View className="flex-row justify-between items-center mt-4">
              <Text className="text-base font-semibold text-text-primary flex-shrink">
                {t('foodSettings.carbBasis.title', {
                  defaultValue: 'UK/EU Carb Labels (Excl. Fiber)',
                })}
              </Text>
              <Switch
                accessibilityLabel={t('foodSettings.carbBasis.title', {
                  defaultValue: 'UK/EU Carb Labels (Excl. Fiber)',
                })}
                onValueChange={handleCarbBasisToggle}
                value={carbDisplayBasis === 'excluding_fiber'}
              />
            </View>
          </SettingsTarget>
          <Text className="text-text-secondary text-sm mt-2">
            {t('foodSettings.carbBasis.description', {
              defaultValue:
                'Display and enter carbohydrates excluding dietary fiber (UK/EU label style).',
            })}
          </Text>
          <SettingsTarget id="servingUnit">
            <View className="flex-row justify-between items-center mt-4">
              <Text className="text-base font-semibold text-text-primary flex-shrink">
                {t('foodSettings.servingUnit.title', {
                  defaultValue: 'Imperial Food Serving Units (oz)',
                })}
              </Text>
              <Switch
                accessibilityLabel={t('foodSettings.servingUnit.title', {
                  defaultValue: 'Imperial Food Serving Units (oz)',
                })}
                onValueChange={handleImperialServingUnitToggle}
                value={foodServingUnit === 'imperial'}
              />
            </View>
          </SettingsTarget>
          <Text className="text-text-secondary text-sm mt-2">
            {t('foodSettings.servingUnit.description', {
              defaultValue:
                'Default mass/volume food servings to oz / fl oz instead of g / ml.',
            })}
          </Text>
        </View>

        {/* Default Online Search Provider */}
        <SettingsTarget id="foodSource" spaced>
          <View className="bg-surface rounded-xl p-3 mb-4 shadow-sm">
            <View className="flex-row items-center justify-between">
              <Text className="text-base font-semibold text-text-primary">
                {t('foodSettings.foodSource.title', {
                  defaultValue: 'Default Food Provider',
                })}
              </Text>
              <BottomSheetPicker
                value={foodDataProviderId}
                options={providerOptions}
                onSelect={handleFoodProviderChange}
                title={t('foodSettings.foodSource.pickerTitle', {
                  defaultValue: 'Search Provider',
                })}
                placeholder={t('foodSettings.foodSource.firstAvailable', {
                  defaultValue: 'First available',
                })}
                containerStyle={{ flex: 1, maxWidth: 200, marginLeft: 16 }}
              />
            </View>
            <Text className="text-text-secondary text-sm mt-4">
              {t('foodSettings.foodSource.description', {
                defaultValue: 'Used when searching for foods by name.',
              })}
            </Text>
          </View>
        </SettingsTarget>

        {/* Auto-Scale OpenFoodFacts */}
        <SettingsTarget id="autoScale" spaced>
          <View className="bg-surface rounded-xl p-3 mb-4 shadow-sm">
            <View className="flex-row justify-between items-center">
              <Text className="text-base font-semibold text-text-primary flex-shrink">
                {t('foodSettings.openFacts.title', {
                  defaultValue: 'Adjust Open Food Facts Values',
                })}
              </Text>
              <Switch onValueChange={handleAutoScaleToggle} value={autoScale} />
            </View>
            <Text className="text-text-secondary text-sm mt-4">
              {t('foodSettings.openFacts.description', {
                defaultValue:
                  'Open Food Facts uses values per 100g. This converts them to the product’s serving size.',
              })}
            </Text>
          </View>
        </SettingsTarget>

        {/* {t('foodSettings.barcode.title', { defaultValue: 'Barcode Scanning' })} */}
        <SettingsTarget id="barcode" spaced>
          <View className="bg-surface rounded-xl p-3 mb-4 shadow-sm">
            <Text className="text-base font-semibold text-text-primary mb-3">
              {t('foodSettings.barcode.title', {
                defaultValue: 'Barcode Scanning',
              })}
            </Text>

            <View className="flex-row items-center justify-between">
              <Text className="text-sm text-text-primary">
                {t('foodSettings.barcode.provider', {
                  defaultValue: 'Provider',
                })}
              </Text>
              <BottomSheetPicker
                value={barcodeProviderId}
                options={barcodeProviderOptions}
                onSelect={handleBarcodeProviderChange}
                title={t('foodSettings.barcode.pickerTitle', {
                  defaultValue: 'Barcode Provider',
                })}
                placeholder={t('foodSettings.barcode.default', {
                  defaultValue: 'Default',
                })}
                containerStyle={{ flex: 1, maxWidth: 200, marginLeft: 16 }}
              />
            </View>

            <View className="flex-row justify-between items-center mt-4">
              <Text className="text-sm text-text-primary flex-shrink">
                {t('foodSettings.barcode.retryTitle', {
                  defaultValue: 'Retry with Open Food Facts',
                })}
              </Text>
              <Switch
                onValueChange={handleBarcodeFallbackToggle}
                value={barcodeFallback}
              />
            </View>
            <Text className="text-text-secondary text-sm mt-2">
              {t('foodSettings.barcode.retryDescription', {
                defaultValue:
                  'If no result is found, try Open Food Facts automatically.',
              })}
            </Text>
          </View>
        </SettingsTarget>
      </SettingsTargetScrollView>
    </View>
  );
};

export default FoodSettingsScreen;
