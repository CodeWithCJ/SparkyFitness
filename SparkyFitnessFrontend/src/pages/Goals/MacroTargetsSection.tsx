import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { NumericInput } from '@/components/NumericInput';
import { usePreferences } from '@/contexts/PreferencesContext';
import { getNutrientMetadata } from '@/utils/nutrientUtils';
import {
  allMacrosArePercentage,
  hasAnyGPerKgMacro,
  MACRO_KCAL_PER_GRAM,
  MACRO_KEYS,
  macroModeOf,
  resolveMacroGrams,
  toDisplayCarbs,
  toStoredTotalCarbs,
  type MacroKey,
  type MacroMode,
} from '@workspace/shared';
import type { MacroEditableGoal } from '@/utils/goals';

interface MacroTargetsSectionProps<T extends MacroEditableGoal> {
  goals: T;
  onUpdate: (updater: (prev: T) => T) => void;
  latestWeightKg?: number | null;
  idPrefix?: string;
}

export function MacroTargetsSection<T extends MacroEditableGoal>({
  goals,
  onUpdate,
  latestWeightKg,
  idPrefix = 'macro',
}: MacroTargetsSectionProps<T>) {
  const { t } = useTranslation();
  const {
    weightUnit,
    convertWeight,
    energyUnit,
    convertEnergy,
    getEnergyUnitString,
    showNetCarbs,
  } = usePreferences();

  const modes = useMemo(
    () => ({
      protein: macroModeOf(goals, 'protein'),
      carbs: macroModeOf(goals, 'carbs'),
      fat: macroModeOf(goals, 'fat'),
    }),
    [goals]
  );

  const anyGPerKg = useMemo(() => hasAnyGPerKgMacro(goals), [goals]);
  const allPct = useMemo(() => allMacrosArePercentage(modes), [modes]);

  const refWeightKg = useMemo(() => {
    const stored = goals.macro_reference_weight_kg;
    if (stored !== null && stored !== undefined && stored > 0) return stored;
    if (latestWeightKg && latestWeightKg > 0) return latestWeightKg;
    return null;
  }, [goals.macro_reference_weight_kg, latestWeightKg]);

  const displayedRefWeight = useMemo(() => {
    if (refWeightKg === null) return 0;
    const converted = convertWeight(refWeightKg, 'kg', weightUnit);
    return Math.round(converted * 10) / 10;
  }, [refWeightKg, convertWeight, weightUnit]);

  const displayedLatestWeight = useMemo(() => {
    if (!latestWeightKg || latestWeightKg <= 0) return null;
    const converted = convertWeight(latestWeightKg, 'kg', weightUnit);
    return Math.round(converted * 10) / 10;
  }, [latestWeightKg, convertWeight, weightUnit]);

  const resolvedGrams = useMemo(() => {
    const out: Record<MacroKey, number> = { protein: 0, carbs: 0, fat: 0 };
    for (const m of MACRO_KEYS) {
      const mode = modes[m];
      const val =
        mode === 'percentage'
          ? Number(goals[`${m}_percentage`]) || 0
          : mode === 'g_per_kg'
            ? Number(goals[`${m}_g_per_kg`]) || 0
            : Number(goals[m]) || 0;
      out[m] = resolveMacroGrams({
        macro: m,
        mode,
        value: val,
        calories: goals.calories,
        dietaryFiber: goals.dietary_fiber ?? 0,
        referenceWeightKg: refWeightKg,
        round: true,
      });
    }
    return out;
  }, [goals, modes, refWeightKg]);

  const currentMacroTotal =
    (Number(goals.protein_percentage) || 0) +
    (Number(goals.carbs_percentage) || 0) +
    (Number(goals.fat_percentage) || 0);
  const isPctSum100 = Math.round(currentMacroTotal) === 100;

  const totalMacroKcal =
    resolvedGrams.protein * MACRO_KCAL_PER_GRAM.protein +
    resolvedGrams.carbs * MACRO_KCAL_PER_GRAM.carbs +
    resolvedGrams.fat * MACRO_KCAL_PER_GRAM.fat;

  const handleModeChange = (macro: MacroKey, nextMode: MacroMode) => {
    onUpdate((prev) => {
      const updated = { ...prev };
      if (nextMode === 'grams') {
        updated[macro] = resolvedGrams[macro];
        updated[`${macro}_percentage`] = null;
        updated[`${macro}_g_per_kg`] = null;
        if (!hasAnyGPerKgMacro(updated)) {
          updated.macro_reference_weight_kg = null;
        }
      } else if (nextMode === 'percentage') {
        const macroCal = Math.max(
          0,
          (Number(prev.calories) || 0) - (Number(prev.dietary_fiber) || 0) * 2
        );
        const estimatedPct =
          macroCal > 0
            ? Math.round(
                ((resolvedGrams[macro] * MACRO_KCAL_PER_GRAM[macro]) /
                  macroCal) *
                  100
              )
            : 0;
        updated[`${macro}_percentage`] =
          prev[`${macro}_percentage`] ?? estimatedPct;
        updated[`${macro}_g_per_kg`] = null;
        if (!hasAnyGPerKgMacro(updated)) {
          updated.macro_reference_weight_kg = null;
        }
      } else {
        const weightForEstimate = refWeightKg;
        const estimatedGPerKg =
          weightForEstimate && weightForEstimate > 0
            ? Math.round((resolvedGrams[macro] / weightForEstimate) * 10) / 10
            : 0;
        updated[`${macro}_g_per_kg`] =
          prev[`${macro}_g_per_kg`] ?? estimatedGPerKg;
        updated[`${macro}_percentage`] = null;
        if (
          (!updated.macro_reference_weight_kg ||
            updated.macro_reference_weight_kg <= 0) &&
          latestWeightKg &&
          latestWeightKg > 0
        ) {
          updated.macro_reference_weight_kg = latestWeightKg;
        }
      }
      return updated;
    });
  };

  const modeLabels: Record<MacroMode, string> = {
    grams: t('goals.goalsSettings.unitGramsShort', 'g'),
    percentage: t('goals.goalsSettings.unitPercentShort', '%'),
    g_per_kg: t('goals.goalsSettings.unitGPerKgShort', 'g/kg'),
  };

  return (
    <div className="space-y-4 mb-6">
      {anyGPerKg && (
        <div className="rounded-md border bg-muted/30 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor={`${idPrefix}-ref-weight`} className="text-xs">
              {t('goals.goalsSettings.referenceWeight', 'Reference Weight')} (
              {weightUnit})
            </Label>
            {displayedLatestWeight !== null && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 text-xs"
                onClick={() =>
                  onUpdate((prev) => ({
                    ...prev,
                    macro_reference_weight_kg: latestWeightKg ?? null,
                  }))
                }
              >
                {t(
                  'goals.goalsSettings.useLatestWeighIn',
                  'Use latest weigh-in ({{weight}} {{unit}})',
                  { weight: displayedLatestWeight, unit: weightUnit }
                )}
              </Button>
            )}
          </div>
          <NumericInput
            id={`${idPrefix}-ref-weight`}
            step={0.1}
            decimals={1}
            min={0}
            value={displayedRefWeight}
            onValueChange={(val) => {
              const num = val ?? 0;
              const kg = num > 0 ? convertWeight(num, weightUnit, 'kg') : null;
              onUpdate((prev) => {
                const updated: T = {
                  ...prev,
                  macro_reference_weight_kg: kg,
                };
                for (const key of MACRO_KEYS) {
                  if (macroModeOf(updated, key) === 'g_per_kg') {
                    updated[key] = resolveMacroGrams({
                      macro: key,
                      mode: 'g_per_kg',
                      value: Number(updated[`${key}_g_per_kg`]) || 0,
                      referenceWeightKg: kg,
                    });
                  }
                }
                return updated;
              });
            }}
          />
          {refWeightKg === null && (
            <p className="text-xs text-destructive">
              {t(
                'goals.goalsSettings.referenceWeightRequired',
                'Enter a reference weight to calculate g/kg targets.'
              )}
            </p>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {MACRO_KEYS.map((m) => {
          const mode = modes[m];
          const rawGramsValue = goals[m] ?? 0;
          const inputValue =
            mode === 'grams'
              ? m === 'carbs' && showNetCarbs
                ? toDisplayCarbs(
                    rawGramsValue,
                    goals.dietary_fiber ?? 0,
                    'excluding_fiber'
                  )
                : rawGramsValue
              : mode === 'percentage'
                ? Number(goals[`${m}_percentage`] ?? 0)
                : Number(goals[`${m}_g_per_kg`] ?? 0);

          const fieldKey =
            mode === 'grams'
              ? m
              : mode === 'percentage'
                ? `${m}_percentage`
                : `${m}_g_per_kg`;

          const meta = getNutrientMetadata(m);
          const macroLabel =
            m === 'carbs' && showNetCarbs
              ? t('nutrition.netCarbs', 'Net Carbs')
              : t(meta.label, meta.defaultLabel);

          return (
            <div key={m} className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs">
                  <span>{macroLabel}</span> ({modeLabels[mode]})
                </Label>
                <div
                  role="group"
                  aria-label={`${macroLabel} ${t('goals.goalsSettings.unit', 'unit')}`}
                  className="inline-flex rounded-md border bg-muted p-0.5"
                >
                  {(['grams', 'percentage', 'g_per_kg'] as const).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => handleModeChange(m, opt)}
                      aria-pressed={mode === opt}
                      className={`px-1.5 py-0.5 text-[11px] rounded-sm transition-colors ${
                        mode === opt
                          ? 'bg-background text-foreground shadow-sm font-medium'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {modeLabels[opt]}
                    </button>
                  ))}
                </div>
              </div>
              <NumericInput
                step={mode === 'g_per_kg' ? 0.1 : 0.1}
                decimals={mode === 'g_per_kg' ? 2 : 1}
                min={0}
                max={mode === 'percentage' ? 100 : undefined}
                value={inputValue}
                onValueChange={(val) => {
                  onUpdate((prev) => {
                    const nextVal = val ?? 0;
                    const storedFieldVal =
                      mode === 'grams' && m === 'carbs' && showNetCarbs
                        ? toStoredTotalCarbs(
                            nextVal,
                            prev.dietary_fiber ?? 0,
                            'excluding_fiber'
                          )
                        : nextVal;
                    const updated: T = {
                      ...prev,
                      [fieldKey]: storedFieldVal,
                    };
                    if (mode !== 'grams') {
                      updated[m] = resolveMacroGrams({
                        macro: m,
                        mode,
                        value: nextVal,
                        calories: Number(prev.calories) || 0,
                        dietaryFiber: Number(prev.dietary_fiber) || 0,
                        referenceWeightKg:
                          prev.macro_reference_weight_kg ?? latestWeightKg,
                      });
                    }
                    return updated;
                  });
                }}
              />
              {mode !== 'grams' && (
                <p className="text-xs text-muted-foreground">
                  {t(
                    'goals.goalsSettings.calculatedMacroGrams',
                    '= {{grams}} g',
                    {
                      grams:
                        m === 'carbs' && showNetCarbs
                          ? toDisplayCarbs(
                              resolvedGrams[m],
                              goals.dietary_fiber ?? 0,
                              'excluding_fiber'
                            )
                          : resolvedGrams[m],
                    }
                  )}
                </p>
              )}
            </div>
          );
        })}
      </div>

      {allPct ? (
        <div
          className={`text-sm font-medium text-right ${isPctSum100 ? 'text-green-600' : 'text-destructive'}`}
        >
          {t('goals.goalsSettings.total', 'Total: {{currentMacroTotal}}%', {
            currentMacroTotal,
          })}{' '}
          {!isPctSum100 && (
            <span>{`(${t('goals.mealDistribution.mustBe100', 'Must be 100% to save')})`}</span>
          )}
        </div>
      ) : (
        <div className="text-xs text-muted-foreground text-right">
          {t(
            'goals.goalsSettings.macroCaloriesSummary',
            'Macro total: {{energy}} {{unit}}',
            {
              energy: Math.round(
                convertEnergy(totalMacroKcal, 'kcal', energyUnit)
              ),
              unit: getEnergyUnitString(energyUnit),
            }
          )}
        </div>
      )}
    </div>
  );
}
