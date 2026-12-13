import React from 'react';
import { Text } from 'react-native';
import { useTranslation } from 'react-i18next';
import { isGenericPortionName } from '@workspace/shared';
import {
  formatServingDescription,
  formatServingUnit,
} from '../utils/foodDetails';
import { formatLocalizedNumber } from '../localization';
import type { RowUnit } from '../hooks/useFoodRowUnits';

interface FoodUnitsLineProps {
  /** The food's units, when something already loaded them. */
  units?: readonly RowUnit[] | null;
  /** The serving the row's numbers are for; left out of the list. */
  defaultVariant?: RowUnit | null;
  className?: string;
}

const labelOf = (unit: RowUnit): string => {
  const description = unit.serving_description?.trim();
  if (description) return formatServingDescription(description);
  // A food can reach a row without a default serving at all.
  const size = Number(unit.serving_size);
  if (!Number.isFinite(size)) return '';
  // A fraction of a unit stays visible instead of rounding to 0.
  return `${formatLocalizedNumber(size, {
    maximumFractionDigits: 6,
  })} ${formatServingUnit(unit.serving_unit)}`.trim();
};

/**
 * The other units a food offers, under its serving label (#3929), so a row can
 * be judged before it is opened. The default serving and a unit with no real
 * name, such as "quantity not specified", are left out, and at most six show.
 */
const FoodUnitsLine: React.FC<FoodUnitsLineProps> = ({
  units,
  defaultVariant,
  className = 'text-text-secondary text-xs',
}) => {
  const { t } = useTranslation();
  const defaultLabel = defaultVariant ? labelOf(defaultVariant) : '';
  const labels = Array.from(
    new Set(
      (units ?? [])
        .filter(
          (unit) =>
            unit.serving_unit?.trim() &&
            !isGenericPortionName(unit.serving_unit)
        )
        .map(labelOf)
        .filter((label) => label.length > 0 && label !== defaultLabel)
    )
  ).slice(0, 6);

  if (labels.length === 0) return null;
  return (
    <Text className={className} numberOfLines={2}>
      {t('foodSearch.foodResultCard.otherUnits', {
        defaultValue: 'Other units: {{units}}',
        units: labels.join(' · '),
      })}
    </Text>
  );
};

export default FoodUnitsLine;
