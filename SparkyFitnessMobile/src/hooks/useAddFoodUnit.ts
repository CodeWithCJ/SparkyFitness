import { useCallback } from 'react';
import type { NamedFoodPortion } from '@workspace/shared';
import type { FoodUnitVariant } from '../types/foodUnitVariants';
import { buildCreateFoodVariantPayload } from '../utils/foodDetails';
import { FORM_DRAFT_UNIT_ID } from '../utils/foodFormState';
import { useCreateFoodVariant } from './useFoodVariants';

/** The unit a typed name built, as the pickers and forms hold a serving. */
export function typedUnitDraft(built: NamedFoodPortion): FoodUnitVariant {
  return {
    ...built,
    id: FORM_DRAFT_UNIT_ID,
    glycemic_index: built.glycemic_index ?? undefined,
    abv_percent: built.abv_percent ?? undefined,
  };
}

/**
 * Adds a typed unit to a food. A saved food gets it at once; a provider food
 * not saved yet gets it back as a draft, saved together with the food.
 */
export function useAddFoodUnit() {
  const { createVariant, isPending } = useCreateFoodVariant();

  const addUnit = useCallback(
    async ({
      foodId,
      saved,
      built,
    }: {
      foodId: string;
      saved: boolean;
      built: NamedFoodPortion;
    }): Promise<FoodUnitVariant> => {
      const draft = typedUnitDraft(built);
      if (!saved) return draft;
      return createVariant(buildCreateFoodVariantPayload(foodId, draft));
    },
    [createVariant]
  );

  return { addUnit, isPending };
}
