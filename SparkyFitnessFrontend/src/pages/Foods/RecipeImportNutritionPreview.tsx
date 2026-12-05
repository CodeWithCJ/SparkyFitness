import { useTranslation } from 'react-i18next';
import type { RecipeImportMapping } from '@workspace/shared';
import { useRecipeImportNutrition } from '@/hooks/Foods/useRecipeImportQueries';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import {
  formatNutrientValue,
  getNutrientMetadata,
} from '@/utils/nutrientUtils';

export function RecipeImportMacroLine({
  prefix,
  suffix,
  calories,
  energyUnitLabel,
  protein,
  carbs,
  fat,
  verbose = false,
}: {
  prefix?: string;
  suffix?: string;
  calories: string;
  energyUnitLabel: string;
  protein: string;
  carbs: string;
  fat: string;
  verbose?: boolean;
}) {
  const { t } = useTranslation();
  const caloriesColor = getNutrientMetadata('calories').color;
  const proteinColor = getNutrientMetadata('protein').color;
  const carbsColor = getNutrientMetadata('carbs').color;
  const fatColor = getNutrientMetadata('fat').color;

  return (
    <>
      {prefix}
      <span className={caloriesColor}>
        {calories} {energyUnitLabel}
      </span>
      {' · '}
      <span className={proteinColor}>
        {verbose
          ? t('recipeImport.macroProteinVerbose', '{{value}} g protein', {
              value: protein,
            })
          : t('recipeImport.macroProteinShort', 'P {{value}} g', {
              value: protein,
            })}
      </span>
      {' · '}
      <span className={carbsColor}>
        {verbose
          ? t('recipeImport.macroCarbsVerbose', '{{value}} g carbs', {
              value: carbs,
            })
          : t('recipeImport.macroCarbsShort', 'C {{value}} g', {
              value: carbs,
            })}
      </span>
      {' · '}
      <span className={fatColor}>
        {verbose
          ? t('recipeImport.macroFatVerbose', '{{value}} g fat', {
              value: fat,
            })
          : t('recipeImport.macroFatShort', 'F {{value}} g', {
              value: fat,
            })}
      </span>
      {suffix}
    </>
  );
}

export default function RecipeImportNutritionPreview({
  mappings,
  ingredientCount,
  servings,
}: {
  mappings: RecipeImportMapping[];
  ingredientCount: number;
  servings?: number;
}) {
  const { t } = useTranslation();
  const { isActingOnBehalf } = useActiveUser();
  const { totals, resolved, complete } = useRecipeImportNutrition(mappings);
  const { energyUnit, convertEnergy, getEnergyUnitString } = usePreferences();
  if (isActingOnBehalf || mappings.length === 0) return null;
  const energyUnitLabel = getEnergyUnitString(energyUnit);
  const formatValues = (divisor: number) => ({
    calories: formatNutrientValue(
      'calories',
      convertEnergy(totals.calories, 'kcal', energyUnit) / divisor
    ),
    protein: formatNutrientValue('protein', totals.protein / divisor),
    carbs: formatNutrientValue('carbs', totals.carbs / divisor),
    fat: formatNutrientValue('fat', totals.fat / divisor),
  });
  const hasServings = typeof servings === 'number' && servings > 0;
  return (
    <section
      className="rounded-md border bg-muted/40 p-3 space-y-1.5"
      aria-label={t(
        'recipeImport.nutritionSummary',
        'Whole-recipe nutrition preview'
      )}
    >
      {complete && resolved === ingredientCount ? (
        <div
          className={hasServings ? 'grid gap-2 sm:grid-cols-2' : 'space-y-1'}
        >
          <div>
            <p className="text-xs font-medium text-muted-foreground">
              {t(
                'recipeImport.nutritionSummary',
                'Whole-recipe nutrition preview'
              )}
            </p>
            <p className="text-sm font-semibold">
              <RecipeImportMacroLine
                {...formatValues(1)}
                energyUnitLabel={energyUnitLabel}
              />
            </p>
          </div>
          {hasServings && (
            <div>
              <p className="text-xs font-medium text-muted-foreground">
                {t('recipeImport.perServingPreview', 'Per serving')}
              </p>
              <p className="text-sm font-semibold">
                <RecipeImportMacroLine
                  {...formatValues(servings)}
                  energyUnitLabel={energyUnitLabel}
                  verbose
                />
              </p>
            </div>
          )}
        </div>
      ) : (
        <>
          <p className="text-xs font-medium text-muted-foreground">
            {t(
              'recipeImport.nutritionSummary',
              'Whole-recipe nutrition preview'
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            {t(
              'recipeImport.nutritionPending',
              'Confirm all ingredients with complete nutrition and compatible units to preview recipe totals. Unknown values are not counted as zero.'
            )}
          </p>
        </>
      )}
    </section>
  );
}
