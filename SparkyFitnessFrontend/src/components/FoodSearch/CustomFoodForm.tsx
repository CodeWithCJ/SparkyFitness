import FoodSourceCredit from '@/components/FoodSourceCredit';
import { useState, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NumericInput } from '@/components/NumericInput';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

import { Plus, Camera, RefreshCw, Loader2 } from 'lucide-react';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useIsMobile } from '@/hooks/use-mobile';
import ConfirmationDialog from '@/components/ui/ConfirmationDialog';
import { BarcodeScannerDialog } from './BarcodeScannerDialog';
import { MarkdownEditor } from '@/components/ui/MarkdownEditor';
import { ProviderNutrientViewer } from './ProviderNutrientViewer';
import ProviderVerifiedBadge from './ProviderVerifiedBadge';
import type { Food, FoodVariant } from '@/types/food';

import { useCustomNutrients } from '@/hooks/Foods/useCustomNutrients';
import { VariantCard } from './VariantCard';
import { NamedPortionEditor, NamedPortionSummary } from './NamedPortionEditor';
import { useCustomFoodForm } from '@/hooks/Foods/useFoodForm';
import { useSyncFoodFromSourceMutation } from '@/hooks/Foods/useFoodSourceSync';
import { getProviderDisplayName } from '@/utils/foodProviderLabels';
import { useActiveAIService } from '@/hooks/AI/useAIServiceSettings';
import { useUserAiConfigAllowed } from '@/hooks/AI/useUserAiConfigAllowed';
import { UNIT_GROUPS } from '@/constants/foodForm';
import { deriveSavedAiUnits } from '@/utils/foodAiUnits';
import {
  canAddFoodUnit,
  getConversionFactor,
  NUTRI_SCORE_CATEGORIES,
  parseNamedFoodPortion,
  type FoodPortionDefinition,
} from '@workspace/shared';
import type { FoodSourceRefreshResult } from '@workspace/shared';
import { useAuth } from '@/hooks/useAuth';
import { toast } from '@/hooks/use-toast';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { FoodImagePicker } from './FoodImagePicker';
import { resolveFoodImageSrc } from '@/utils/foodImages';
import { useOpenFoodFactsContributionAvailability } from '@/hooks/Foods/useOpenFoodFactsContribution';
import {
  hasContributableBarcode,
  isOpenFoodFactsContributionCandidate,
} from '@/utils/openFoodFactsContribution';
import OpenFoodFactsContributionDialog from '@/pages/Foods/OpenFoodFactsContributionDialog';
import { useNutriScoreCategoryLabels } from '@/hooks/Foods/useNutriScoreCategoryLabels';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';

interface CustomFoodFormProps {
  onSave: (foodData: Food) => void;
  food?: Food;
  initialVariants?: FoodVariant[];
  visibleNutrients?: string[];
}

const CustomFoodForm = ({
  onSave,
  food,
  initialVariants,
  visibleNutrients: passedVisibleNutrients,
}: CustomFoodFormProps) => {
  const { t } = useTranslation();
  const nutriScoreCategoryLabels = useNutriScoreCategoryLabels();
  const { isShown: isFeatureShown } = useWebFeatures();

  // A portion typed into a unit picker is added to the Named portions card,
  // not to the row being edited, so say where it went and bring it into view.
  const addPortionAndShow = (definition: FoodPortionDefinition): boolean => {
    const added = addNamedPortion(definition);
    if (!added) return false;
    const label = `${definition.name} (${definition.amount} ${definition.unit})`;
    toast({
      title: t('customFoodForm.portionAdded', 'Added "{{label}}"', { label }),
      description: t(
        'customFoodForm.portionAddedHint',
        'It is in the Named portions section. Save the food to keep it.'
      ),
    });
    window.setTimeout(() => {
      const card = document.getElementById('named-portions-card');
      if (!card) return;
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      card.classList.add('ring-2', 'ring-primary');
      window.setTimeout(
        () => card.classList.remove('ring-2', 'ring-primary'),
        2000
      );
    }, 200);
    return true;
  };
  const {
    nutrientDisplayPreferences,
    energyUnit,
    convertEnergy,
    aiAssistedConversions,
  } = usePreferences();
  const isMobile = useIsMobile();
  const platform = isMobile ? 'mobile' : 'desktop';
  const { data: customNutrients } = useCustomNutrients();
  const { available: contributionsAvailable, userId: contributionUserId } =
    useOpenFoodFactsContributionAvailability();
  const [contributionFood, setContributionFood] = useState<Food | null>(null);
  const previewAfterSave = useRef(false);

  // AI gate for the per-row Convert-with-AI button: admin allows user AI
  // config + active AI service exists + per-user preference is on. Re-checked
  // each render so flipping the toggle takes effect live.
  const userAiConfigAllowedQuery = useUserAiConfigAllowed();
  const userAiConfigAllowed = userAiConfigAllowedQuery.data === true;
  const activeAiServiceQuery = useActiveAIService(userAiConfigAllowed);
  const aiEstimatesAvailable =
    aiAssistedConversions === true &&
    userAiConfigAllowed &&
    !!activeAiServiceQuery.data;

  const {
    formData,
    variants,
    managedPortionRows,
    variantErrors,
    loading,
    showSyncConfirmation,
    syncTouchesPhotos,
    loadedVariants,
    conversionBaseVariants,
    hasTrustedCompatibilityBase,
    manualUnitConversionPending,
    aiEstimatedUnits,
    updateField,
    reloadFromServer,
    addVariant,
    addNamedPortion,
    applyTypedUnit,
    foodUnits,
    portionUnit,
    duplicateVariant,
    removeVariant,
    updateVariant,
    applyProviderNutrientMatch,
    applyAiEstimate,
    handleSubmit,
    handleSyncConfirmation,
    showBarcodeConflictConfirmation,
    setShowBarcodeConflictConfirmation,
    barcodeConflictFoodName,
    handleBarcodeConflictConfirm,
    imageItems,
    setImageItems,
  } = useCustomFoodForm({
    food,
    initialVariants,
    onSave: (savedFood) => {
      if (
        previewAfterSave.current &&
        contributionsAvailable &&
        isOpenFoodFactsContributionCandidate(savedFood, contributionUserId)
      ) {
        setContributionFood(savedFood);
      } else {
        onSave(savedFood);
      }
      previewAfterSave.current = false;
    },
    aiEstimatesAvailable,
  });
  // A store label code is never contributed: Open Food Facts takes GTINs only.
  const canOfferContribution =
    contributionsAvailable &&
    (!food ||
      isOpenFoodFactsContributionCandidate(
        { ...food, barcode: formData.barcode },
        contributionUserId
      )) &&
    hasContributableBarcode(formData.barcode);

  const { mutateAsync: syncFoodFromSource } = useSyncFoodFromSourceMutation();
  // Covers the server sync and the reload that follows, so the form cannot be
  // saved with the values it showed before the sync.
  const [isRefreshingFromSource, setIsRefreshingFromSource] = useState(false);
  // The sync saved but the form could not reload the saved servings: saving
  // what the form still shows would write the old values back.
  const [sourceReloadFailed, setSourceReloadFailed] = useState(false);
  const formBusy = loading || isRefreshingFromSource || sourceReloadFailed;
  const [confirmSourceSync, setConfirmSourceSync] = useState(false);
  const [syncDiaryEntries, setSyncDiaryEntries] = useState(false);

  // Saves on the server with the same rules as a bulk sync, then reloads the
  // form from what was saved.
  const handleRefreshFromSource = async () => {
    if (!food?.id || formBusy) return;
    setConfirmSourceSync(false);
    setIsRefreshingFromSource(true);
    try {
      const result = await syncFoodFromSource({
        foodId: food.id,
        updateDiaryEntries: syncDiaryEntries,
      });
      // A skipped or failed sync changed nothing, so there is nothing to load.
      if (result.outcome === 'updated' || result.outcome === 'unchanged') {
        try {
          await reloadFromServer();
        } catch {
          setSourceReloadFailed(true);
          toast({
            title: t('customFoodForm.sourceSyncUpdated', 'Synced from source'),
            description: t(
              'customFoodForm.sourceSyncReloadFailed',
              'The food was saved, but this form could not load the new values. Close and reopen it before making changes.'
            ),
            variant: 'destructive',
          });
          return;
        }
      }
      toast({
        title: sourceSyncTitle(result.outcome),
        description: sourceSyncSummary(result),
        variant:
          result.outcome === 'failed' || result.outcome === 'skipped'
            ? 'destructive'
            : 'default',
      });
    } catch {
      // The server can save the food and then fail on a later step (meals or
      // diary), so load what is saved now rather than keep values a save
      // would write back.
      let reloaded = false;
      try {
        await reloadFromServer();
        reloaded = true;
      } catch {
        setSourceReloadFailed(true);
      }
      toast({
        title: t(
          'foodDatabaseManager.failedToRefreshFoodFromSource',
          'Failed to refresh food data from source.'
        ),
        description: reloaded
          ? t(
              'customFoodForm.sourceSyncFailedReloaded',
              'The form now shows what is saved.'
            )
          : t(
              'customFoodForm.sourceSyncFailedReloadFailed',
              'Part of the sync may have been saved, but this form could not load it. Close and reopen it before making changes.'
            ),
        variant: 'destructive',
      });
    } finally {
      setIsRefreshingFromSource(false);
    }
  };

  const sourceSyncTitle = (outcome: FoodSourceRefreshResult['outcome']) => {
    switch (outcome) {
      case 'updated':
        return t('customFoodForm.sourceSyncUpdated', 'Synced from source');
      case 'unchanged':
        return t(
          'customFoodForm.sourceSyncUnchanged',
          'Already matches the source'
        );
      case 'skipped':
        return t('customFoodForm.sourceSyncSkipped', 'Not synced');
      default:
        return t(
          'foodDatabaseManager.failedToRefreshFoodFromSource',
          'Failed to refresh food data from source.'
        );
    }
  };

  const sourceSyncWarning = (warning: string): string => {
    switch (warning) {
      case 'no_unit_conversion':
        return t(
          'foodSourceSync.warnings.no_unit_conversion',
          'Some servings could not be converted and were left unchanged.'
        );
      case 'meal_serving_conversion':
        return t(
          'foodSourceSync.warnings.meal_serving_conversion',
          'Some meal ingredients could not be converted to their saved serving and were left unchanged.'
        );
      case 'diary_sync_superseded':
        return t(
          'foodSourceSync.warnings.diary_sync_superseded',
          'Some diary entries were not refreshed because the food changed during the sync.'
        );
      case 'meal_update_failed':
        return t(
          'foodSourceSync.warnings.meal_update_failed',
          'Your meals that use this food could not be updated.'
        );
      case 'diary_update_failed':
        return t(
          'foodSourceSync.warnings.diary_update_failed',
          'Past diary entries could not be updated.'
        );
      default:
        return warning;
    }
  };

  const sourceSyncSummary = (result: FoodSourceRefreshResult): string => {
    if (result.outcome === 'skipped' || result.outcome === 'failed') {
      return result.reason
        ? t(`foodSourceSync.reasons.${result.reason}`, result.reason)
        : '';
    }
    const parts = [
      t('customFoodForm.sourceSyncServingsUpdated', {
        count: result.servings_updated,
        defaultValue: '{{count}} servings updated',
      }),
      t('customFoodForm.sourceSyncServingsAdded', {
        count: result.servings_added,
        defaultValue: '{{count}} added',
      }),
    ];
    if (result.diary_entries_updated > 0) {
      parts.push(
        t('customFoodForm.sourceSyncDiaryEntries', {
          count: result.diary_entries_updated,
          defaultValue: '{{count}} diary entries updated',
        })
      );
    }
    for (const warning of result.warnings) {
      parts.push(sourceSyncWarning(warning));
    }
    return parts.join(' · ');
  };

  // Only already-saved photos can be embedded in a note: a staged file exists
  // solely in the browser until the food is saved, so it has no path to link.
  const savedImageOptions = useMemo(
    () =>
      imageItems.flatMap((item) => {
        if (item.kind !== 'saved') return [];
        const src = resolveFoodImageSrc(item.path);
        return src ? [{ path: src, src }] : [];
      }),
    [imageItems]
  );

  const [showBarcodeScanner, setShowBarcodeScanner] = useState(false);

  // Typed units go on your own food, or a new one (#4161, #1940).
  const { user } = useAuth();
  const canAddUnit = canAddFoodUnit({
    saved: !!food?.id,
    ownerId: food?.user_id,
    viewerId: user?.id,
    actingOnBehalf: !!user?.activeUserId && user.activeUserId !== user.id,
  });

  // The food's default variant is the AI estimation source. Lookup by flag
  // rather than by position — submit-time validation guarantees exactly one.
  const defaultVariant =
    variants.find((v) => v.is_default) ?? variants[0] ?? null;
  const trustedDefaultVariant =
    conversionBaseVariants.find((v) => v.is_default) ?? defaultVariant;

  const foodDatabasePreferences = nutrientDisplayPreferences.find(
    (p) => p.view_group === 'food_database' && p.platform === platform
  );
  const visibleNutrients =
    passedVisibleNutrients ||
    (foodDatabasePreferences
      ? foodDatabasePreferences.visible_nutrients
      : Object.keys(variants[0] || {}));

  // Units already SAVED as AI variants on this food. Shared across every
  // row's dropdown so the sparkle shows on the AI unit no matter which row
  // the user opens. Built from `loadedVariants` so fresh in-form estimates
  // wait until the user commits via Save Food before appearing.
  const savedAiUnits = useMemo(
    () => deriveSavedAiUnits(loadedVariants, variants, aiEstimatedUnits),
    [aiEstimatedUnits, loadedVariants, variants]
  );

  const compatibleUnitsByIndex = useMemo(() => {
    const allUnits = UNIT_GROUPS.flatMap((group) => group.units);

    return variants.map((_, index) => {
      const compatibleUnits = new Set<string>();
      const trustedBase = conversionBaseVariants[index];

      const addCompatibleUnitsFromBase = (baseUnit: string) => {
        allUnits.forEach((candidateUnit) => {
          if (
            candidateUnit === baseUnit ||
            getConversionFactor(baseUnit, candidateUnit) !== null
          ) {
            compatibleUnits.add(candidateUnit);
          }
        });
      };

      if (
        trustedBase &&
        trustedBase.source !== 'ai_estimate' &&
        typeof trustedBase.serving_unit === 'string' &&
        trustedBase.serving_unit.length > 0
      ) {
        addCompatibleUnitsFromBase(trustedBase.serving_unit);
      }

      loadedVariants.forEach((loadedVariant, donorIndex) => {
        if (
          donorIndex === index ||
          !loadedVariant?.id ||
          loadedVariant.source === 'ai_estimate' ||
          typeof loadedVariant.serving_unit !== 'string' ||
          loadedVariant.serving_unit.length === 0
        ) {
          return;
        }

        addCompatibleUnitsFromBase(loadedVariant.serving_unit);
      });

      return Array.from(compatibleUnits);
    });
  }, [conversionBaseVariants, loadedVariants, variants]);

  const renderVariantCard = (
    variant: (typeof variants)[number],
    index: number
  ) => {
    // The AI anchor is ALWAYS the food's trusted default
    // variant — using a single source of truth avoids
    // compounding AI estimates on top of each other (which
    // would happen if we anchored on the row's previous state
    // when that state was itself an AI value).
    //
    // Button visibility rules:
    //   • Default row: only show when it's pending a unit swap.
    //   • Non-default row, non-AI: show when the row's unit
    //     differs from the trusted default's unit (the AI
    //     estimate fills the gap math can't bridge).
    //   • AI-tagged row: show only while pending a unit swap
    //     (a settled AI estimate needs no re-trigger; once a
    //     fresh estimate lands, the button hides until the
    //     user picks another unit).
    const isPendingSwap = manualUnitConversionPending[index] === true;
    const isDefaultRow =
      variant.is_default === true || defaultVariant === variant;
    const isAiRow = variant.source === 'ai_estimate';
    const shouldOfferButton = isAiRow
      ? isPendingSwap
      : isDefaultRow
        ? isPendingSwap
        : true;
    const aiEstimateAnchorUnit =
      shouldOfferButton && trustedDefaultVariant
        ? trustedDefaultVariant.serving_unit
        : null;

    const variantCard = (
      <VariantCard
        key={index}
        index={index}
        variant={variant}
        nutritionReadOnly={managedPortionRows?.[index] ?? false}
        variantError={variantErrors[index] ?? ''}
        visibleNutrients={visibleNutrients}
        energyUnit={energyUnit}
        convertEnergy={convertEnergy}
        customNutrients={customNutrients}
        showCompatibleUnitIndicators={
          (hasTrustedCompatibilityBase[index] ?? false) ||
          (compatibleUnitsByIndex[index]?.length ?? 0) > 0
        }
        food={{
          // Sentinel id for foods that haven't been saved yet —
          // the AI endpoint only uses foodId for
          // telemetry/context, not for DB lookup, so a string
          // suffices.
          id: food?.id || 'pending-new-food',
          name: formData.name || food?.name || '',
          brand: formData.brand || food?.brand || null,
        }}
        defaultVariant={defaultVariant}
        aiEstimateAnchorUnit={aiEstimateAnchorUnit}
        aiEstimatesAvailable={aiEstimatesAvailable}
        // Cross-row AI sparkle: each row's dropdown surfaces
        // the AI marker on every SAVED AI unit on this food,
        // not just the row's own unit. Fresh in-form estimates
        // wait until Save before appearing in the picker.
        savedAiUnits={savedAiUnits}
        aiEstimatedUnit={aiEstimatedUnits[index] ?? null}
        compatibleUnits={compatibleUnitsByIndex[index] ?? []}
        onApplyAiEstimate={applyAiEstimate}
        onUpdate={updateVariant}
        typedUnit={
          canAddUnit
            ? {
                existingUnits: foodUnits,
                portionUnit,
                onAddPortion: addPortionAndShow,
                onUseUnit: applyTypedUnit,
              }
            : undefined
        }
        onDuplicate={duplicateVariant}
        onRemove={removeVariant}
      />
    );

    return variantCard;
  };

  return (
    <>
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>
              {food && food.id
                ? t('customFoodForm.titleEdit', 'Edit Food')
                : t('customFoodForm.titleAdd', 'Add Custom Food')}
            </CardTitle>
            {food?.provider_verified ? <ProviderVerifiedBadge /> : null}
          </div>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={(event) => {
              const submitter = (event.nativeEvent as SubmitEvent).submitter;
              previewAfterSave.current =
                canOfferContribution &&
                submitter instanceof HTMLButtonElement &&
                submitter.value === 'openfoodfacts-preview';
              if (isRefreshingFromSource) {
                event.preventDefault();
                return;
              }
              void handleSubmit(event);
            }}
            className="space-y-6"
          >
            {/* Nothing in the form can change while a sync runs: the reload
                that follows replaces the servings and photos. */}
            <fieldset
              disabled={isRefreshingFromSource || sourceReloadFailed}
              className="contents"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="name">
                    {t('customFoodForm.foodNameLabel', 'Food Name *')}
                  </Label>
                  <Input
                    id="name"
                    value={formData.name}
                    onChange={(e) => updateField('name', e.target.value)}
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="brand">
                    {t('customFoodForm.brand', 'Brand')}
                  </Label>
                  <Input
                    id="brand"
                    value={formData.brand}
                    onChange={(e) => updateField('brand', e.target.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                <div>
                  <Label htmlFor="barcode">
                    {t('customFoodForm.barcode', 'Barcode')}
                  </Label>
                  <div className="flex gap-2 mt-1">
                    <Input
                      id="barcode"
                      placeholder={t(
                        'customFoodForm.barcodePlaceholder',
                        'e.g. 012345678905'
                      )}
                      value={formData.barcode}
                      onChange={(e) => updateField('barcode', e.target.value)}
                      maxLength={48}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setShowBarcodeScanner(true)}
                      className="flex items-center gap-1.5 shrink-0"
                    >
                      <Camera className="w-4 h-4" />
                      <span>{t('customFoodForm.scan', 'Scan')}</span>
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">
                    {t(
                      'customFoodForm.barcodeHelpLabels',
                      'Optional. Product barcodes are 8 to 14 digits; store labels such as Amazon codes can also have letters.'
                    )}
                  </p>
                </div>
                {food?.provider_type ? (
                  <div>
                    <Label htmlFor="dataSource">
                      {t('customFoodForm.dataSource', 'Data source')}
                    </Label>
                    <Input
                      id="dataSource"
                      readOnly
                      value={getProviderDisplayName(food.provider_type)}
                      className="mt-1"
                    />
                    <FoodSourceCredit
                      providerType={food.provider_type}
                      className="mt-1"
                    />
                    {food.provider_external_id && food.id ? (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setConfirmSourceSync(true)}
                        disabled={formBusy}
                        className="flex items-center gap-1.5 shrink-0 mt-1 w-full"
                      >
                        {isRefreshingFromSource ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <RefreshCw className="w-4 h-4" />
                        )}
                        <span>
                          {t(
                            'customFoodForm.refreshFromSource',
                            'Refresh from source'
                          )}
                        </span>
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <div className="pt-2">
                <FoodImagePicker
                  idPrefix="custom-food"
                  items={imageItems}
                  onItemsChange={setImageItems}
                />
              </div>

              <div className="flex items-center space-x-2 pt-2">
                <Checkbox
                  id="is_quick_food"
                  checked={formData.is_quick_food}
                  onCheckedChange={(checked) =>
                    updateField('is_quick_food', !!checked)
                  }
                />
                <Label htmlFor="is_quick_food" className="text-sm font-medium">
                  {t(
                    'customFoodForm.quickAddLabel',
                    "Quick Add (don't save to my food list for future use)"
                  )}
                </Label>
              </div>

              {!formData.is_quick_food && (
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="shared_with_public"
                    checked={formData.shared_with_public}
                    onCheckedChange={(checked) =>
                      updateField('shared_with_public', !!checked)
                    }
                  />
                  <Label
                    htmlFor="shared_with_public"
                    className="text-sm font-medium"
                  >
                    {t(
                      'customFoodForm.sharePublicLabel',
                      'Share this food publicly'
                    )}
                  </Label>
                </div>
              )}

              <ProviderNutrientViewer
                food={food}
                onApplyMatch={applyProviderNutrientMatch}
              />

              <NamedPortionEditor
                id="named-portions-card"
                unit={portionUnit}
                onAdd={addNamedPortion}
                existingUnits={foodUnits}
              >
                {variants.map((variant, index) =>
                  parseNamedFoodPortion(variant.serving_unit) ? (
                    <NamedPortionSummary
                      key={index}
                      label={`${variant.serving_size} ${variant.serving_unit}`}
                      nutrition={`${convertEnergy(Number(variant.calories) || 0, 'kcal', energyUnit).toFixed(0)} ${energyUnit}`}
                      onRemove={() => removeVariant(index)}
                    >
                      {renderVariantCard(variant, index)}
                    </NamedPortionSummary>
                  ) : null
                )}
              </NamedPortionEditor>

              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-semibold">
                    {t('customFoodForm.unitVariants', 'Unit Variants')}
                  </h3>
                  <Button type="button" onClick={addVariant} size="sm">
                    <Plus className="w-4 h-4 mr-1" />
                    {t('customFoodForm.addUnit', 'Add Unit')}
                  </Button>
                </div>
                <p className="text-sm text-gray-600">
                  {t(
                    'customFoodForm.unitVariantsHelp',
                    'Add different unit measurements for this food with specific nutrition values for each unit.'
                  )}
                </p>

                <div className="space-y-6">
                  {variants.map((variant, index) =>
                    parseNamedFoodPortion(variant.serving_unit)
                      ? null
                      : renderVariantCard(variant, index)
                  )}
                </div>
              </div>

              {isFeatureShown('nutriScore') && (
                <div className="grid grid-cols-1 gap-4 pt-2 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="food-nutri-score-category">
                      {t(
                        'customFoodForm.nutriScoreCategoryLabel',
                        'Nutri-Score category'
                      )}
                    </Label>
                    <Select
                      value={formData.nutri_score_category ?? 'general'}
                      onValueChange={(value) =>
                        updateField('nutri_score_category', value)
                      }
                    >
                      <SelectTrigger id="food-nutri-score-category">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {NUTRI_SCORE_CATEGORIES.map((category) => (
                          <SelectItem key={category} value={category}>
                            {nutriScoreCategoryLabels[category]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="food-fvl-percent">
                      {t(
                        'customFoodForm.fruitVegLegumePercentLabel',
                        'Fruit, vegetables & legumes (%)'
                      )}
                    </Label>
                    <NumericInput
                      id="food-fvl-percent"
                      min="0"
                      max="100"
                      step="0.01"
                      decimals={2}
                      value={formData.fruit_veg_legume_percent}
                      onValueChange={(value) =>
                        updateField('fruit_veg_legume_percent', value)
                      }
                      placeholder={t('customFoodForm.unknown', 'Unknown')}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground sm:col-span-2">
                    {t(
                      'customFoodForm.healthScoreHelp',
                      'Used for the Nutri-Score and front-of-pack warnings. The category picks the scoring table: a drink in ml is only scored as a beverage when you choose Beverage. Added sugars is a nutrient of each serving size above; leave it empty if the label does not state it.'
                    )}
                  </p>
                </div>
              )}

              {/*
              Last before the save button: the nutrition rows above are the
              point of this form, and a long recipe ahead of them would push
              them off-screen.
            */}
              <div className="pt-2 space-y-1.5">
                <Label htmlFor="food-notes">
                  {t('customFoodForm.notesLabel', 'Notes')}
                </Label>
                <p className="text-xs text-muted-foreground">
                  {t(
                    'customFoodForm.notesHelp',
                    'Details you want to remember every time you log this — how you order it, or a recipe. Supports markdown.'
                  )}
                </p>
                <MarkdownEditor
                  id="food-notes"
                  value={formData.notes}
                  onChange={(next) => updateField('notes', next)}
                  placeholder={t(
                    'customFoodForm.notesPlaceholder',
                    'e.g. White rice, double chicken, mild salsa, no beans'
                  )}
                  imageOptions={savedImageOptions}
                />
              </div>

              <Button type="submit" disabled={formBusy} className="w-full">
                {loading
                  ? t('customFoodForm.saving', 'Saving...')
                  : food && food.id
                    ? t('customFoodForm.updateFood', 'Update Food')
                    : t('customFoodForm.addFood', 'Add Food')}
              </Button>
              {canOfferContribution && (
                <Button
                  type="submit"
                  value="openfoodfacts-preview"
                  variant="outline"
                  disabled={formBusy}
                  className="w-full"
                >
                  {t(
                    'openFoodFactsContribution.saveAndPreview',
                    'Save and preview contribution'
                  )}
                </Button>
              )}
              {sourceReloadFailed && (
                <p className="text-sm text-destructive">
                  {t(
                    'customFoodForm.sourceSyncReopen',
                    'This form could not load the synced values. Close and reopen it before making changes.'
                  )}
                </p>
              )}
            </fieldset>
          </form>
        </CardContent>
      </Card>
      {contributionFood && (
        <OpenFoodFactsContributionDialog
          open
          food={contributionFood}
          onOpenChange={(open) => {
            if (!open) {
              const savedFood = contributionFood;
              setContributionFood(null);
              onSave(savedFood);
            }
          }}
        />
      )}
      {showSyncConfirmation && (
        <ConfirmationDialog
          open={showSyncConfirmation}
          onOpenChange={(open) => {
            if (!open) {
              handleSyncConfirmation('none');
            }
          }}
          // When this save replaced the food's photos the user gets a third
          // outcome, because the two photo results genuinely differ: the
          // confirm action forces the new photo onto every past entry
          // (replacing photos set on individual diary entries, which are then
          // deleted), while the secondary action rewrites nutrition only and
          // leaves every entry's photo alone. With photos untouched there is
          // nothing to decide, so it stays a plain yes/no about nutrition.
          onConfirm={() =>
            handleSyncConfirmation(
              syncTouchesPhotos ? 'nutrition-and-photos' : 'nutrition'
            )
          }
          variant={syncTouchesPhotos ? 'destructive' : 'default'}
          secondaryActionLabel={
            syncTouchesPhotos
              ? t(
                  'customFoodForm.syncConfirmationNutritionOnly',
                  'Update nutrition only'
                )
              : undefined
          }
          onSecondaryAction={
            syncTouchesPhotos
              ? () => handleSyncConfirmation('nutrition')
              : undefined
          }
          title={t(
            'customFoodForm.syncConfirmationTitle',
            'Sync Past Entries?'
          )}
          description={
            syncTouchesPhotos
              ? t(
                  'customFoodForm.syncConfirmationDescriptionWithPhotos',
                  "Do you want to update all your past diary entries for this food with the new nutrition and photos? Updating photos replaces photos you set on individual diary entries, and can't be undone."
                )
              : t(
                  'customFoodForm.syncConfirmationDescription',
                  "Do you want to update all your past diary entries for this food with the new nutrition? Entries you don't update keep their original values."
                )
          }
          confirmLabel={
            syncTouchesPhotos
              ? t(
                  'customFoodForm.syncConfirmationConfirmWithPhotos',
                  'Update nutrition & photos'
                )
              : t('customFoodForm.syncConfirmationConfirm', 'Update')
          }
        />
      )}

      {confirmSourceSync && (
        <ConfirmationDialog
          open={confirmSourceSync}
          onOpenChange={(open) => {
            if (!open) setConfirmSourceSync(false);
          }}
          onConfirm={() => void handleRefreshFromSource()}
          title={t('customFoodForm.sourceSyncTitle', 'Sync from source?')}
          description={
            <div className="space-y-3">
              <p>
                {t(
                  'customFoodForm.sourceSyncDescription',
                  'Every serving takes the source’s nutrition and servings the source lists are added. Your servings, default serving and name stay. This saves right away; unsaved changes in this form are discarded.'
                )}
              </p>
              <div className="flex items-center space-x-2">
                <Checkbox
                  id="source-sync-diary"
                  checked={syncDiaryEntries}
                  onCheckedChange={(checked) =>
                    setSyncDiaryEntries(checked === true)
                  }
                />
                <Label htmlFor="source-sync-diary">
                  {t(
                    'foodSourceSync.updateDiaryEntries',
                    'Update past diary entries'
                  )}
                </Label>
              </div>
            </div>
          }
          confirmLabel={t('customFoodForm.sourceSyncConfirm', 'Sync now')}
        />
      )}

      {showBarcodeConflictConfirmation && (
        <ConfirmationDialog
          open={showBarcodeConflictConfirmation}
          onOpenChange={(open) => {
            if (!open) {
              setShowBarcodeConflictConfirmation(false);
            }
          }}
          onConfirm={handleBarcodeConflictConfirm}
          title={t(
            'customFoodForm.barcodeConflictTitle',
            'Barcode already in use'
          )}
          description={t('customFoodForm.barcodeConflictDescription', {
            existing: barcodeConflictFoodName,
            current: formData.name,
            defaultValue: `This barcode is already attached to "${barcodeConflictFoodName}". Attach it to "${formData.name}" anyway?`,
          })}
        />
      )}

      {showBarcodeScanner && (
        <BarcodeScannerDialog
          isOpen={showBarcodeScanner}
          onOpenChange={setShowBarcodeScanner}
          onBarcodeDetected={(scannedBarcode) => {
            updateField('barcode', scannedBarcode);
            setShowBarcodeScanner(false);
          }}
          hideProvider
          hideManualInput
        />
      )}
    </>
  );
};

export default CustomFoodForm;
