import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, ChevronUp, Search, Trash2 } from 'lucide-react';
import {
  recipeImportNutritionGaps,
  recipeImportSavedSuggestion,
  recipeImportNoteNeedsReview,
  getConversionFactor,
} from '@workspace/shared';
import type {
  RecipeImportCandidate,
  RecipeImportIngredient,
  RecipeImportMapping,
  RecipeImportSuggestionResponse,
} from '@workspace/shared';
import type { Food, FoodVariant } from '@/types/food';
import { useRecipeImportFoodAccess } from '@/hooks/Foods/useRecipeImportQueries';
import FoodSearchDialog from '@/components/FoodSearch/FoodSearchDialog';
import FoodUnitSelector from '@/components/FoodUnitSelector';
import { FoodFormDialog } from '@/components/FoodSearch/FoodFormDialog';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { formatNutrientValue } from '@/utils/nutrientUtils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { RecipeImportMacroLine } from './RecipeImportNutritionPreview';

const issueCopy: Record<RecipeImportIngredient['issues'][number], string> = {
  missing_quantity:
    'Source quantity is missing. Enter the whole-recipe amount.',
  missing_unit: 'Source unit is missing. Select an explicit compatible unit.',
  unstructured_food: 'Source food identity needs manual review.',
  linked_recipe:
    'Linked recipes cannot be imported here. Use a recipe with explicit ingredients.',
  mapping_unavailable:
    'The saved food mapping is unavailable. Choose a food again.',
  incomplete_nutrition:
    'Some optional nutrients are unknown. Known nutrition can still be used.',
  incompatible_unit:
    'Review the quantity in the selected food unit. Volume is never treated as mass.',
};

interface Props {
  ingredient: RecipeImportIngredient;
  mapping?: RecipeImportMapping;
  suggestion?: RecipeImportSuggestionResponse['ingredients'][number];
  onConfirm: (mapping: RecipeImportMapping) => void;
  onRemove?: () => void;
  onForgetSavedMapping?: (mappingId: string) => Promise<boolean>;
  disabled?: boolean;
  position?: number;
}

export default function RecipeImportIngredientRow({
  ingredient,
  mapping,
  suggestion,
  onConfirm,
  onRemove,
  onForgetSavedMapping,
  disabled,
  position,
}: Props) {
  const { t } = useTranslation();
  const originalQuantity =
    ingredient.originalQuantity === undefined
      ? ingredient.quantity
      : ingredient.originalQuantity;
  const { isActingOnBehalf } = useActiveUser();
  const { energyUnit, convertEnergy, getEnergyUnitString } = usePreferences();
  const [searchOpen, setSearchOpen] = useState(false);
  const [selected, setSelected] = useState<{
    food: Food;
    variantId?: string;
  } | null>(null);
  const [external, setExternal] = useState<Food | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Error | null>(null);
  const [forgotten, setForgotten] = useState(false);
  const [showAlternatives, setShowAlternatives] = useState(false);
  const savedChoice = forgotten
    ? null
    : recipeImportSavedSuggestion(ingredient);
  const choice = mapping ?? savedChoice;
  const noteNeedsReview =
    ingredient.noteNeedsReview ?? recipeImportNoteNeedsReview(ingredient.note);
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current += 1;
    },
    []
  );
  const { details, loadFood, loadExternalFood, cacheFood } =
    useRecipeImportFoodAccess(choice?.foodId);
  const variant = choice
    ? (details.data?.variants?.find((item) => item.id === choice.variantId) ??
      (details.data?.default_variant?.id === choice.variantId
        ? details.data?.default_variant
        : undefined))
    : undefined;
  const formatMacro = (
    key: 'calories' | 'protein' | 'carbs' | 'fat',
    value: number | null | undefined
  ) =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0
      ? formatNutrientValue(
          key,
          key === 'calories' ? convertEnergy(value, 'kcal', energyUnit) : value
        )
      : '?';
  const number = (value: number | null | undefined) =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0
      ? value.toLocaleString(undefined, { maximumFractionDigits: 2 })
      : '?';
  const { missingCore, missingNutrients } = recipeImportNutritionGaps(
    variant,
    ingredient.missingNutrients
  );
  const issues = ingredient.issues.filter(
    (issue) => issue !== 'incomplete_nutrition'
  );
  const blocked =
    disabled ||
    busy ||
    isActingOnBehalf ||
    ingredient.issues.includes('linked_recipe');
  async function forgetSavedChoice() {
    if (!ingredient.savedMappingId || !onForgetSavedMapping || blocked) return;
    const request = ++generation.current;
    setBusy(true);
    setFailure(null);
    try {
      const removed = await onForgetSavedMapping(ingredient.savedMappingId);
      if (removed && generation.current === request) setForgotten(true);
    } catch (error) {
      if (generation.current === request)
        setFailure(
          error instanceof Error
            ? error
            : new Error(
                t(
                  'recipeImport.forgetFailed',
                  'The saved choice could not be forgotten. Try again.'
                )
              )
        );
    } finally {
      if (generation.current === request) setBusy(false);
    }
  }

  async function selectLocalFood(foodId: string, variantId?: string) {
    const request = ++generation.current;
    setBusy(true);
    setFailure(null);
    try {
      const food = await loadFood(foodId);
      if (generation.current !== request) return;
      setSelected({ food, variantId });
    } catch (error) {
      if (generation.current === request)
        setFailure(
          error instanceof Error
            ? error
            : new Error(
                t(
                  'recipeImport.foodUnavailable',
                  'Food details could not be loaded. Choose the food again.'
                )
              )
        );
    } finally {
      if (generation.current === request) setBusy(false);
    }
  }

  async function chooseCandidate(candidate: RecipeImportCandidate) {
    if (blocked) return;
    if (candidate.source === 'local' && candidate.foodId) {
      await selectLocalFood(candidate.foodId, candidate.variantId);
      return;
    }
    if (!candidate.providerType || !candidate.providerExternalId) return;
    const request = ++generation.current;
    setBusy(true);
    setFailure(null);
    try {
      // Fetch the exact chosen provider identity; the existing form persists it before unit selection.
      const food = await loadExternalFood(
        candidate.providerType,
        candidate.providerExternalId,
        candidate.providerId
      );
      if (generation.current === request) setExternal(food);
    } catch (error) {
      if (generation.current === request)
        setFailure(
          error instanceof Error
            ? error
            : new Error(
                t(
                  'recipeImport.foodUnavailable',
                  'Food details could not be loaded. Choose the food again.'
                )
              )
        );
    } finally {
      if (generation.current === request) setBusy(false);
    }
  }

  function confirm(
    food: Food,
    quantity: number,
    unit: string,
    chosenVariant: FoodVariant
  ) {
    if (
      !chosenVariant.id ||
      !(quantity > 0) ||
      !Number.isFinite(quantity) ||
      quantity > 1e9 ||
      isActingOnBehalf ||
      disabled
    )
      return;
    onConfirm({
      ingredientId: ingredient.ingredientId,
      foodId: food.id,
      variantId: chosenVariant.id,
      quantity,
      unit,
      confirmed: true,
    });
    cacheFood(food, chosenVariant);
    setSelected(null);
  }

  const topCandidate =
    suggestion && suggestion.candidates.length > 0
      ? (suggestion.candidates.find(
          (c) => c.candidateId === suggestion.suggestedCandidateId
        ) ?? suggestion.candidates[0])
      : undefined;
  const otherCandidates =
    suggestion && topCandidate
      ? suggestion.candidates.filter(
          (c) => c.candidateId !== topCandidate.candidateId
        )
      : [];
  const borderAccent = mapping
    ? 'border-l-emerald-500'
    : savedChoice || topCandidate
      ? 'border-l-amber-500'
      : 'border-l-destructive/60';

  return (
    <article
      className={`rounded-lg border border-l-4 ${borderAccent} bg-card p-3.5 space-y-2.5`}
      aria-label={ingredient.name}
    >
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] items-start">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2">
            {position !== undefined && (
              <span
                className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-medium ${
                  mapping
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-muted text-muted-foreground'
                }`}
                aria-hidden
              >
                {mapping ? <Check className="h-3 w-3" /> : `${position}.`}
              </span>
            )}
            <h3 className="font-semibold text-sm truncate">
              {ingredient.name}
            </h3>
            <span className="sr-only">
              {t('recipeImport.sourceIngredient', 'Source ingredient')}
            </span>
          </div>
          <p className="text-xs text-muted-foreground pl-7">
            {ingredient.originalText}
          </p>
          <p className="text-xs text-muted-foreground pl-7">
            {t(
              'recipeImport.sourceAmount',
              'Original whole-recipe amount: {{quantity}} {{unit}}',
              {
                quantity:
                  originalQuantity === null
                    ? t('recipeImport.notProvided', 'not provided')
                    : number(originalQuantity),
                unit:
                  ingredient.originalUnit ||
                  ingredient.unit ||
                  t('recipeImport.notProvided', 'not provided'),
              }
            )}
          </p>
          {ingredient.note && (
            <p className="text-xs text-muted-foreground pl-7">
              {ingredient.note}
            </p>
          )}
          <div className="flex flex-wrap gap-1 pl-7">
            {noteNeedsReview && (
              <p
                role="alert"
                className="text-xs font-medium text-amber-700 dark:text-amber-300"
              >
                {t(
                  'recipeImport.noteNeedsReview',
                  'This note starts with an amount and may describe another ingredient. Review it separately before saving.'
                )}
              </p>
            )}
            {issues.map((issue) => (
              <Badge
                key={issue}
                variant="outline"
                className="text-[11px] border-amber-500/40 text-amber-700 dark:text-amber-300"
              >
                {t(`recipeImport.issues.${issue}`, issueCopy[issue])}
              </Badge>
            ))}
            {missingCore && (
              <p
                role="alert"
                className="text-xs text-amber-700 dark:text-amber-300"
              >
                {t(
                  'recipeImport.incompleteCoreNutrition',
                  'Core nutrition is incomplete. Choose a complete food variant.'
                )}
              </p>
            )}
            {!missingCore &&
              (missingNutrients.length > 0 ||
                (!variant &&
                  ingredient.issues.includes('incomplete_nutrition'))) && (
                <Badge
                  variant="outline"
                  className="text-[11px] border-amber-500/40 text-amber-700 dark:text-amber-300"
                >
                  {t(
                    'recipeImport.issues.incomplete_nutrition',
                    issueCopy.incomplete_nutrition
                  )}
                </Badge>
              )}
            {missingNutrients.length > 0 && (
              <p className="text-xs text-muted-foreground">
                {t(
                  'recipeImport.missingNutrients',
                  'Missing nutrients: {{nutrients}}',
                  { nutrients: missingNutrients.join(', ') }
                )}
              </p>
            )}
          </div>
        </div>

        <div className="min-w-0 space-y-2">
          <h4 className="sr-only">
            {t('recipeImport.selectedFoodAmount', 'Selected food and amount')}
          </h4>
          {choice ? (
            <div className="space-y-1 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">
                  {details.data
                    ? `${details.data.name}${details.data.brand ? ` · ${details.data.brand}` : ''}`
                    : t('recipeImport.loadingFood', 'Loading selected food…')}
                </span>
                <Badge variant={mapping ? 'secondary' : 'outline'}>
                  {mapping
                    ? t('recipeImport.confirmed', 'Confirmed')
                    : t(
                        'recipeImport.savedSuggestion',
                        'Suggested from a previous import'
                      )}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                {number(choice.quantity)} {choice.unit}
                {variant?.serving_description
                  ? ` · ${variant.serving_description}`
                  : ''}
              </p>
              {variant && (
                <p className="text-xs text-muted-foreground">
                  <RecipeImportMacroLine
                    prefix={`${number(variant.serving_size)} ${variant.serving_unit}: `}
                    calories={formatMacro('calories', variant.calories)}
                    energyUnitLabel={getEnergyUnitString(energyUnit)}
                    protein={formatMacro('protein', variant.protein)}
                    carbs={formatMacro('carbs', variant.carbs)}
                    fat={formatMacro('fat', variant.fat)}
                  />
                </p>
              )}
              {!mapping && savedChoice && (
                <p className="text-xs text-muted-foreground">
                  {t(
                    'recipeImport.savedChoiceHelp',
                    'Check this saved choice and its whole-recipe amount before saving.'
                  )}
                </p>
              )}
              {details.error && (
                <p role="alert" className="text-xs text-destructive">
                  {t(
                    'recipeImport.foodUnavailable',
                    'Food details could not be loaded. Choose the food again.'
                  )}
                </p>
              )}
            </div>
          ) : !mapping && suggestion ? (
            <div className="space-y-1.5">
              <p className="sr-only">
                {t(
                  'recipeImport.matchesFor',
                  'Matches for {{name}} — choose one and review its amount.',
                  { name: ingredient.name }
                )}
              </p>
              {suggestion.candidates.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  {t(
                    'recipeImport.noCandidates',
                    'No candidates found. Choose a food manually.'
                  )}
                </p>
              ) : (
                <>
                  {topCandidate && (
                    <CandidateCard
                      candidate={topCandidate}
                      isSuggested={
                        topCandidate.candidateId ===
                        suggestion?.suggestedCandidateId
                      }
                      blocked={blocked}
                      energyUnit={energyUnit}
                      convertEnergy={convertEnergy}
                      getEnergyUnitString={getEnergyUnitString}
                      number={number}
                      onChoose={chooseCandidate}
                    />
                  )}
                  {otherCandidates.length > 0 && (
                    <div>
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                        onClick={() => setShowAlternatives((prev) => !prev)}
                      >
                        {showAlternatives ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                        {showAlternatives
                          ? t(
                              'recipeImport.hideAlternatives',
                              'Hide other matches'
                            )
                          : t(
                              'recipeImport.otherMatches',
                              '{{count}} other match',
                              { count: otherCandidates.length }
                            )}
                      </button>
                      {showAlternatives && (
                        <div className="mt-1.5 space-y-1.5">
                          {otherCandidates.map((candidate) => (
                            <CandidateCard
                              key={candidate.candidateId}
                              candidate={candidate}
                              isSuggested={
                                candidate.candidateId ===
                                suggestion?.suggestedCandidateId
                              }
                              blocked={blocked}
                              energyUnit={energyUnit}
                              convertEnergy={convertEnergy}
                              getEnergyUnitString={getEnergyUnitString}
                              number={number}
                              onChoose={chooseCandidate}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            <div className="space-y-1 text-xs">
              <p className="text-muted-foreground">
                {t(
                  'recipeImport.noFoodMatchedYet',
                  'No food matched yet — search or run suggestions.'
                )}
              </p>
              <Badge variant="outline" className="whitespace-nowrap">
                {t('recipeImport.unresolved', 'Needs confirmation')}
              </Badge>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 md:justify-end">
          {!mapping && savedChoice && (
            <Button
              size="sm"
              variant="outline"
              disabled={
                blocked ||
                !variant ||
                missingCore ||
                getConversionFactor(variant.serving_unit, savedChoice.unit) ===
                  null
              }
              aria-label={t(
                'recipeImport.confirmSavedChoiceFor',
                'Confirm saved choice for {{name}}',
                { name: ingredient.name }
              )}
              onClick={() => onConfirm({ ...savedChoice, confirmed: true })}
            >
              <Check className="h-3.5 w-3.5 mr-1" />
              {t('recipeImport.confirmSavedChoice', 'Confirm saved choice')}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={blocked}
            aria-label={t(
              'recipeImport.chooseFoodFor',
              'Choose food for {{name}}',
              { name: ingredient.name }
            )}
            onClick={() => {
              setFailure(null);
              setSearchOpen(true);
            }}
          >
            <Search className="h-3.5 w-3.5 mr-1" />
            {busy
              ? t('recipeImport.loadingFood', 'Loading selected food…')
              : mapping
                ? t('recipeImport.changeFood', 'Change food or amount')
                : t('recipeImport.chooseFood', 'Choose food')}
          </Button>
          {savedChoice && ingredient.savedMappingId && onForgetSavedMapping && (
            <Button
              size="sm"
              variant="ghost"
              disabled={blocked}
              onClick={() => void forgetSavedChoice()}
            >
              <Trash2 className="h-3.5 w-3.5 mr-1" />
              {t('recipeImport.forgetSavedChoice', 'Forget saved choice')}
            </Button>
          )}
          {onRemove && (
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8 text-muted-foreground hover:text-destructive"
              disabled={disabled || busy || isActingOnBehalf}
              aria-label={t(
                'recipeImport.removeIngredient',
                'Remove {{name}}',
                {
                  name: ingredient.name,
                }
              )}
              title={t('recipeImport.removeIngredient', 'Remove {{name}}', {
                name: ingredient.name,
              })}
              onClick={onRemove}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>
      {failure && (
        <p role="alert" className="text-destructive">
          {failure.message}
        </p>
      )}
      {searchOpen && (
        <FoodSearchDialog
          open
          onOpenChange={setSearchOpen}
          hideMealTab
          onFoodSelect={(item, type) => {
            if (type !== 'food' || !item.id) return;
            setSearchOpen(false);
            void selectLocalFood(item.id);
          }}
        />
      )}
      {selected && (
        <FoodUnitSelector
          food={selected.food}
          open
          onOpenChange={(open) => {
            if (!open) setSelected(null);
          }}
          onSelect={confirm}
          initialQuantity={
            mapping?.quantity ?? ingredient.quantity ?? undefined
          }
          initialUnit={mapping?.unit ?? ingredient.unit ?? undefined}
          initialVariantId={selected.variantId ?? mapping?.variantId}
          preserveInitialAmountUnit
          showTimeInput={false}
          showMealTypeSelect={false}
        />
      )}
      {external && (
        <FoodFormDialog
          isOpen
          mode="edit"
          editingProduct={external}
          onOpenChange={(open) => {
            if (!open) setExternal(null);
          }}
          onSave={(food) => {
            setExternal(null);
            void selectLocalFood(food.id);
          }}
        />
      )}
    </article>
  );
}

function CandidateCard({
  candidate,
  isSuggested,
  blocked,
  energyUnit,
  convertEnergy,
  getEnergyUnitString,
  number,
  onChoose,
}: {
  candidate: RecipeImportCandidate;
  isSuggested: boolean;
  blocked: boolean;
  energyUnit: ReturnType<typeof usePreferences>['energyUnit'];
  convertEnergy: ReturnType<typeof usePreferences>['convertEnergy'];
  getEnergyUnitString: ReturnType<typeof usePreferences>['getEnergyUnitString'];
  number: (value: number | null | undefined) => string;
  onChoose: (candidate: RecipeImportCandidate) => Promise<void>;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/25 px-3 py-2 text-sm">
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium">{candidate.name}</span>
          {candidate.brand && (
            <span className="text-xs text-muted-foreground">
              · {candidate.brand}
            </span>
          )}
          <span className="text-xs text-muted-foreground">
            · {number(candidate.servingSize)} {candidate.servingUnit}
          </span>
          {isSuggested && (
            <Badge variant="outline" className="text-[11px]">
              {t('recipeImport.suggested', 'Suggested — review required')}
            </Badge>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          <RecipeImportMacroLine
            calories={
              typeof candidate.nutrition['calories'] === 'number' &&
              Number.isFinite(candidate.nutrition['calories']) &&
              candidate.nutrition['calories'] >= 0
                ? formatNutrientValue(
                    'calories',
                    convertEnergy(
                      candidate.nutrition['calories'],
                      'kcal',
                      energyUnit
                    )
                  )
                : '?'
            }
            energyUnitLabel={getEnergyUnitString(energyUnit)}
            protein={
              typeof candidate.nutrition['protein'] === 'number' &&
              Number.isFinite(candidate.nutrition['protein']) &&
              candidate.nutrition['protein'] >= 0
                ? formatNutrientValue('protein', candidate.nutrition['protein'])
                : '?'
            }
            carbs={
              typeof candidate.nutrition['carbs'] === 'number' &&
              Number.isFinite(candidate.nutrition['carbs']) &&
              candidate.nutrition['carbs'] >= 0
                ? formatNutrientValue('carbs', candidate.nutrition['carbs'])
                : '?'
            }
            fat={
              typeof candidate.nutrition['fat'] === 'number' &&
              Number.isFinite(candidate.nutrition['fat']) &&
              candidate.nutrition['fat'] >= 0
                ? formatNutrientValue('fat', candidate.nutrition['fat'])
                : '?'
            }
            suffix={` ${t('recipeImport.perServingSuffix', 'per serving')}`}
          />
        </p>
        {!candidate.unitCompatible && (
          <p className="text-xs text-amber-700 dark:text-amber-300">
            {t(
              'recipeImport.issues.incompatible_unit',
              issueCopy.incompatible_unit
            )}
          </p>
        )}
        {!candidate.nutritionComplete && (
          <p className="text-xs text-amber-700 dark:text-amber-300">
            {t(
              'recipeImport.incompleteCoreNutrition',
              'Core nutrition is incomplete. Choose a complete food variant.'
            )}
          </p>
        )}
      </div>
      <Button
        size="sm"
        variant="outline"
        disabled={blocked || !candidate.nutritionComplete}
        onClick={() => void onChoose(candidate)}
      >
        {t('recipeImport.reviewCandidate', 'Review {{name}}', {
          name: candidate.name,
        })}
      </Button>
    </div>
  );
}
