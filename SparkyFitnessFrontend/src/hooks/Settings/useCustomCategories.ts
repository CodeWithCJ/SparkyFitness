import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  getCategories,
  addCategory,
  updateCategory,
  deleteCategory,
} from '@/api/Settings/customCategoryService';
import { checkInKeys } from '@/api/keys/checkin';
import { reportKeys } from '@/api/keys/reports';
import { routinesKeys } from '@/api/keys/routines';
import {
  CreateCustomCategoriesRequest,
  CustomCategoryDeleteMode,
  UpdateCustomCategoriesRequest,
} from '@workspace/shared';

export const useCustomCategories = (userId?: string) => {
  return useQuery({
    queryKey: checkInKeys.customCategories(userId),
    queryFn: () => getCategories(),
    enabled: !!userId,
  });
};

// Creating a category can also restore a hidden one.
function useInvalidateCategories() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: checkInKeys.all });
    queryClient.invalidateQueries({ queryKey: routinesKeys.all });
    queryClient.invalidateQueries({ queryKey: reportKeys.all });
    queryClient.invalidateQueries({ queryKey: ['glucoseContext'] });
  };
}

export const useAddCategoryMutation = (_userId?: string) => {
  const invalidateCategories = useInvalidateCategories();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: (categoryData: CreateCustomCategoriesRequest) =>
      addCategory(categoryData),
    onSuccess: invalidateCategories,
    meta: {
      successMessage: t(
        'customCategoryManager.addCategorySuccess',
        'Custom category added successfully'
      ),
      errorMessage: t(
        'customCategoryManager.addCategoryError',
        'Failed to add custom category'
      ),
    },
  });
};

export const useUpdateCategoryMutation = (_userId?: string) => {
  const invalidateCategories = useInvalidateCategories();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: ({
      categoryId,
      categoryData,
    }: {
      categoryId: string;
      categoryData: UpdateCustomCategoriesRequest;
    }) => updateCategory(categoryId, categoryData),
    onSuccess: invalidateCategories,
    meta: {
      successMessage: t(
        'customCategoryManager.updateCategorySuccess',
        'Custom category updated successfully'
      ),
      errorMessage: t(
        'customCategoryManager.updateCategoryError',
        'Failed to update custom category'
      ),
    },
  });
};

export const useDeleteCategoryMutation = (_userId?: string) => {
  const invalidateCategories = useInvalidateCategories();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: (
      input: string | { categoryId: string; mode?: CustomCategoryDeleteMode }
    ) =>
      typeof input === 'string'
        ? deleteCategory(input)
        : deleteCategory(input.categoryId, input.mode),
    onSuccess: invalidateCategories,
    meta: {
      successMessage: (_data: unknown, variables: unknown) =>
        isDeleteWithHistory(variables)
          ? t(
              'customCategoryManager.deleteCategorySuccess',
              'Custom category deleted successfully'
            )
          : t(
              'customCategoryManager.updateCategorySuccess',
              'Custom category updated successfully'
            ),
      errorMessage: (_error: unknown, variables: unknown) =>
        isDeleteWithHistory(variables)
          ? t(
              'customCategoryManager.deleteCategoryError',
              'Failed to delete custom category'
            )
          : t(
              'customCategoryManager.updateCategoryError',
              'Failed to update custom category'
            ),
    },
  });
};

function isDeleteWithHistory(variables: unknown): boolean {
  return (
    typeof variables === 'object' &&
    variables !== null &&
    'mode' in variables &&
    variables.mode === 'delete_with_history'
  );
}
