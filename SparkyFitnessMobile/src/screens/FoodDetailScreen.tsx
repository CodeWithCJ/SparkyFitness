import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useEnergyUnit } from '../hooks/useEnergyUnit';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable } from 'uniwind';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import Button from '../components/ui/Button';
import Icon from '../components/Icon';
import BottomSheetPicker from '../components/BottomSheetPicker';
import FoodNutritionSummary from '../components/FoodNutritionSummary';
import FrontOfPackWarnings from '../components/FrontOfPackWarnings';
import NutriScoreBadge from '../components/NutriScoreBadge';
import { NoteMarkdown } from '../components/NoteMarkdown';
import { usableFoodImages } from '../utils/foodImages';
import ServerGate from '../components/ServerGate';
import ActionSheet, {
  type ActionSheetItem,
  type ActionSheetRef,
} from '../components/ActionSheet';
import SettingsRow, { SettingsRowGroup } from '../components/SettingsRow';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import {
  useDeleteFood,
  useDeleteFoodVariant,
  useFavorites,
  useFoodVariants,
  useProfile,
  useRefetchOnFocus,
  useServerConnection,
  useSetDefaultFoodVariant,
  usePreferences,
  useToggleFavorite,
} from '../hooks';
import { foodDeletionImpactQueryKey, foodsQueryKey } from '../hooks/queryKeys';
import {
  fetchFoodHealthScore,
  getFoodDeletionImpact,
  updateFood,
} from '../services/api/foodsApi';
import { useScreenHeader, type HeaderItem } from '../hooks/useScreenHeader';
import {
  buildExternalVariantOptions,
  buildLocalVariantOptions,
  formatVariantLabel,
  resolveFoodDisplayValues,
  applyDisplayValuesToFoodInfo,
} from '../utils/foodDetails';
import type { RootStackScreenProps } from '../types/navigation';
import { scoreFoodForServing } from '../types/foodInfo';
import AddNfcTagRow from '../components/AddNfcTagRow';
import OpenFoodFactsPhotoCard from '../components/OpenFoodFactsPhotoCard';
import { formatLocalizedNumber } from '../localization';
import { useActionTagsQuery } from '../hooks/useActionTags';
import { useNfcSupport } from '../hooks/useNfcSupport';
import { useMobileFeatures } from '../hooks/useMobileFeatures';

type FoodDetailScreenProps = RootStackScreenProps<'FoodDetail'>;

const buildSelectedVariantId = (
  hasExternalVariants: boolean,
  variantId?: string
) => (hasExternalVariants ? (variantId ?? 'ext-0') : variantId);

const FoodDetailScreen: React.FC<FoodDetailScreenProps> = ({
  navigation,
  route,
}) => {
  const { t } = useTranslation();
  const energyUnit = useEnergyUnit();
  const { item, updatedItem, updatedSelectedVariantId, updatedBarcode } =
    route.params;
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const [accentColor, textPrimary, dangerColor] = useCSSVariable([
    '--color-accent-primary',
    '--color-text-primary',
    '--color-icon-danger',
  ]) as [string, string, string];
  const { isConnected, status } = useServerConnection();
  // The servings kept on the phone are read while the server is away.
  const canRead = isConnected || status === 'unreachable';
  const { profile } = useProfile();
  const { preferences } = usePreferences({ enabled: isConnected });
  const frontOfPackRegion = preferences?.front_of_pack_region ?? 'none';
  const { isEnabled: isFeatureEnabled } = useMobileFeatures();
  const showNetCarbs =
    preferences?.show_net_carbs === true ||
    preferences?.carb_display_basis === 'excluding_fiber';
  const [food, setFood] = useState(item);

  const isLocalFood = food.source === 'local';
  const hasExternalVariants = !!(
    food.externalVariants && food.externalVariants.length > 1
  );
  const [selectedVariantId, setSelectedVariantId] = useState<
    string | undefined
  >(buildSelectedVariantId(hasExternalVariants, item.variantId));
  const {
    variants,
    isLoading: isVariantsLoading,
    isError: isVariantsError,
    refetch: refetchVariants,
  } = useFoodVariants(food.id, {
    enabled: isLocalFood && canRead,
  });
  useRefetchOnFocus(refetchVariants, isLocalFood && isConnected);
  const { setDefaultVariant, isPending: isSettingDefaultVariant } =
    useSetDefaultFoodVariant();
  const { deleteVariant, isPending: isDeletingVariant } =
    useDeleteFoodVariant();
  const isVariantActionPending = isSettingDefaultVariant || isDeletingVariant;
  const canManageFood = !!(
    isLocalFood &&
    isConnected &&
    food.userId &&
    profile?.id === food.userId
  );

  // NFC tags that log this food (#941), offered for a saved food on a phone
  // with NFC.
  const { supported: nfcSupported } = useNfcSupport();
  const canAddNfcTag = isLocalFood && isConnected && nfcSupported;
  const { tags: actionTags } = useActionTagsQuery({ enabled: canAddNfcTag });
  // Only a serving this food still has: a stale id would write the sticker and
  // then be refused by the server.
  const candidateVariantId = selectedVariantId ?? food.variantId;
  const tagVariantId =
    candidateVariantId &&
    variants?.some((variant) => variant.id === candidateVariantId)
      ? candidateVariantId
      : null;
  const tagsForFood = actionTags.filter(
    (tag) => tag.action.type === 'food' && tag.action.food_id === food.id
  ).length;

  const queryClient = useQueryClient();
  const isPublic = !!food.sharedWithPublic;

  // #3287: an own food saved without a picture can take one from Open Food
  // Facts, looked up by its barcode (or Open Food Facts id).
  const canFindOffPhoto =
    canManageFood &&
    usableFoodImages(food.images).length === 0 &&
    !!(
      food.barcode ||
      (food.provider_type === 'openfoodfacts' && food.provider_external_id)
    );
  const handleOffPhotoAdded = useCallback(
    (images: string[]) => {
      setFood((prev) => ({ ...prev, images }));
      for (const queryKey of [
        foodsQueryKey,
        ['foodsLibrary'],
        ['foodSearch'],
      ]) {
        queryClient.invalidateQueries({ queryKey, refetchType: 'all' });
      }
    },
    [queryClient]
  );

  const updateShareMutation = useMutation({
    mutationFn: (next: boolean) =>
      updateFood(food.id, { shared_with_public: next }),
    onSuccess: (updated) => {
      queryClient.invalidateQueries({
        queryKey: foodsQueryKey,
        refetchType: 'all',
      });
      queryClient.invalidateQueries({
        queryKey: ['foodsLibrary'],
        refetchType: 'all',
      });
      queryClient.invalidateQueries({
        queryKey: ['foodSearch'],
        refetchType: 'all',
      });
      setFood((prev) => ({
        ...prev,
        sharedWithPublic: updated.shared_with_public,
      }));
      Toast.show({
        type: 'success',
        text1: updated.shared_with_public
          ? t('foodDetail.sharedPublicly', {
              defaultValue: 'Food shared publicly',
            })
          : t('foodDetail.madePrivate', { defaultValue: 'Food made private' }),
      });
    },
    onError: (error) => {
      Toast.show({
        type: 'error',
        text1: t('foodDetail.shareFailed', {
          defaultValue: 'Failed to update sharing',
        }),
        text2:
          error instanceof Error
            ? error.message
            : t('common.tryAgain', { defaultValue: 'Please try again.' }),
      });
    },
  });

  const handleToggleShare = useCallback(() => {
    if (isPublic) {
      updateShareMutation.mutate(false);
    } else {
      Alert.alert(
        t('foodDetail.makePublicTitle', { defaultValue: 'Make public?' }),
        t('foodDetail.makePublicMessage', {
          defaultValue:
            'This food will become visible to all users on this server.',
        }),
        [
          {
            text: t('common.cancel', { defaultValue: 'Cancel' }),
            style: 'cancel',
          },
          {
            text: t('foodDetail.makePublic', { defaultValue: 'Make Public' }),
            onPress: () => updateShareMutation.mutate(true),
          },
        ]
      );
    }
  }, [isPublic, t, updateShareMutation]);

  // Favorites: a saved local food can be starred here, so the library is no
  // longer edit-only via search. External results have no stable id to
  // favorite, and the toggle needs a live connection like the rest of the
  // screen. Ownership is not required — the server verifies access on add.
  const canFavorite = isLocalFood && isConnected;
  const { favoriteFoods } = useFavorites({ enabled: canFavorite });
  const isFavorite = useMemo(
    () => favoriteFoods.some((f) => f.id === food.id),
    [favoriteFoods, food.id]
  );
  const { toggleFavorite, isPending: isFavoritePending } = useToggleFavorite();
  const handleToggleFavorite = useCallback(() => {
    // The full FoodItem isn't held here (route carries a FoodInfo), so the
    // optimistic list insert is skipped; the star reconciles on the settle
    // refetch. Removal filters by id and still flips instantly.
    toggleFavorite({ type: 'food', id: food.id, isFavorite });
  }, [toggleFavorite, food.id, isFavorite]);

  const localVariantOptions = useMemo(
    () => buildLocalVariantOptions(t, variants, energyUnit),
    [variants, energyUnit, t]
  );
  const externalVariantOptions = useMemo(
    () => buildExternalVariantOptions(t, food.externalVariants, energyUnit),
    [food.externalVariants, energyUnit, t]
  );
  const variantOptions =
    localVariantOptions.length > 0
      ? localVariantOptions
      : externalVariantOptions;
  const displayValues = useMemo(
    () =>
      resolveFoodDisplayValues({
        item: food,
        selectedVariantId,
        localVariantOptions,
        externalVariantOptions,
      }),
    [food, selectedVariantId, localVariantOptions, externalVariantOptions]
  );

  const selectedVariantLabel =
    variantOptions.find((option) => option.id === selectedVariantId)?.label ??
    formatVariantLabel(t, displayValues, energyUnit);

  const selectedVariant = useMemo(
    () => variants?.find((variant) => variant.id === selectedVariantId),
    [selectedVariantId, variants]
  );
  const isSelectedVariantDefault = selectedVariant?.is_default === true;
  const canManageVariants = canManageFood && !!selectedVariant;
  const hasMultipleVariants = (variants?.length ?? 0) > 1;
  // The score is read after a change settles, so a later change or a saved edit
  // can land first; a read may set the score only if nothing replaced the food since.
  const scoreRevisionRef = useRef(0);
  const editRevisionRef = useRef(0);

  const handleSetDefaultServing = useCallback(async () => {
    if (
      !selectedVariant ||
      isSelectedVariantDefault ||
      isVariantActionPending
    ) {
      return;
    }
    const editsBefore = editRevisionRef.current;
    try {
      await setDefaultVariant({
        foodId: food.id,
        variantId: selectedVariant.id,
      });
      // Counted only once the change succeeded, so a failed later attempt
      // does not discard this one's score.
      const change = ++scoreRevisionRef.current;
      Toast.show({
        type: 'success',
        text1: t('foodDetail.defaultServingUpdated', {
          defaultValue: 'Default serving updated',
        }),
      });
      const serverScore = await fetchFoodHealthScore(food.id);
      if (change !== scoreRevisionRef.current) return;
      // An edit saved while the change was pending replaced the serving this
      // estimate would score, so only the server's score may replace its score.
      if (
        serverScore === undefined &&
        editRevisionRef.current !== editsBefore
      ) {
        return;
      }
      // The score follows the default serving; estimate it here only when the
      // server's cannot be read, without the provider grade the change cleared.
      setFood((prev) => ({
        ...prev,
        healthScore:
          serverScore ??
          scoreFoodForServing({ ...prev, healthScore: null }, selectedVariant),
      }));
    } catch (error) {
      Toast.show({
        type: 'error',
        text1: t('foodDetail.defaultServingUpdateFailed', {
          defaultValue: 'Could not update default serving',
        }),
        text2:
          error instanceof Error
            ? error.message
            : t('common.tryAgain', { defaultValue: 'Please try again.' }),
      });
    }
  }, [
    food.id,
    isSelectedVariantDefault,
    isVariantActionPending,
    selectedVariant,
    setDefaultVariant,
    t,
  ]);

  const handleDeleteServing = useCallback(() => {
    if (
      !selectedVariant ||
      !variants ||
      variants.length <= 1 ||
      isVariantActionPending
    ) {
      return;
    }
    if (selectedVariant.is_default) {
      Toast.show({
        type: 'info',
        text1: t('foodDetail.cannotDeleteDefaultServing', {
          defaultValue: 'Set another serving as default first',
        }),
      });
      return;
    }
    Alert.alert(
      t('foodDetail.deleteServingTitle', {
        defaultValue: 'Delete serving?',
      }),
      t('foodDetail.deleteServingMessage', {
        defaultValue:
          'Remove "{{serving}}" from this food? Existing diary entries will not be affected.',
        serving: selectedVariantLabel,
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('common.delete', { defaultValue: 'Delete' }),
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteVariant({
                foodId: food.id,
                variantId: selectedVariant.id,
              });
              const nextVariant =
                variants.find(
                  (variant) =>
                    variant.id !== selectedVariant.id && variant.is_default
                ) ??
                variants.find((variant) => variant.id !== selectedVariant.id);
              setSelectedVariantId(nextVariant?.id);
              Toast.show({
                type: 'success',
                text1: t('foodDetail.servingDeleted', {
                  defaultValue: 'Serving deleted',
                }),
              });
            } catch (error) {
              Toast.show({
                type: 'error',
                text1: t('foodDetail.servingDeleteFailed', {
                  defaultValue: 'Could not delete serving',
                }),
                text2:
                  error instanceof Error
                    ? error.message
                    : t('common.tryAgain', {
                        defaultValue: 'Please try again.',
                      }),
              });
            }
          },
        },
      ]
    );
  }, [
    deleteVariant,
    food.id,
    isVariantActionPending,
    selectedVariant,
    selectedVariantLabel,
    t,
    variants,
  ]);

  const selectedCustomNutrients = useMemo(() => {
    const selectedVariant = variants?.find(
      (variant) => variant.id === selectedVariantId
    );
    if (selectedVariant) {
      return selectedVariant.custom_nutrients ?? null;
    }

    if (selectedVariantId === food.variantId) {
      return food.customNutrients ?? null;
    }

    return undefined;
  }, [food.customNutrients, food.variantId, selectedVariantId, variants]);

  const [syncedItem, setSyncedItem] = useState(item);
  if (syncedItem !== item) {
    setSyncedItem(item);
    setFood(item);
  }

  const [appliedUpdate, setAppliedUpdate] = useState<{
    item: typeof updatedItem;
    variantId: typeof updatedSelectedVariantId;
  } | null>(null);
  if (!updatedItem) {
    if (appliedUpdate !== null) setAppliedUpdate(null);
  } else if (
    appliedUpdate?.item !== updatedItem ||
    appliedUpdate.variantId !== updatedSelectedVariantId
  ) {
    setAppliedUpdate({
      item: updatedItem,
      variantId: updatedSelectedVariantId,
    });
    setFood(updatedItem);
    setSelectedVariantId(updatedSelectedVariantId ?? updatedItem.variantId);
  }
  useEffect(() => {
    if (updatedItem) {
      scoreRevisionRef.current += 1;
      editRevisionRef.current += 1;
      navigation.setParams({
        updatedItem: undefined,
        updatedSelectedVariantId: undefined,
      });
    }
  }, [updatedItem, updatedSelectedVariantId, navigation]);

  const [appliedBarcode, setAppliedBarcode] = useState<{
    value: typeof updatedBarcode;
  } | null>(null);
  if (updatedBarcode === undefined) {
    if (appliedBarcode !== null) setAppliedBarcode(null);
  } else if (
    appliedBarcode === null ||
    appliedBarcode.value !== updatedBarcode
  ) {
    setAppliedBarcode({ value: updatedBarcode });
    setFood((prev) => ({ ...prev, barcode: updatedBarcode }));
  }
  useEffect(() => {
    if (updatedBarcode !== undefined) {
      navigation.setParams({ updatedBarcode: undefined });
    }
  }, [updatedBarcode, navigation]);

  if (!selectedVariantId && localVariantOptions.length > 0) {
    setSelectedVariantId(localVariantOptions[0].id);
  }

  const {
    buildDeleteOptions,
    isPending: isDeletePending,
    invalidateCaches,
  } = useDeleteFood({
    foodId: food.id,
    onSuccess: () => {
      invalidateCaches();
      navigation.goBack();
    },
  });

  // Prefetched rather than fetched on tap: the ActionSheet needs its items
  // before present(), and this decides which options exist at all. Until it
  // resolves, buildDeleteOptions offers Hide only.
  const { data: deletionImpact } = useQuery({
    queryKey: foodDeletionImpactQueryKey(food.id),
    queryFn: () => getFoodDeletionImpact(food.id),
    enabled: canManageFood,
  });

  const deleteSheetRef = useRef<ActionSheetRef>(null);
  const deleteSheetItems = useMemo<ActionSheetItem[]>(
    () =>
      buildDeleteOptions(deletionImpact ?? null).map((option) => ({
        key: option.mode,
        label: `${option.label}\n${option.description}`,
        destructive: option.destructive,
        onPress: option.onSelect,
      })),
    [buildDeleteOptions, deletionImpact]
  );
  const handlePressDelete = useCallback(() => {
    deleteSheetRef.current?.present();
  }, []);

  const handleEdit = () => {
    if (!selectedVariantId) {
      return;
    }

    navigation.navigate('FoodForm', {
      mode: 'edit-food',
      item: applyDisplayValuesToFoodInfo(
        food,
        displayValues,
        selectedVariantId
      ),
      returnKey: route.key,
      foodId: food.id,
      variantId: selectedVariantId,
      customNutrients: selectedCustomNutrients,
      initialValues: {
        name: food.name,
        brand: food.brand ?? '',
        notes: food.notes ?? '',
        nutriScoreCategory: food.nutriScoreCategory ?? '',
        servingSize: String(displayValues.servingSize),
        servingUnit: displayValues.servingUnit,
        calories: String(displayValues.calories),
        protein: String(displayValues.protein),
        carbs: String(displayValues.carbs),
        fat: String(displayValues.fat),
        fiber: displayValues.fiber != null ? String(displayValues.fiber) : '',
        saturatedFat:
          displayValues.saturatedFat != null
            ? String(displayValues.saturatedFat)
            : '',
        sodium:
          displayValues.sodium != null ? String(displayValues.sodium) : '',
        sugars:
          displayValues.sugars != null ? String(displayValues.sugars) : '',
        transFat:
          displayValues.transFat != null ? String(displayValues.transFat) : '',
        potassium:
          displayValues.potassium != null
            ? String(displayValues.potassium)
            : '',
        calcium:
          displayValues.calcium != null ? String(displayValues.calcium) : '',
        iron: displayValues.iron != null ? String(displayValues.iron) : '',
        caffeineMg:
          displayValues.caffeineMg != null
            ? String(displayValues.caffeineMg)
            : '',
        waterMl:
          displayValues.waterMl != null ? String(displayValues.waterMl) : '',
        alcoholG:
          displayValues.alcoholG != null ? String(displayValues.alcoholG) : '',
        addedSugars:
          displayValues.addedSugars != null
            ? String(displayValues.addedSugars)
            : '',
        cholesterol:
          displayValues.cholesterol != null
            ? String(displayValues.cholesterol)
            : '',
        vitaminA:
          displayValues.vitaminA != null ? String(displayValues.vitaminA) : '',
        vitaminC:
          displayValues.vitaminC != null ? String(displayValues.vitaminC) : '',
      },
    });
  };

  // Favorite star (accent-tinted, reads as a button) sits before the neutral
  // Edit action, matching the food-log screen's header order.
  const rightItems: HeaderItem[] = [
    ...(canFavorite
      ? [
          {
            kind: 'icon',
            sfSymbol: isFavorite ? 'star.fill' : 'star',
            ionicon: isFavorite ? 'star' : 'star-outline',
            role: 'primary',
            // Gated on the toggle's own mutation: onMutate flips the cache
            // optimistically, so a double tap before settle would send the
            // opposite op and the two writes could land out of order.
            disabled: isFavoritePending,
            onPress: handleToggleFavorite,
            accessibilityLabel: isFavorite
              ? t('common.removeFromFavorites', {
                  defaultValue: 'Remove from favorites',
                })
              : t('common.addToFavorites', {
                  defaultValue: 'Add to favorites',
                }),
            identifier: 'food-detail-favorite',
          } as const,
        ]
      : []),
    ...(canManageFood
      ? [
          {
            kind: 'icon',
            sfSymbol: isPublic
              ? 'lock.fill'
              : 'point.3.connected.trianglepath.dotted',
            ionicon: isPublic ? 'lock-closed-outline' : 'share-social-outline',
            role: 'secondary',
            useIoniconOnIOS: !isPublic,
            disabled: updateShareMutation.isPending,
            onPress: handleToggleShare,
            accessibilityLabel: isPublic
              ? t('foodDetail.makePrivate', { defaultValue: 'Make private' })
              : t('foodDetail.sharePublic', {
                  defaultValue: 'Share with public',
                }),
            identifier: 'food-detail-share',
          } as const,
          {
            kind: 'text',
            label: t('common.edit', { defaultValue: 'Edit' }),
            role: 'secondary',
            disabled: !selectedVariantId,
            onPress: handleEdit,
            accessibilityLabel: t('foodDetail.editFood', {
              defaultValue: 'Edit food',
            }),
            identifier: 'food-detail-edit',
          } as const,
        ]
      : []),
  ];
  const header = useScreenHeader({
    borderless: true,
    left: { kind: 'back' },
    right: rightItems.length > 0 ? rightItems : null,
  });

  const renderContent = () => {
    return (
      <ScrollView
        className="flex-1"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 16,
          paddingBottom: insets.bottom + activeWorkoutBarPadding + 16,
          gap: 16,
        }}
      >
        <FoodNutritionSummary
          name={food.name}
          brand={food.brand}
          values={displayValues}
          showNetCarbs={showNetCarbs}
          provider_verified={food.provider_verified}
          provider_type={food.provider_type}
          customNutrients={selectedCustomNutrients}
        />

        {isFeatureEnabled('nutriScore') && food.healthScore?.nutri_score ? (
          <NutriScoreBadge nutriScore={food.healthScore.nutri_score} />
        ) : null}

        {frontOfPackRegion !== 'none' && food.healthScore ? (
          <FrontOfPackWarnings
            region={frontOfPackRegion}
            warnings={food.healthScore.warnings[frontOfPackRegion]}
          />
        ) : null}

        {food.notes ? (
          <View className="bg-surface rounded-xl p-4">
            <Text className="text-text-secondary text-sm mb-2">
              {t('foodDetail.notes', { defaultValue: 'Notes' })}
            </Text>
            <NoteMarkdown
              text={food.notes}
              fontSize={14}
              images={usableFoodImages(food.images)}
            />
          </View>
        ) : null}

        <View className="bg-surface rounded-xl p-4">
          <View className="flex-row items-center justify-between mb-2">
            <Text className="text-text-secondary text-sm">
              {t('foodDetail.serving', { defaultValue: 'Serving' })}
            </Text>
            {isLocalFood && isSelectedVariantDefault ? (
              <View className="bg-raised px-2 py-0.5 rounded-full">
                <Text className="text-text-secondary text-xs font-medium">
                  {t('foodDetail.defaultBadge', { defaultValue: 'Default' })}
                </Text>
              </View>
            ) : null}
          </View>
          {variantOptions.length > 1 ? (
            <BottomSheetPicker
              value={selectedVariantId ?? variantOptions[0].id}
              options={variantOptions.map((option) => {
                const isDefault = variants?.some(
                  (variant) =>
                    variant.id === option.id && variant.is_default === true
                );
                return {
                  label: isDefault
                    ? `${option.label} (${t('foodDetail.defaultBadge', { defaultValue: 'Default' })})`
                    : option.label,
                  value: option.id,
                };
              })}
              onSelect={setSelectedVariantId}
              title={t('foodDetail.selectServing', {
                defaultValue: 'Select Serving',
              })}
              renderTrigger={({ onPress }) => (
                <TouchableOpacity
                  onPress={onPress}
                  activeOpacity={0.7}
                  className="flex-row items-center justify-between"
                  accessibilityRole="button"
                  accessibilityLabel={t('foodDetail.servingOptions', {
                    defaultValue: 'Serving options',
                  })}
                >
                  <Text className="text-text-primary text-base font-medium flex-1 mr-3">
                    {selectedVariantLabel}
                  </Text>
                  <Icon name="chevron-down" size={16} color={textPrimary} />
                </TouchableOpacity>
              )}
            />
          ) : (
            <Text className="text-text-primary text-base font-medium">
              {selectedVariantLabel}
            </Text>
          )}

          {isVariantsLoading ? (
            <View className="flex-row items-center mt-3">
              <ActivityIndicator size="small" color={accentColor} />
              <Text className="text-text-secondary text-sm ml-2">
                {t('foodDetail.loadingServingOptions', {
                  defaultValue: 'Loading serving options...',
                })}
              </Text>
            </View>
          ) : null}

          {isVariantsError ? (
            <Text className="text-text-secondary text-sm mt-3">
              {t('foodDetail.servingOptionsError', {
                defaultValue:
                  'Some serving options could not be loaded right now.',
              })}
            </Text>
          ) : null}

          {canManageVariants && hasMultipleVariants ? (
            <View className="mt-3 pt-3 border-t border-border-subtle">
              {isSelectedVariantDefault ? (
                <Text className="text-text-secondary text-xs">
                  {t('foodDetail.defaultServingHint', {
                    defaultValue:
                      'Switch to another serving to change the default or delete it.',
                  })}
                </Text>
              ) : (
                <View className="flex-row items-center justify-between gap-4">
                  <TouchableOpacity
                    onPress={() => {
                      void handleSetDefaultServing();
                    }}
                    disabled={isVariantActionPending}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel={t('foodDetail.setAsDefault', {
                      defaultValue: 'Set as default',
                    })}
                  >
                    <Text
                      className="text-sm font-medium"
                      style={{ color: accentColor }}
                    >
                      {isSettingDefaultVariant
                        ? t('common.saving', { defaultValue: 'Saving…' })
                        : t('foodDetail.setAsDefault', {
                            defaultValue: 'Set as default',
                          })}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={handleDeleteServing}
                    disabled={isVariantActionPending}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel={t('foodDetail.deleteServing', {
                      defaultValue: 'Delete serving',
                    })}
                  >
                    <Text
                      className="text-sm font-medium"
                      style={{ color: dangerColor }}
                    >
                      {isDeletingVariant
                        ? t('common.deleting', { defaultValue: 'Deleting...' })
                        : t('foodDetail.deleteServing', {
                            defaultValue: 'Delete serving',
                          })}
                    </Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          ) : null}
        </View>

        {canFindOffPhoto ? (
          <OpenFoodFactsPhotoCard
            key={`${food.id}:${food.barcode ?? ''}`}
            foodId={food.id}
            onPhotoAdded={handleOffPhotoAdded}
          />
        ) : null}

        {canManageFood && (
          <SettingsRowGroup>
            <SettingsRow
              icon="scan"
              title={t('foodDetail.barcode', { defaultValue: 'Barcode' })}
              subtitle={
                food.barcode ? (
                  food.barcode
                ) : (
                  <Text className="text-sm text-text-secondary mt-0.5">
                    {t('common.notSet', { defaultValue: 'Not set' })}
                  </Text>
                )
              }
              onPress={() =>
                navigation.navigate('EditBarcode', {
                  foodId: food.id,
                  foodName: food.name,
                  currentBarcode: food.barcode ?? null,
                  returnKey: route.key,
                })
              }
            />
          </SettingsRowGroup>
        )}

        <Button
          variant="primary"
          onPress={() =>
            navigation.navigate('FoodEntryAdd', {
              item: applyDisplayValuesToFoodInfo(
                food,
                displayValues,
                selectedVariantId
              ),
            })
          }
        >
          <Text className="text-white text-base font-semibold">
            {t('foodDetail.logFood', { defaultValue: 'Log Food' })}
          </Text>
        </Button>

        {canAddNfcTag && tagVariantId ? (
          <AddNfcTagRow
            className=""
            onPress={() =>
              navigation.navigate('ActionTagForm', {
                presetAction: {
                  type: 'food',
                  food_id: food.id,
                  variant_id: tagVariantId,
                  quantity: displayValues.servingSize,
                  unit: displayValues.servingUnit,
                  meal: { mode: 'auto' },
                },
                presetLabel: food.name,
              })
            }
            subtitle={
              tagsForFood > 0
                ? t('actionTags.food.count', {
                    count: tagsForFood,
                    formattedCount: formatLocalizedNumber(tagsForFood),
                    defaultValue: '{{formattedCount}} tags log this food',
                    defaultValue_one: '{{formattedCount}} tag logs this food',
                    defaultValue_other: '{{formattedCount}} tags log this food',
                  })
                : t('actionTags.food.hint', {
                    defaultValue: 'Tap a sticker to log this food',
                  })
            }
          />
        ) : null}

        {canManageFood && (
          <Button
            variant="destructive"
            onPress={handlePressDelete}
            disabled={isDeletePending}
          >
            {isDeletePending
              ? t('common.deleting', { defaultValue: 'Deleting...' })
              : t('foodDetail.deleteFood', { defaultValue: 'Delete Food' })}
          </Button>
        )}
      </ScrollView>
    );
  };

  return (
    <View className="flex-1 bg-background">
      {header}
      <ServerGate offlineCapable>{renderContent()}</ServerGate>

      <ActionSheet
        ref={deleteSheetRef}
        title={t('foodDetail.deleteSheetTitle', {
          defaultValue: 'Delete food',
        })}
        items={deleteSheetItems}
      />
    </View>
  );
};

export default FoodDetailScreen;
