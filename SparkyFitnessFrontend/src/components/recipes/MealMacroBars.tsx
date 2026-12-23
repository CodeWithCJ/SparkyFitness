import type React from 'react';
import { useTranslation } from 'react-i18next';
import { macroEnergyShares } from '@workspace/shared';
import { usePreferences } from '@/contexts/PreferencesContext';
import { getNutrientMetadata } from '@/utils/nutrientUtils';

interface MealMacroBarsProps {
  /** Energy (kcal) and macro grams for what is shown: a serving or the dish. */
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

const MACROS = ['protein', 'carbs', 'fat'] as const;

/**
 * The meal's energy in large type and a bar per macro with its grams and its
 * share of the energy, as in the app's meal builder.
 */
export const MealMacroBars: React.FC<MealMacroBarsProps> = ({
  calories,
  protein,
  carbs,
  fat,
}) => {
  const { t, i18n } = useTranslation();
  const { energyUnit, convertEnergy } = usePreferences();
  const grams = { protein, carbs, fat };
  const shares = macroEnergyShares(grams);
  const percent = new Intl.NumberFormat(i18n?.language, {
    style: 'percent',
    maximumFractionDigits: 0,
  });

  return (
    <div className="space-y-3 rounded-md border p-3">
      <p className="text-3xl font-bold text-primary">
        {Math.round(convertEnergy(calories, 'kcal', energyUnit))}
        <span className="ml-1 text-lg font-semibold">
          {energyUnit === 'kcal'
            ? t('common.kcalUnit', 'kcal')
            : t('common.kJUnit', 'kJ')}
        </span>
      </p>
      {MACROS.map((key) => {
        const meta = getNutrientMetadata(key);
        const share = shares?.[key] ?? 0;
        return (
          <div key={key} className="space-y-1">
            <div className="flex items-center justify-between text-sm">
              <span className="flex items-center gap-2">
                <span
                  className="inline-block h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: meta.chartColor }}
                />
                {t(meta.label, meta.defaultLabel)}
              </span>
              <span className="font-semibold">
                {t('mealBuilder.macroGrams', {
                  value: grams[key].toFixed(1),
                  defaultValue: '{{value}} g',
                })}{' '}
                <span className="font-normal text-muted-foreground">
                  ({percent.format(share)})
                </span>
              </span>
            </div>
            <div
              className="h-2 overflow-hidden rounded-full bg-muted"
              aria-hidden="true"
            >
              <div
                className="h-2 rounded-full"
                style={{
                  width: `${Math.round(share * 100)}%`,
                  backgroundColor: meta.chartColor,
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};
