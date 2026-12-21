import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  recipeImportSavedSuggestion,
  type RecipeImportPreview,
} from '@workspace/shared';
import {
  isUncertainRecipeSave,
  useRecipeImport,
} from '@/hooks/Foods/useRecipeImport';
import { useRecipeImportNutrition } from '@/hooks/Foods/useRecipeImportQueries';
import { usePreferences } from '@/contexts/PreferencesContext';
import { NumericInput } from '@/components/NumericInput';
import { ArrowLeft, HelpCircle, Loader2, Search, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import RecipeImportIngredientRow from './RecipeImportIngredientRow';
import RecipeImportSourcePanel from './RecipeImportSourcePanel';
import RecipeImportNutritionPreview from './RecipeImportNutritionPreview';

export default function RecipeImportReview({
  preview,
  onBack,
  onOpenMeal,
}: {
  preview: RecipeImportPreview;
  onBack: () => void;
  onOpenMeal: (mealId: string) => void;
}) {
  const { t } = useTranslation();
  const flow = useRecipeImport(preview);
  const { energyUnit, convertEnergy, getEnergyUnitString } = usePreferences();
  const [name, setName] = useState(preview.name);
  const [servings, setServings] = useState<number | undefined>(
    preview.recipeServings ?? undefined
  );
  const [finishedWeight, setFinishedWeight] = useState<number | undefined>();
  const [servingsValid, setServingsValid] = useState(true);
  const [weightValid, setWeightValid] = useState(true);
  const [suggestMode, setSuggestMode] = useState<'find' | 'ai' | null>(null);
  const [showWeightHelp, setShowWeightHelp] = useState(false);
  const submitting = useRef(false);
  const [uncertain, setUncertain] = useState(false);
  const removedSet = new Set(flow.removedIds);
  const visibleIngredients = preview.ingredients.filter(
    (row) => !removedSet.has(row.ingredientId)
  );
  const mappings = visibleIngredients.flatMap((row) =>
    flow.mappings[row.ingredientId] ? [flow.mappings[row.ingredientId]!] : []
  );
  const { complete: nutritionComplete } = useRecipeImportNutrition(mappings);
  const ready =
    nutritionComplete &&
    mappings.length === visibleIngredients.length &&
    mappings.length > 0 &&
    !visibleIngredients.some((row) => row.issues.includes('linked_recipe')) &&
    !!servings &&
    servings > 0 &&
    servings <= 1e9 &&
    servingsValid &&
    weightValid &&
    (finishedWeight === undefined ||
      (finishedWeight > 0 && finishedWeight <= 1e9)) &&
    !!name.trim();

  const confirmableSuggestions = visibleIngredients.flatMap((row) => {
    if (
      flow.mappings[row.ingredientId] ||
      flow.forgettingIds.includes(row.ingredientId) ||
      row.issues.includes('linked_recipe')
    )
      return [];
    const saved = flow.forgottenIds.includes(row.ingredientId)
      ? null
      : recipeImportSavedSuggestion(row);
    if (saved) return [{ ...saved, confirmed: true as const }];
    const sug = flow.suggestions.find(
      (s) => s.ingredientId === row.ingredientId
    );
    const cand = sug?.suggestedCandidateId
      ? sug.candidates.find((c) => c.candidateId === sug.suggestedCandidateId)
      : undefined;
    if (
      cand &&
      cand.source === 'local' &&
      cand.foodId &&
      cand.variantId &&
      cand.nutritionComplete &&
      cand.unitCompatible &&
      row.quantity &&
      row.unit
    ) {
      return [
        {
          ingredientId: row.ingredientId,
          foodId: cand.foodId,
          variantId: cand.variantId,
          quantity: row.quantity,
          unit: row.unit,
          confirmed: true as const,
        },
      ];
    }
    return [];
  });

  async function save() {
    if (!ready || submitting.current || flow.save.data || uncertain) return;
    submitting.current = true;
    try {
      await flow.save.mutateAsync({
        providerId: preview.providerId,
        recipeSlug: preview.recipeSlug,
        sourceFingerprint: preview.sourceFingerprint,
        name: name.trim(),
        servings,
        ...(finishedWeight === undefined
          ? {}
          : { finishedWeightGrams: finishedWeight }),
        mappings,
      });
    } catch (error) {
      // Save creates a meal. An interrupted/ambiguous response must not offer a blind duplicate retry.
      if (isUncertainRecipeSave(error)) setUncertain(true);
    } finally {
      submitting.current = false;
    }
  }

  if (flow.save.data) {
    const saved = flow.save.data;
    return (
      <div className="space-y-4">
        <p role="status" className="font-medium">
          {t(
            'recipeImport.saved',
            'Meal saved. You can log portions from your diary.'
          )}
        </p>
        <p>
          {t(
            'recipeImport.savedEnergyNutrition',
            'Whole recipe: {{calories}} {{energyUnit}}. {{servings}} servings of {{size}} {{unit}}.',
            {
              calories:
                saved.nutrition['calories'] == null
                  ? '?'
                  : convertEnergy(
                      saved.nutrition['calories'],
                      'kcal',
                      energyUnit
                    ).toLocaleString(undefined, { maximumFractionDigits: 2 }),
              energyUnit: getEnergyUnitString(energyUnit),
              servings: saved.totalServings.toLocaleString(),
              size: saved.servingSize.toLocaleString(undefined, {
                maximumFractionDigits: 2,
              }),
              unit: saved.servingUnit,
            }
          )}
        </p>
        <Button onClick={() => onOpenMeal(saved.mealId)}>
          {t('recipeImport.openSaved', 'Open saved meal')}
        </Button>
        <RecipeImportSourcePanel
          mealId={saved.mealId}
          initialSource={saved.source}
        />
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={onBack}
          disabled={flow.save.isPending || uncertain}
        >
          <ArrowLeft className="h-4 w-4 mr-1" />
          {t('recipeImport.back', 'Choose another recipe')}
        </Button>
        <span className="text-xs text-muted-foreground">
          {t('recipeImport.ingredientCount', '{{count}} ingredients', {
            count: visibleIngredients.length,
          })}
        </span>
      </div>
      {preview.syncWarnings.some((warning) =>
        [
          'missing_quantity',
          'missing_unit',
          'incompatible_unit',
          'missing_servings',
        ].includes(warning)
      ) && (
        <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
          {t(
            'recipeImport.sourceReviewWarnings',
            'Review missing source amounts, units and servings below. Enter the whole-recipe amounts you will use for nutrition calculations.'
          )}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.4fr)] items-end">
        <div>
          <Label htmlFor="recipe-import-name" className="text-xs font-medium">
            {t('recipeImport.mealName', 'Meal name')}
          </Label>
          <Input
            id="recipe-import-name"
            value={name}
            maxLength={255}
            disabled={flow.save.isPending || uncertain}
            onChange={(event) => setName(event.target.value)}
            className="mt-1"
          />
        </div>
        <div>
          <Label
            htmlFor="recipe-import-servings"
            className="text-xs font-medium"
          >
            {t('recipeImport.servings', 'Recipe servings')}
          </Label>
          <NumericInput
            id="recipe-import-servings"
            value={servings}
            decimals={2}
            min={0.01}
            max={1e9}
            allowExpressions
            onValidityChange={setServingsValid}
            onValueChange={setServings}
            disabled={flow.save.isPending || uncertain}
            className="mt-1"
          />
        </div>
        <div>
          <div className="flex items-center gap-1">
            <Label
              htmlFor="recipe-import-weight"
              className="text-xs font-medium whitespace-nowrap"
            >
              {t(
                'recipeImport.finishedWeight',
                'Finished cooked weight (g, optional)'
              )}
            </Label>
            <button
              type="button"
              aria-label={t(
                'recipeImport.weightHelpLabel',
                'About finished cooked weight'
              )}
              aria-expanded={showWeightHelp}
              aria-controls="recipe-import-weight-help"
              title={t(
                'recipeImport.weightHelp',
                'Weigh the entire cooked dish without the pot. This only sets portion size; enter the grams you actually eat later in your diary.'
              )}
              onClick={() => setShowWeightHelp((prev) => !prev)}
              className="inline-flex rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
          <NumericInput
            id="recipe-import-weight"
            value={finishedWeight}
            decimals={2}
            min={0.01}
            max={1e9}
            allowExpressions
            aria-describedby={
              showWeightHelp ? 'recipe-import-weight-help' : undefined
            }
            onValidityChange={setWeightValid}
            onValueChange={setFinishedWeight}
            disabled={flow.save.isPending || uncertain}
            className="mt-1"
          />
          {showWeightHelp && (
            <p
              id="recipe-import-weight-help"
              className="mt-1 text-xs text-muted-foreground"
            >
              {t(
                'recipeImport.weightHelp',
                'Weigh the entire cooked dish without the pot. This only sets portion size; enter the grams you actually eat later in your diary.'
              )}
            </p>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {t(
            'recipeImport.batchAmounts',
            'All ingredient quantities are for the whole recipe. Confirm every food, variant, quantity and unit before saving.'
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={flow.suggesting || flow.save.isPending || uncertain}
            onClick={() => {
              setSuggestMode('find');
              void flow.suggest(false);
            }}
          >
            {flow.suggesting && suggestMode === 'find' ? (
              <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
            ) : (
              <Search className="h-3.5 w-3.5 mr-1.5" />
            )}
            {flow.suggesting && suggestMode === 'find' && flow.progress
              ? t(
                  'recipeImport.matchingProgress',
                  'Matching {{done}}/{{total}}…',
                  flow.progress
                )
              : t('recipeImport.findCandidates', 'Find food candidates')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={flow.suggesting || flow.save.isPending || uncertain}
            onClick={() => {
              setSuggestMode('ai');
              void flow.suggest(true);
            }}
          >
            {flow.suggesting && suggestMode === 'ai' ? (
              <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5 mr-1.5" />
            )}
            {flow.suggesting && suggestMode === 'ai' && flow.progress
              ? t(
                  'recipeImport.suggestingProgress',
                  'Suggesting {{done}}/{{total}}…',
                  flow.progress
                )
              : t('recipeImport.suggestAi', 'Suggest with AI')}
          </Button>
        </div>
      </div>
      {!preview.recipeServings && (
        <p role="status" className="text-xs text-amber-700 dark:text-amber-300">
          {t(
            'recipeImport.missingSourceServingsReview',
            'Enter servings for the saved meal. To sync nutrition later, set a positive serving count in Mealie and refresh the nutrition preview.'
          )}
        </p>
      )}
      {flow.progress && (
        <p role="status" className="text-xs text-muted-foreground">
          {t(
            'recipeImport.progress',
            'Suggestions reviewed: {{done}} / {{total}}',
            flow.progress
          )}
        </p>
      )}
      {flow.suggestionError && (
        <p role="alert" className="text-sm text-destructive">
          {flow.suggestionError.message}
        </p>
      )}
      {flow.warnings.map((warning) => (
        <p key={warning} className="text-xs text-amber-700 dark:text-amber-300">
          {warning}
        </p>
      ))}
      <div className="space-y-2">
        <div className="hidden md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] gap-3 px-3.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          <span>{t('recipeImport.columnIngredient', 'Recipe ingredient')}</span>
          <span>
            {t('recipeImport.columnMatched', 'Matched food & amount')}
          </span>
          <span className="sr-only">
            {t('recipeImport.columnActions', 'Actions')}
          </span>
        </div>
        {visibleIngredients.map((ingredient, index) => (
          <RecipeImportIngredientRow
            key={ingredient.ingredientId}
            ingredient={ingredient}
            position={index + 1}
            mapping={flow.mappings[ingredient.ingredientId]}
            suggestion={flow.suggestions.find(
              (row) => row.ingredientId === ingredient.ingredientId
            )}
            onConfirm={flow.confirm}
            onRemove={
              visibleIngredients.length > 1
                ? () => flow.removeIngredient(ingredient.ingredientId)
                : undefined
            }
            onForgetSavedMapping={(mappingId) =>
              flow.forgetSavedMapping(ingredient.ingredientId, mappingId)
            }
            disabled={flow.save.isPending || uncertain}
          />
        ))}
      </div>
      <div className="sticky bottom-0 z-10 rounded-lg border bg-background/95 p-3 backdrop-blur space-y-2">
        <RecipeImportNutritionPreview
          mappings={mappings}
          ingredientCount={visibleIngredients.length}
          servings={servings}
        />
        {flow.save.error && (
          <p role="alert" className="text-sm text-destructive">
            {flow.save.error.message}
          </p>
        )}
        {uncertain && (
          <p role="alert" className="text-sm">
            {t(
              'recipeImport.uncertainSave',
              'The save result could not be confirmed. Check your meals library before starting another import; the meal may already exist.'
            )}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="space-y-1">
            <p
              role="status"
              className="text-xs font-medium text-muted-foreground"
            >
              {t(
                'recipeImport.confirmedCount',
                '{{count}} / {{total}} ingredients confirmed',
                { count: mappings.length, total: visibleIngredients.length }
              )}
            </p>
            <div className="h-1.5 w-36 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-emerald-500 transition-all"
                style={{
                  width: `${
                    visibleIngredients.length
                      ? Math.round(
                          (mappings.length / visibleIngredients.length) * 100
                        )
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {confirmableSuggestions.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                disabled={flow.save.isPending || uncertain}
                onClick={() => {
                  for (const item of confirmableSuggestions) {
                    flow.confirm(item);
                  }
                }}
              >
                {t('recipeImport.confirmAllSuggested', 'Confirm all suggested')}
              </Button>
            )}
            <Button
              disabled={!ready || flow.save.isPending || uncertain}
              onClick={() => void save()}
            >
              {flow.save.isPending
                ? t('recipeImport.saving', 'Saving meal…')
                : t('recipeImport.save', 'Save meal')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
