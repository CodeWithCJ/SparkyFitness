import { Label } from '@/components/ui/label';
import {
  getNutrientMetadata,
  formatNutrientValue,
} from '@/utils/nutrientUtils';
import type { FoodVariant } from '@/types/food';
import { CalculatedNutrition } from '@/utils/nutritionCalculations';
import { UserCustomNutrient } from '@/types/customNutrient';
import { useTranslation } from 'react-i18next';
import { formatServingLabel } from '@/utils/foodServing';
import { toDisplayCarbs } from '@workspace/shared';

interface NutrientGridProps {
  nutrition: CalculatedNutrition;
  customNutrients: UserCustomNutrient[];
  energyUnit: 'kcal' | 'kJ';
  convertEnergy: (
    value: number,
    from: 'kcal' | 'kJ',
    to: 'kcal' | 'kJ'
  ) => number;
  baseVariant: FoodVariant | null | undefined;
  visibleNutrients: string[];
  showNetCarbs?: boolean;
}

export const NutrientGrid = ({
  nutrition,
  customNutrients,
  energyUnit,
  convertEnergy,
  baseVariant,
  visibleNutrients,
  showNetCarbs = false,
}: NutrientGridProps) => {
  const getEnergyUnitString = (unit: 'kcal' | 'kJ'): string => {
    return unit === 'kcal' ? 'kcal' : 'kJ';
  };
  const { t } = useTranslation();

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {visibleNutrients.map((key) => {
          if (key === 'calories') {
            return (
              <div key="calories">
                <Label className="text-sm">
                  {t(
                    'diary.nutrientsGrid.calories2',
                    'Calories ({{energyUnitString}})',
                    { energyUnitString: getEnergyUnitString(energyUnit) }
                  )}
                </Label>
                <div className="text-lg font-medium">
                  {Math.round(
                    convertEnergy(nutrition.calories, 'kcal', energyUnit)
                  )}
                </div>
              </div>
            );
          }

          const customNutrient = customNutrients.find((cn) => cn.name === key);
          if (customNutrient) {
            const value = nutrition.custom_nutrients?.[key] || 0;
            return (
              <div key={key}>
                <Label className="text-sm">
                  {customNutrient.name} ({customNutrient.unit})
                </Label>
                <div className="text-lg font-medium">
                  {formatNutrientValue(key, value, customNutrients)}
                </div>
              </div>
            );
          }

          if (key in nutrition && key !== 'custom_nutrients') {
            const meta = getNutrientMetadata(key, customNutrients);
            const rawValue = nutrition[key as keyof CalculatedNutrition] as
              number | null;
            const value =
              key === 'carbs' && showNetCarbs
                ? toDisplayCarbs(
                    rawValue ?? 0,
                    nutrition.dietary_fiber ?? 0,
                    'excluding_fiber'
                  )
                : rawValue;
            const label =
              key === 'carbs' && showNetCarbs
                ? t('nutrition.netCarbs', 'Net Carbs')
                : t(meta.label, { defaultValue: meta.defaultLabel });
            return (
              <div key={key}>
                <Label className="text-sm">
                  {label} ({meta.unit})
                </Label>
                <div className="text-lg font-medium">
                  {value === null
                    ? '—'
                    : formatNutrientValue(key, value, customNutrients)}
                </div>
              </div>
            );
          }

          return null;
        })}
      </div>

      {baseVariant && (
        <div className="bg-muted p-4 rounded-lg mt-4">
          <h4 className="font-medium mb-2">
            {t(
              'diary.nutrientsGrid.baseValuesPer2',
              'Base Values (per {{baseVariant}}):',
              { baseVariant: formatServingLabel(baseVariant) }
            )}
          </h4>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
            <div>
              {Math.round(
                convertEnergy(baseVariant.calories || 0, 'kcal', energyUnit)
              )}{' '}
              {getEnergyUnitString(energyUnit)}
            </div>
            <div>
              {t('diary.nutrientsGrid.gProtein2', '{{protein}}g protein', {
                protein: baseVariant.protein || 0,
              })}
            </div>
            <div>
              {t('diary.nutrientsGrid.gCarbs2', '{{carbs}}g carbs', {
                carbs: baseVariant.carbs || 0,
              })}
            </div>
            <div>
              {t('diary.nutrientsGrid.gFat2', '{{fat}}g fat', {
                fat: baseVariant.fat || 0,
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
