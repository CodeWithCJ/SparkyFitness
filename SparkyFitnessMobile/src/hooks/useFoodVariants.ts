import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createFoodVariant,
  type CreateFoodVariantPayload,
  deleteFoodVariant,
  fetchFoodVariants,
  setDefaultFoodVariant,
} from '../services/api/foodsApi';
import type { FoodVariantDetail } from '../types/foods';
import { invalidateFoodCaches } from './invalidateFoodCache';
import {
  foodDetailQueryKey,
  foodSearchQueryKey,
  foodsLibraryQueryKey,
  foodsQueryKey,
  foodVariantsQueryKey,
} from './queryKeys';

export function useFoodVariants(
  foodId: string,
  options?: { enabled?: boolean }
) {
  const { enabled = true } = options ?? {};

  const query = useQuery({
    queryKey: foodVariantsQueryKey(foodId),
    queryFn: () => fetchFoodVariants(foodId),
    enabled,
    staleTime: 1000 * 60 * 5, // 5 minutes
  });

  return {
    variants: query.data,
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
  };
}

export function useCreateFoodVariant() {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: (payload: CreateFoodVariantPayload) =>
      createFoodVariant(payload),
    onSuccess: (_variant, payload) => {
      void queryClient.invalidateQueries({
        queryKey: foodVariantsQueryKey(payload.food_id),
        refetchType: 'all',
      });
      void queryClient.invalidateQueries({
        queryKey: foodDetailQueryKey(payload.food_id),
      });
      void queryClient.invalidateQueries({
        queryKey: foodsQueryKey,
        refetchType: 'all',
      });
      void queryClient.invalidateQueries({
        queryKey: ['foodSearch'],
        refetchType: 'all',
      });
      void queryClient.invalidateQueries({
        queryKey: ['foodsLibrary'],
        refetchType: 'all',
      });
      void queryClient.invalidateQueries({
        queryKey: foodSearchQueryKey(''),
        refetchType: 'inactive',
      });
      void queryClient.invalidateQueries({
        queryKey: foodsLibraryQueryKey(''),
        refetchType: 'inactive',
      });
    },
  });

  return {
    createVariant: mutation.mutateAsync,
    isPending: mutation.isPending,
  };
}

export function useSetDefaultFoodVariant() {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: ({
      foodId,
      variantId,
    }: {
      foodId: string;
      variantId: string;
    }) => setDefaultFoodVariant(foodId, variantId),
    onSuccess: (updatedVariant, { foodId, variantId }) => {
      queryClient.setQueryData<FoodVariantDetail[] | undefined>(
        foodVariantsQueryKey(foodId),
        (current) =>
          current?.map((variant) => ({
            ...variant,
            ...(variant.id === variantId ? updatedVariant : {}),
            is_default: variant.id === variantId,
          }))
      );
      invalidateFoodCaches(queryClient, foodId);
    },
  });

  return {
    setDefaultVariant: mutation.mutateAsync,
    isPending: mutation.isPending,
  };
}

export function useDeleteFoodVariant() {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: ({ variantId }: { foodId: string; variantId: string }) =>
      deleteFoodVariant(variantId),
    onSuccess: (_result, { foodId, variantId }) => {
      queryClient.setQueryData<FoodVariantDetail[] | undefined>(
        foodVariantsQueryKey(foodId),
        (current) => current?.filter((variant) => variant.id !== variantId)
      );
      invalidateFoodCaches(queryClient, foodId);
    },
  });

  return {
    deleteVariant: mutation.mutateAsync,
    isPending: mutation.isPending,
  };
}
