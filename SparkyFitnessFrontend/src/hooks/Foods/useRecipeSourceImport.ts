import { useMutation } from '@tanstack/react-query';
import {
  isRecipeSourceErrorCode,
  type ImportedRecipe,
  type RecipeSourceErrorCode,
  type RecipeSourceRequest,
} from '@workspace/shared';
import { HttpApiError } from '@/api/api';
import { readRecipeSource } from '@/api/Foods/recipeImportService';

/** Reads a recipe from a web link, text or a photo. Nothing is saved. */
export const useRecipeSourceImport = (
  onImported: (recipe: ImportedRecipe) => void
) =>
  useMutation({
    mutationFn: (body: RecipeSourceRequest) => readRecipeSource(body),
    onSuccess: onImported,
  });

/** The server's error code for a failed read, or null for any other error. */
export const recipeSourceErrorCode = (
  error: unknown
): RecipeSourceErrorCode | null => {
  const code = error instanceof HttpApiError ? error.code : undefined;
  return isRecipeSourceErrorCode(code) ? code : null;
};
