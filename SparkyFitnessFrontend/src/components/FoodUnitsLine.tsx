import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isGenericPortionName } from '@workspace/shared';
import type { Food } from '@/types/food';
import { formatServingLabel } from '@/utils/foodServing';
import { useFoodRowUnits } from '@/hooks/Foods/useFoodRowUnits';

interface FoodUnitsLineProps {
  food: Food;
  /** True for an online provider result, false for a food in the library. */
  isOnline?: boolean;
  /** The provider row the result came from, needed for its details call. */
  providerId?: string;
  /** Smaller text, for the Food Database table. */
  compact?: boolean;
}

/**
 * The units a food offers beside its reference serving, so a search result or a
 * library row can be judged before it is opened (#3929). Search rows and the
 * food list send only the reference serving, so the others are read from the
 * food's details (a provider result) or its saved variants (a library food).
 * The default serving and nameless portions are left out, and at most six are
 * listed.
 */
export const FoodUnitsLine = ({
  food,
  isOnline = false,
  providerId,
  compact = false,
}: FoodUnitsLineProps) => {
  const { t } = useTranslation();
  // Wait for the row to settle, so a list still being typed or paged does not
  // spend a request per row per keystroke.
  const missingUnits = (food.variants?.length ?? 0) < 2;
  const [rowSettled, setRowSettled] = useState(false);
  useEffect(() => {
    if (!missingUnits) return;
    const timer = setTimeout(() => setRowSettled(true), 700);
    return () => clearTimeout(timer);
  }, [missingUnits]);

  const variants = useFoodRowUnits({
    food,
    isOnline,
    providerId,
    enabled: rowSettled,
  });
  const defaultServingLabel = food.default_variant
    ? formatServingLabel(food.default_variant)
    : '';
  const labels = Array.from(
    new Set(
      variants
        .filter(
          (variant) =>
            variant.serving_unit?.trim() &&
            !isGenericPortionName(variant.serving_unit)
        )
        .map(formatServingLabel)
        .filter((label) => label.length > 0 && label !== defaultServingLabel)
    )
  ).slice(0, 6);

  if (labels.length === 0) return null;
  return (
    <p
      className={
        compact
          ? 'text-[10px] text-gray-500'
          : 'text-xs text-muted-foreground mt-0.5'
      }
    >
      {t('foodSearch.foodResultCard.otherUnits', 'Other units: {{units}}', {
        units: labels.join(' · '),
      })}
    </p>
  );
};
