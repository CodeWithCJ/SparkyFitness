import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Sparkles } from 'lucide-react';
import {
  aiConfidenceSchema,
  buildFoodUnitVariant,
  canAddFoodUnit,
  CONFIDENCE_TONES,
  foodPortionReference,
  getFoodPortionUnit,
  type ConfidenceTone,
} from '@workspace/shared';
import {
  UnitCombobox,
  type UnitComboboxGroup,
} from '@/components/UnitCombobox';
import { FoodUnitAmountDialog } from '@/components/FoodSearch/FoodUnitAmountDialog';
import { useAuth } from '@/hooks/useAuth';
import { useCreateFoodVariantMutation } from '@/hooks/Foods/useFoodVariants';
import { canAutoConvertToUnit } from '@/hooks/Foods/useUnitConversion';
import type { FoodVariant } from '@/types/food';
import { getAiEstimateLabel } from '@/utils/aiConfidenceLabels';
import { formatServingLabel } from '@/utils/foodServing';

// Confidence tone classes for the saved-AI-variant indicator in the list.
const AI_ICON_TONE_CLASSES: Record<ConfidenceTone, string> = {
  success: 'text-emerald-600 dark:text-emerald-400',
  warning: 'text-amber-600 dark:text-amber-400',
  error: 'text-rose-600 dark:text-rose-400',
};

interface FoodUnitComboboxProps {
  /** The saved food a typed unit is added to; null offers no new unit. */
  food: { id: string; user_id?: string | null } | null;
  variants: FoodVariant[];
  selectedVariant: FoodVariant | null;
  convertibleUnits: string[];
  value: string;
  onSelect: (value: string) => void;
  /** A typed unit was saved to the food. */
  onUnitAdded: (variant: FoodVariant) => void;
  /** Translation key prefix of the dialog this list sits in. */
  labelPrefix: 'foodUnitSelector' | 'editFoodEntry';
  id?: string;
}

/**
 * The unit list shown when logging or editing an entry: the food's units, the
 * ones it can be converted to, and any name typed (#4161, #1940).
 */
export function FoodUnitCombobox({
  food,
  variants,
  selectedVariant,
  convertibleUnits,
  value,
  onSelect,
  onUnitAdded,
  labelPrefix,
  id,
}: FoodUnitComboboxProps) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const createVariant = useCreateFoodVariantMutation();
  const [newUnitName, setNewUnitName] = useState<string | null>(null);

  const canAdd =
    !!food &&
    canAddFoodUnit({
      saved: true,
      ownerId: food.user_id,
      viewerId: user?.id,
      actingOnBehalf: !!user?.activeUserId && user.activeUserId !== user.id,
    });
  // The amount is measured against the food's weight or volume serving; a food
  // without one counts the selected unit ("1 Sleeve = 3 piece").
  const reference = foodPortionReference(variants) ?? selectedVariant;

  const aiIcon = (variant: FoodVariant): ReactNode => {
    const confidence = aiConfidenceSchema.safeParse(variant.ai_confidence);
    if (variant.source !== 'ai_estimate' || !confidence.success) return null;
    return (
      <Sparkles
        className={`h-3 w-3 ${AI_ICON_TONE_CLASSES[CONFIDENCE_TONES[confidence.data]]}`}
        aria-label={getAiEstimateLabel(t, labelPrefix, confidence.data)}
      />
    );
  };

  const groups: UnitComboboxGroup[] = [
    {
      items: variants.flatMap((variant) =>
        variant.id
          ? [
              {
                value: variant.id,
                label: formatServingLabel(variant),
                content: (
                  <>
                    {formatServingLabel(variant)}
                    {aiIcon(variant)}
                  </>
                ),
              },
            ]
          : []
      ),
    },
    {
      items: convertibleUnits.map((unit) => ({
        value: unit,
        label: unit,
        content: (
          <>
            {unit}
            {canAutoConvertToUnit(variants, selectedVariant, unit) && (
              <Check className="h-3 w-3 text-green-500" />
            )}
          </>
        ),
      })),
    },
  ];

  const handleSave = async (amount: number) => {
    if (newUnitName === null || !food) return;
    const built = buildFoodUnitVariant({
      name: newUnitName,
      amount,
      reference,
    });
    if (!built) throw new Error('No serving to measure the unit against');
    const saved = await createVariant.mutateAsync({
      foodId: food.id,
      variant: built,
    });
    setNewUnitName(null);
    onUnitAdded({ ...built, ...saved });
  };

  return (
    <>
      <UnitCombobox
        id={id}
        value={value}
        groups={groups}
        onSelect={onSelect}
        onCreate={canAdd && reference ? setNewUnitName : undefined}
        existingUnits={variants.map((variant) => variant.serving_unit)}
        triggerContent={
          // A unit being converted to is not one of the food's rows yet.
          variants.some((variant) => variant.id === value)
            ? undefined
            : value || undefined
        }
      />
      <FoodUnitAmountDialog
        name={newUnitName}
        unit={
          getFoodPortionUnit(reference?.serving_unit) ??
          reference?.serving_unit ??
          ''
        }
        onSave={handleSave}
        onClose={() => setNewUnitName(null)}
      />
    </>
  );
}
