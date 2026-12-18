import { useState } from 'react';
import { X } from 'lucide-react';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { CENTRAL_NUTRIENT_CONFIG } from '@/constants/nutrients';
import { UserCustomNutrient } from '@/types/customNutrient';
import type { GlycemicIndex, NumericFoodVariantKeys } from '@/types/food';
import type { FormFoodVariant } from '@/utils/foodForm';
import {
  caloriesFromMacros,
  macroCalorieMismatch,
  saltGramsToSodiumMg,
  sodiumMgToSaltGrams,
  toStoredTotalCarbs,
} from '@workspace/shared';
import { useFoodLoggingPreferences } from '@/hooks/Settings/useFoodLoggingPreferences';
import { Button } from '@/components/ui/button';
import { useTranslation } from 'react-i18next';
import { NumericInput } from '../NumericInput';

import i18n from 'i18next';

/** How the sodium field is typed: as the stored sodium (mg) or as the salt (g) printed on a label. */
type SodiumEntryUnit = 'sodium_mg' | 'salt_g';
const GLYCEMIC_INDEX_OPTIONS: { value: GlycemicIndex; label: string }[] = [
  {
    value: 'None',
    get label() {
      return i18n.t('foodSearch.nutrientFormGrid.none', 'None');
    },
  },
  {
    value: 'Very Low',
    get label() {
      return i18n.t('foodSearch.nutrientFormGrid.veryLow', 'Very Low');
    },
  },
  {
    value: 'Low',
    get label() {
      return i18n.t('foodSearch.nutrientFormGrid.low', 'Low');
    },
  },
  {
    value: 'Medium',
    get label() {
      return i18n.t('foodSearch.nutrientFormGrid.medium', 'Medium');
    },
  },
  {
    value: 'High',
    get label() {
      return i18n.t('foodSearch.nutrientFormGrid.high', 'High');
    },
  },
  {
    value: 'Very High',
    get label() {
      return i18n.t('foodSearch.nutrientFormGrid.veryHigh', 'Very High');
    },
  },
];

interface NutrientGridProps {
  variantIndex: number;
  variant: FormFoodVariant;
  visibleNutrients: string[];
  energyUnit: 'kcal' | 'kJ';
  convertEnergy: (
    value: number,
    from: 'kcal' | 'kJ',
    to: 'kcal' | 'kJ'
  ) => number;
  customNutrients?: UserCustomNutrient[];
  onUpdate: (
    index: number,
    field: string,
    value: undefined | number | boolean | GlycemicIndex
  ) => void;
  /**
   * When supplied, each field gets a remove control. Used where the visible fields are
   * chosen by the user (the supplement nutrient picker) rather than fixed by the form.
   */
  onRemove?: (field: string) => void;
}

function gridId(variantIndex: number, key: string) {
  return `nutrient-${variantIndex}-${key}`;
}

function NutrientInput({
  id,
  label,
  value,
  step = '0.1',
  decimals,
  onChange,
}: {
  id: string;
  label: string;
  value: number | undefined;
  step?: string;
  decimals?: number;
  onChange: (val: number | undefined) => void;
}) {
  return (
    // Column with a growing label so the inputs of a row stay aligned even when a
    // long nutrient name ("Pantothenic Acid (B5)") wraps onto a second line.
    <div className="flex h-full flex-col gap-1">
      <Label htmlFor={id} className="flex-1">
        {label}
      </Label>
      <NumericInput
        id={id}
        step={step}
        // A nutrient amount is never negative, and both the food-variant and the
        // supplement payload schemas reject one. NumericInput only clamps when it
        // is given a min, so without this a typed "-5" reaches the API and 400s
        // the whole save.
        min="0"
        value={value}
        decimals={decimals}
        onValueChange={(value) => onChange(value)}
        placeholder="0"
      />
    </div>
  );
}

export function NutrientGrid({
  variantIndex,
  variant,
  visibleNutrients,
  energyUnit,
  convertEnergy,
  customNutrients,
  onUpdate,
  onRemove,
}: NutrientGridProps) {
  const { t } = useTranslation();
  // European labels print salt in grams where the record stores sodium in mg.
  // The toggle only changes how the sodium field is typed; the value handed to
  // onUpdate is always sodium (mg), so saving and every consumer are unchanged.
  const [sodiumEntryUnit, setSodiumEntryUnit] =
    useState<SodiumEntryUnit>('sodium_mg');
  // Auto-Scale (is_locked) controls whether changing the serving size rescales
  // the nutrition values; it no longer disables the inputs, so the user can
  // auto-scale and still edit any value directly. A manual edit re-captures the
  // scaling base in useFoodForm, so a later serving-size change scales from it.
  const update = (field: string) => (val: number | undefined) =>
    onUpdate(variantIndex, field, val);

  const { carbDisplayBasis } = useFoodLoggingPreferences();

  const renderField = (key: string) => {
    // --- Glycemic Index ---
    if (key === 'glycemic_index') {
      return (
        <div className="flex h-full flex-col gap-1">
          <Label
            htmlFor={gridId(variantIndex, 'glycemic_index')}
            className="flex-1"
          >
            {t(
              'foodSearch.nutrientFormGrid.glycemicIndexGI',
              'Glycemic Index (GI)'
            )}
          </Label>
          <Select
            value={variant.glycemic_index ?? 'None'}
            onValueChange={(val: GlycemicIndex) =>
              onUpdate(variantIndex, 'glycemic_index', val)
            }
          >
            <SelectTrigger id={gridId(variantIndex, 'glycemic_index')}>
              <SelectValue
                placeholder={t(
                  'foodSearch.nutrientFormGrid.selectGI',
                  'Select GI'
                )}
              />
            </SelectTrigger>
            <SelectContent>
              {GLYCEMIC_INDEX_OPTIONS.map(({ value, label }) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      );
    }

    // --- Calories ---
    if (key === 'calories') {
      // 4 kcal per gram of protein and carbs, 9 per gram of fat (#2365). Only
      // offered once a macro has a value, and never changes anything unasked.
      const storedTotalCarbs =
        variant.carbs !== undefined
          ? toStoredTotalCarbs(
              variant.carbs,
              variant.dietary_fiber,
              carbDisplayBasis
            )
          : undefined;
      const macroKcal = caloriesFromMacros({
        protein: variant.protein,
        carbs: storedTotalCarbs,
        fat: variant.fat,
        alcohol: variant.alcohol_g,
      });
      const mismatch = macroCalorieMismatch({
        calories: variant.calories,
        protein: variant.protein,
        carbs: storedTotalCarbs,
        fat: variant.fat,
        alcohol: variant.alcohol_g,
      });
      return (
        <div className="flex flex-col">
          <NutrientInput
            id={gridId(variantIndex, 'calories')}
            label={t(
              'foodSearch.nutrientFormGrid.calories',
              'Calories ({{energyUnit}})',
              { energyUnit }
            )}
            value={
              variant.calories !== undefined
                ? Math.round(
                    convertEnergy(variant.calories || 0, 'kcal', energyUnit)
                  )
                : undefined
            }
            step="1"
            decimals={0}
            onChange={update('calories')}
          />
          {macroKcal !== null && (
            <Button
              type="button"
              variant="link"
              size="sm"
              className="h-auto justify-start p-0 pt-1 text-xs"
              onClick={() =>
                onUpdate(
                  variantIndex,
                  'calories',
                  Math.round(convertEnergy(macroKcal, 'kcal', energyUnit))
                )
              }
            >
              {t(
                'foodSearch.nutrientFormGrid.calculateFromMacros',
                'Calculate from macros'
              )}
            </Button>
          )}
          {mismatch && (
            <p
              role="status"
              className="mt-1 text-xs text-amber-600 dark:text-amber-400"
            >
              {t(
                'foodSearch.nutrientFormGrid.macroCalorieMismatch',
                'Entered energy does not match macros (~{{expected}} {{energyUnit}}).',
                {
                  expected: Math.round(
                    convertEnergy(mismatch.expectedKcal, 'kcal', energyUnit)
                  ),
                  energyUnit,
                }
              )}
            </p>
          )}
        </div>
      );
    }

    // --- Sodium, typed either as sodium (mg) or as label salt (g) ---
    if (key === 'sodium') {
      const sodiumCfg = CENTRAL_NUTRIENT_CONFIG['sodium'];
      const sodiumLabel = sodiumCfg
        ? `${t(sodiumCfg.label, { defaultValue: sodiumCfg.defaultLabel })} (${sodiumCfg.unit})`
        : t('nutrition.sodium', 'Sodium') + ' (mg)';
      const sodiumDecimals = sodiumCfg?.decimals ?? 1;
      const asSalt = sodiumEntryUnit === 'salt_g';
      const inputId = gridId(variantIndex, 'sodium');
      return (
        <div className="flex h-full flex-col gap-1">
          <Label htmlFor={inputId} className="flex-1">
            {asSalt
              ? t('foodSearch.nutrientFormGrid.saltG', 'Salt (g)')
              : sodiumLabel}
          </Label>
          <div className="flex gap-1">
            <NumericInput
              id={inputId}
              className="min-w-0 flex-1"
              step={asSalt ? '0.01' : '0.1'}
              min="0"
              value={
                asSalt ? sodiumMgToSaltGrams(variant.sodium) : variant.sodium
              }
              decimals={asSalt ? 2 : sodiumDecimals}
              onValueChange={(val) =>
                update('sodium')(asSalt ? saltGramsToSodiumMg(val) : val)
              }
              placeholder="0"
            />
            <Select
              value={sodiumEntryUnit}
              onValueChange={(val: SodiumEntryUnit) => setSodiumEntryUnit(val)}
            >
              <SelectTrigger
                id={gridId(variantIndex, 'sodium-entry-unit')}
                className="w-24 shrink-0"
                aria-label={t(
                  'foodSearch.nutrientFormGrid.sodiumEntryUnit',
                  'Enter sodium as'
                )}
              >
                {/* Short word in the trigger; the field label above carries the unit. */}
                <SelectValue>
                  {asSalt
                    ? t('foodSearch.nutrientFormGrid.saltShort', 'salt')
                    : t('foodSearch.nutrientFormGrid.sodiumShort', 'sodium')}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="sodium_mg">
                  {t('foodSearch.nutrientFormGrid.sodiumOption', 'Sodium (mg)')}
                </SelectItem>
                <SelectItem value="salt_g">
                  {t('foodSearch.nutrientFormGrid.saltOption', 'Salt (g)')}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      );
    }

    // --- Standard Nutrients ---
    const cfg = CENTRAL_NUTRIENT_CONFIG[key];
    if (cfg) {
      return (
        <NutrientInput
          id={gridId(variantIndex, key)}
          label={`${t(cfg.label, { defaultValue: cfg.defaultLabel })} (${cfg.unit})`}
          value={variant[key as NumericFoodVariantKeys]}
          step={cfg.decimals === 0 ? '1' : '0.1'}
          decimals={cfg.decimals}
          onChange={update(key)}
        />
      );
    }

    // --- Custom Nutrients ---
    const cn = customNutrients?.find((n) => n.name === key);
    if (!cn) return null;
    const value = variant.custom_nutrients?.[cn.name];

    return (
      <NutrientInput
        id={gridId(variantIndex, key)}
        label={`${cn.name} (${cn.unit})`}
        value={typeof value === 'number' ? value : undefined}
        decimals={1}
        onChange={update(cn.name)}
      />
    );
  };

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
      {visibleNutrients.map((key) => {
        const field = renderField(key);
        if (!field) return null;
        if (!onRemove) return <div key={key}>{field}</div>;
        return (
          <div key={key} className="group relative">
            {field}
            <button
              type="button"
              onClick={() => onRemove(key)}
              aria-label={t('foods.removeNutrient', {
                defaultValue: 'Remove {{nutrient}}',
                nutrient: key,
              })}
              className="absolute right-0 top-0 text-muted-foreground opacity-0 transition-opacity hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
