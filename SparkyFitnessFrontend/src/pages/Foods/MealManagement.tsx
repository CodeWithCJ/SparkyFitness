import React, { useEffect, useState } from 'react';
import { formatQuantityUnit } from '@/utils/formatQuantityUnit';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { MarkdownView } from '@/components/ui/MarkdownView';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Plus,
  Edit,
  Copy,
  Trash2,
  Eye,
  Filter,
  Share2,
  Lock,
  CheckSquare,
  X,
  MoreHorizontal,
  Star,
  ChefHat,
  Download,
  ShoppingCart,
  Send,
  Inbox,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from '@/components/ui/dropdown-menu';
import { usePreferences } from '@/contexts/PreferencesContext';
import { toDisplayCarbs } from '@workspace/shared';
import { error } from '@/utils/logging';
import type { Meal, MealFilter, MealFood, MealPayload } from '@/types/meal';
import type { MealDeletionImpact } from '@/types/meal';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import MealBuilder from '@/components/MealBuilder';
import { useIsMobile } from '@/hooks/use-mobile';
import {
  mealDeletionImpactOptions,
  mealViewOptions,
  useDeleteMealMutation,
  useMeals,
  useUpdateMealMutation,
} from '@/hooks/Foods/useMeals';
import { useQueryClient } from '@tanstack/react-query';
import {
  getNutrientMetadata,
  formatNutrientValue,
} from '@/utils/nutrientUtils';
import { useMealInvalidation } from '@/hooks/useInvalidateKeys';
import { useCustomNutrients } from '@/hooks/Foods/useCustomNutrients';
import {
  calculateMealIngredientsWeightGrams,
  convertMealWeight,
  filterAndSortByTerms,
  filterRecipeLibrary,
  hasRecipeDetails,
  preferredMealWeightUnit,
  recipeTagChips,
  roundMealWeightForDisplay,
  type RecipeLibraryFilter,
  type ImportedRecipe,
  recipeImportPreviewRequestSchema,
} from '@workspace/shared';
import { useFoodLoggingPreferences } from '@/hooks/Settings/useFoodLoggingPreferences';
import { RecipeSourceImportDialog } from '@/components/recipes/RecipeSourceImportDialog';
import { RecipeDetailsView } from '@/components/recipes/RecipeDetailsView';
import { ShoppingListDialog } from '@/components/recipes/ShoppingListDialog';
import { AddMealToShoppingListButton } from '@/components/recipes/AddMealToShoppingListButton';
import { AddMealToPlanButton } from '@/components/mealPlanner/AddMealToPlanButton';

import { useBulkSelection } from '@/hooks/useBulkSelection';
import BulkActionToolbar from '@/components/BulkActionToolbar';
import BulkDeleteDialog from '@/components/BulkDeleteDialog';
import { Checkbox } from '@/components/ui/checkbox';
import {
  useFavoritesQuery,
  useToggleFavoriteMutation,
} from '@/hooks/Foods/useFavorites';
import { DataTable } from '@/components/ui/DataTable';
import { primaryImageOf, usableFoodImages } from '@/utils/foodImages';
import {
  ColumnDef,
  RowSelectionState,
  CellContext,
} from '@tanstack/react-table';
import { type DataTableFeatures } from '@/components/ui/dataTableFeatures';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import RecipeImportSourcePanel from './RecipeImportSourcePanel';

const RecipeImportDialog = React.lazy(() => import('./RecipeImportDialog'));
const ShareMealCopyDialog = React.lazy(() => import('./ShareMealCopyDialog'));
const OpenSharedMealDialog = React.lazy(() => import('./OpenSharedMealDialog'));

// This component is now a standalone library for managing meal templates.
// Interactions with the meal plan calendar are handled by the calendar itself.
/** Whole-recipe energy and protein; their ratio is the same per serving,
 * which is all the high-protein chip needs. */
function mealTotals(meal: Meal) {
  let calories = 0;
  let protein = 0;
  for (const food of meal.foods ?? []) {
    const scale = food.quantity / (food.serving_size || 1);
    calories += (food.calories ?? 0) * scale;
    protein += (food.protein ?? 0) * scale;
  }
  return { calories, protein };
}

function chipKey(filter: RecipeLibraryFilter): string {
  return filter.kind === 'tag' ? `tag:${filter.tag}` : filter.kind;
}

const MealManagement: React.FC = () => {
  const { t } = useTranslation();
  const { isActingOnBehalf, activeUserId } = useActiveUser();
  const showRecipeBook = useWebFeatures().isShown('recipeBook');
  const [showRecipeImport, setShowRecipeImport] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  // A share link hands its code over in route state (SharedMealLink). The code
  // is moved into this page's state and the history entry is replaced at
  // once, so it survives neither Back nor a sign-out, and it is kept with the
  // account it arrived for.
  const routeSharedMealCode = (
    location.state as { sharedMealCode?: string } | null
  )?.sharedMealCode;
  const [pendingSharedMeal, setPendingSharedMeal] = useState<{
    code: string;
    accountId: string | null;
  } | null>(null);
  if (
    routeSharedMealCode !== undefined &&
    pendingSharedMeal?.code !== routeSharedMealCode
  ) {
    setPendingSharedMeal({
      code: routeSharedMealCode,
      accountId: activeUserId ?? null,
    });
  }
  useEffect(() => {
    if (routeSharedMealCode === undefined) return;
    navigate(location.pathname + location.search, {
      replace: true,
      state: null,
    });
  }, [routeSharedMealCode, navigate, location.pathname, location.search]);
  const sharedMealCode =
    pendingSharedMeal && pendingSharedMeal.accountId === (activeUserId ?? null)
      ? pendingSharedMeal.code
      : undefined;
  const [openSharedMeal, setOpenSharedMeal] = useState(false);
  // The account the meal belongs to is kept with it, so the dialog never
  // shows one account's meal or link after another signs in.
  const [sharingMeal, setSharingMeal] = useState<{
    id: string;
    name: string;
    ownerId: string;
  } | null>(null);
  const closeSharedMeal = () => {
    setOpenSharedMeal(false);
    setPendingSharedMeal(null);
  };
  const [searchParams, setSearchParams] = useSearchParams();
  const parsedRecipe = recipeImportPreviewRequestSchema.safeParse({
    providerId:
      searchParams.get('recipeProvider') ?? searchParams.get('mealieProvider'),
    recipeSlug:
      searchParams.get('recipeSlug') ?? searchParams.get('mealieRecipe'),
  });
  const initialRecipe = parsedRecipe.success ? parsedRecipe.data : undefined;
  function closeRecipeImport() {
    setShowRecipeImport(false);
    if (
      searchParams.has('recipeProvider') ||
      searchParams.has('recipeSlug') ||
      searchParams.has('mealieProvider') ||
      searchParams.has('mealieRecipe')
    ) {
      const next = new URLSearchParams(searchParams);
      next.delete('recipeProvider');
      next.delete('recipeSlug');
      next.delete('mealieProvider');
      next.delete('mealieRecipe');
      setSearchParams(next, { replace: true });
    }
  }
  const { loggingLevel } = usePreferences();
  const [searchTerm, setSearchTerm] = useState('');
  const [filter, setFilter] = useState<MealFilter>('all');
  const [libraryFilter, setLibraryFilter] = useState<RecipeLibraryFilter>({
    kind: 'all',
  });
  const [editingMealId, setEditingMealId] = useState<string | undefined>(
    undefined
  );
  const [ingredientsDirty, setIngredientsDirty] = useState(false);
  const [ingredientsLoaded, setIngredientsLoaded] = useState(true);
  const [showMealBuilderDialog, setShowMealBuilderDialog] = useState(false);
  const [sourceImportOwner, setSourceImportOwner] = useState<string | null>(
    null
  );
  if (
    sourceImportOwner &&
    (isActingOnBehalf || sourceImportOwner !== activeUserId)
  ) {
    setSourceImportOwner(null);
  }
  const [showShoppingList, setShowShoppingList] = useState(false);
  const [importedRecipe, setImportedRecipe] = useState<ImportedRecipe | null>(
    null
  );
  const [importKey, setImportKey] = useState(0);
  const [showDuplicateDialog, setShowDuplicateDialog] = useState(false);
  const [duplicatingMealId, setDuplicatingMealId] = useState<string | null>(
    null
  );
  const [viewingMeal, setViewingMeal] = useState<
    (Meal & { foods?: MealFood[] }) | null
  >(null);
  const [deletionImpact, setDeletionImpact] =
    useState<MealDeletionImpact | null>(null);
  const [mealToDelete, setMealToDelete] = useState<string | null>(null);
  const isMobile = useIsMobile();
  const platform = isMobile ? 'mobile' : 'desktop';
  const {
    nutrientDisplayPreferences,
    energyUnit,
    convertEnergy,
    showNetCarbs,
  } = usePreferences();
  const { foodServingUnit } = useFoodLoggingPreferences();
  const preferredWeightUnit = preferredMealWeightUnit(foodServingUnit);
  const viewingMealWeightGrams = React.useMemo(
    () =>
      viewingMeal?.foods
        ? calculateMealIngredientsWeightGrams(viewingMeal.foods)
        : 0,
    [viewingMeal]
  );
  const viewingMealEstimatedWeight =
    viewingMealWeightGrams > 0
      ? roundMealWeightForDisplay(
          convertMealWeight(viewingMealWeightGrams, 'g', preferredWeightUnit),
          preferredWeightUnit
        )
      : null;
  const viewingMealTotalServings = viewingMeal?.total_servings ?? 1;
  const viewingMealEstimatedPerServing =
    viewingMealEstimatedWeight !== null && viewingMealTotalServings > 1
      ? roundMealWeightForDisplay(
          viewingMealEstimatedWeight / viewingMealTotalServings,
          preferredWeightUnit
        )
      : null;
  const { data: customNutrients = [] } = useCustomNutrients();

  // Favorites: a star INDICATOR on favorited rows (a dedicated column on desktop,
  // a leading star by the name on mobile); the toggle itself lives in the ⋮ menu.
  const { data: favorites } = useFavoritesQuery();
  const { mutate: toggleFavorite } = useToggleFavoriteMutation();
  const favoriteMealIds = React.useMemo(
    () => new Set((favorites?.favoriteMeals ?? []).map((m) => m.id)),
    [favorites]
  );

  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});

  // Selection uses row indices. Clear it when removing a recipe filter so
  // a delayed preference read cannot move a selection to another meal.
  if (!showRecipeBook && libraryFilter.kind !== 'all') {
    setLibraryFilter({ kind: 'all' });
    setRowSelection({});
  }

  const { data: meals } = useMeals(filter);

  // Every tag on the listed meals, once each (case-insensitive), for the tag
  // filter and as suggestions in the recipe editor.
  const allTags = React.useMemo(() => {
    const byKey = new Map<string, string>();
    for (const meal of meals ?? []) {
      for (const tag of meal.tags ?? []) {
        const key = tag.toLocaleLowerCase();
        if (!byKey.has(key)) byKey.set(key, tag);
      }
    }
    return [...byKey.values()].sort((a, b) => a.localeCompare(b));
  }, [meals]);

  const tagChips = React.useMemo(() => recipeTagChips(meals ?? []), [meals]);
  const libraryChips: { filter: RecipeLibraryFilter; label: string }[] = [
    { filter: { kind: 'all' }, label: t('recipes.filterAll', 'All') },
    {
      filter: { kind: 'quick' },
      label: t('recipes.filterQuick', 'Quick (20 min or less)'),
    },
    {
      filter: { kind: 'highProtein' },
      label: t('recipes.filterHighProtein', 'High protein'),
    },
    ...tagChips.map((tag) => ({
      filter: { kind: 'tag', tag } as RecipeLibraryFilter,
      label: tag,
    })),
  ];

  const filteredMeals = React.useMemo(() => {
    if (!meals) return [];
    const chosen = filterRecipeLibrary(meals, libraryFilter, mealTotals);
    return filterAndSortByTerms(chosen, (meal) => meal.name, searchTerm);
  }, [meals, searchTerm, libraryFilter]);

  const selectedIdsFromTable = React.useMemo(() => {
    const selected = new Set<string>();
    Object.keys(rowSelection).forEach((index) => {
      const meal = filteredMeals[parseInt(index)];
      if (meal && meal.id) selected.add(meal.id);
    });
    return selected;
  }, [rowSelection, filteredMeals]);

  const {
    selectedIds,
    selectAll,
    clearSelection,
    selectedCount,
    isEditMode,
    toggleEditMode,
  } = useBulkSelection(selectedIdsFromTable);

  const [showBulkDeleteDialog, setShowBulkDeleteDialog] = useState(false);

  const getEnergyUnitString = React.useCallback(
    (unit: 'kcal' | 'kJ'): string => {
      return unit === 'kcal'
        ? t('common.kcalUnit', 'kcal')
        : t('common.kJUnit', 'kJ');
    },
    [t]
  );

  const quickInfoPreferences =
    nutrientDisplayPreferences.find(
      (p) => p.view_group === 'quick_info' && p.platform === platform
    ) ||
    nutrientDisplayPreferences.find(
      (p) => p.view_group === 'quick_info' && p.platform === 'desktop'
    );

  const visibleNutrients = React.useMemo(
    () =>
      quickInfoPreferences
        ? quickInfoPreferences.visible_nutrients
        : ['calories', 'protein', 'carbs', 'fat'],
    [quickInfoPreferences]
  );

  const { mutateAsync: deleteMeal } = useDeleteMealMutation();
  const { mutateAsync: updateMeal } = useUpdateMealMutation();
  const queryClient = useQueryClient();
  const invalidateMeals = useMealInvalidation();

  const editableMealIds = (filteredMeals || []).map((m) => m.id!);

  const allSelected =
    editableMealIds.length > 0 && selectedCount === editableMealIds.length;

  const handleBulkDeleteConfirm = async () => {
    try {
      await Promise.all(
        Array.from(selectedIds).map((id) =>
          deleteMeal({ mealId: id, force: true })
        )
      );
    } catch (err) {
      // Error handling is handled by mutation
    } finally {
      clearSelection();
      setRowSelection({});
      setShowBulkDeleteDialog(false);
    }
  };

  const handleCreateNewMeal = () => {
    setIngredientsDirty(false);
    setIngredientsLoaded(true);
    setEditingMealId(undefined);
    setImportedRecipe(null);
    setShowMealBuilderDialog(true);
  };

  // A recipe read from a link, text or photo opens a new meal pre-filled
  // with it; its ingredients are matched to foods in the editor.
  const handleRecipeImported = (recipe: ImportedRecipe) => {
    setIngredientsDirty(false);
    setIngredientsLoaded(true);
    setEditingMealId(undefined);
    setImportedRecipe(recipe);
    setImportKey((key) => key + 1);
    setShowMealBuilderDialog(true);
  };

  const handleEditMeal = React.useCallback((mealId: string) => {
    setIngredientsDirty(false);
    setIngredientsLoaded(false);
    setImportedRecipe(null);
    setEditingMealId(mealId);
    setShowMealBuilderDialog(true);
  }, []);

  // Open the builder in create mode seeded from the source meal. MealBuilder
  // fetches and clones it (name + "(copy)", private), and an undefined mealId
  // routes the save through createMeal, so the original is left untouched.
  const handleDuplicateMeal = React.useCallback((mealId: string) => {
    setDuplicatingMealId(mealId);
    setShowDuplicateDialog(true);
  }, []);

  const handleDeleteMeal = async (mealId: string, force: boolean = false) => {
    try {
      await deleteMeal({ mealId, force });
    } catch (err) {
      error(loggingLevel, 'Failed to delete meal:', err);
    } finally {
      setMealToDelete(null);
      setDeletionImpact(null);
    }
  };

  const openDeleteConfirmation = React.useCallback(
    async (mealId: string) => {
      try {
        const impact = await queryClient.fetchQuery(
          mealDeletionImpactOptions(mealId)
        );
        setDeletionImpact(impact);
        setMealToDelete(mealId);
      } catch (err) {
        error(loggingLevel, 'Failed to get meal deletion impact:', err);
      }
    },
    [queryClient, loggingLevel]
  );

  const handleMealSave = () => {
    setIngredientsDirty(false);
    setIngredientsLoaded(true);
    setShowMealBuilderDialog(false);
    invalidateMeals();
  };

  const handleMealCancel = () => {
    setIngredientsDirty(false);
    setIngredientsLoaded(true);
    setShowMealBuilderDialog(false);
  };

  const handleDuplicateClose = () => {
    setShowDuplicateDialog(false);
    setDuplicatingMealId(null);
  };

  const handleDuplicateSave = () => {
    handleDuplicateClose();
    invalidateMeals();
  };

  const handleViewDetails = React.useCallback(
    async (meal: Meal) => {
      try {
        // Fetch full meal details including foods
        const fullMeal = await queryClient.fetchQuery(mealViewOptions(meal.id));
        setViewingMeal(fullMeal);
      } catch (err) {
        error(loggingLevel, 'Failed to fetch meal details:', err);
      }
    },
    [queryClient, loggingLevel]
  );

  const handleShareMeal = React.useCallback(
    async (mealId: string) => {
      try {
        const mealToUpdate = await queryClient.fetchQuery(
          mealViewOptions(mealId)
        );
        if (!mealToUpdate) {
          throw new Error('Meal not found.');
        }
        const mealPayload: MealPayload = {
          name: mealToUpdate.name,
          description: mealToUpdate.description,
          // Carried through so a share toggle can never strand the note.
          notes: mealToUpdate.notes ?? null,
          is_public: true,
          foods:
            mealToUpdate.foods?.map((food) => ({
              food_id: food.food_id,
              food_name: food.food_name,
              variant_id: food.variant_id,
              quantity: food.quantity,
              unit: food.unit,
              calories: food.calories,
              protein: food.protein,
              carbs: food.carbs,
              fat: food.fat,
              serving_size: food.serving_size,
              serving_unit: food.serving_unit,
            })) || [],
        };
        await updateMeal({ mealId, mealPayload });
      } catch (err) {
        error(loggingLevel, 'Failed to share meal:', err);
      }
    },
    [queryClient, updateMeal, loggingLevel]
  );

  const handleUnshareMeal = React.useCallback(
    async (mealId: string) => {
      try {
        const mealToUpdate = await queryClient.fetchQuery(
          mealViewOptions(mealId)
        );
        if (!mealToUpdate) {
          throw new Error('Meal not found.');
        }
        const mealPayload: MealPayload = {
          name: mealToUpdate.name,
          description: mealToUpdate.description,
          // Carried through so a share toggle can never strand the note.
          notes: mealToUpdate.notes ?? null,
          is_public: false,
          foods:
            mealToUpdate.foods?.map((food) => ({
              food_id: food.food_id,
              food_name: food.food_name,
              variant_id: food.variant_id,
              quantity: food.quantity,
              unit: food.unit,
              calories: food.calories,
              protein: food.protein,
              carbs: food.carbs,
              fat: food.fat,
              serving_size: food.serving_size,
              serving_unit: food.serving_unit,
            })) || [],
        };
        await updateMeal({ mealId, mealPayload });
      } catch (err) {
        error(loggingLevel, 'Failed to unshare meal:', err);
      }
    },
    [queryClient, updateMeal, loggingLevel]
  );

  const columns = React.useMemo<ColumnDef<DataTableFeatures, Meal>[]>(
    () => [
      {
        id: 'select',
        header: ({ table }) => (
          <Checkbox
            checked={table.getIsAllPageRowsSelected()}
            onCheckedChange={(value) =>
              table.toggleAllPageRowsSelected(!!value)
            }
            aria-label={t('common.selectAll', 'Select all')}
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(!!value)}
            aria-label={t('common.selectRow', 'Select row')}
          />
        ),
        enableSorting: false,
        enableHiding: false,
      },
      {
        accessorKey: 'name',
        header: t('mealManagement.name', 'Name'),
        cell: ({ row }) => {
          const meal = row.original;
          const imageSrc = primaryImageOf(meal);
          return (
            <div className="flex items-start gap-2">
              {imageSrc && (
                <img
                  src={imageSrc}
                  alt=""
                  aria-hidden="true"
                  loading="lazy"
                  className="w-10 h-10 flex-shrink-0 object-cover rounded-md"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                />
              )}
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <span className="font-semibold">{meal.name}</span>
                  {showRecipeBook && hasRecipeDetails(meal) && (
                    <Badge variant="outline" className="h-4 px-1 text-[10px]">
                      <ChefHat className="h-2.5 w-2.5 mr-1" />
                      {t('recipes.badge', 'Recipe')}
                    </Badge>
                  )}
                  {meal.is_public && (
                    <Badge variant="secondary" className="h-4 px-1 text-[10px]">
                      <Share2 className="h-2.5 w-2.5 mr-1" />
                      {t('mealManagement.public', 'Public')}
                    </Badge>
                  )}
                </div>
                <span className="text-xs text-muted-foreground truncate max-w-[200px]">
                  {meal.description || t('mealManagement.noDescription')}
                </span>
              </div>
            </div>
          );
        },
      },
      {
        // Indicator-only column (left of the nutrient columns on desktop). The
        // favorite TOGGLE lives in the ⋮ menu; this just shows a gold star.
        id: 'favorite',
        header: () => (
          <span className="sr-only">{t('common.favorite', 'Favorite')}</span>
        ),
        enableSorting: false,
        enableHiding: false,
        meta: { hideOnMobile: true },
        cell: ({ row }) =>
          row.original.id && favoriteMealIds.has(row.original.id) ? (
            <Star
              className="h-4 w-4 fill-current text-yellow-500"
              aria-label={t('common.favorited', 'Favorited')}
            />
          ) : null,
      },
      ...visibleNutrients.map((nutrient) => ({
        id: nutrient,
        header: () => {
          const meta = getNutrientMetadata(nutrient, customNutrients);
          const label =
            nutrient === 'carbs' && showNetCarbs
              ? t('nutrition.netCarbs', 'Net Carbs')
              : t(meta.label, meta.defaultLabel);
          return (
            <div className="flex flex-col">
              <span>{label}</span>
              <span className="text-[10px] font-normal text-muted-foreground">
                (
                {nutrient === 'calories'
                  ? getEnergyUnitString(energyUnit)
                  : meta.unit}
                )
              </span>
            </div>
          );
        },
        accessorFn: (meal: Meal) => {
          let total = 0;
          let totalFiber = 0;
          meal.foods?.forEach((f) => {
            const scale = f.quantity / (f.serving_size || 1);
            let val = 0;
            if (
              nutrient in f &&
              typeof f[nutrient as keyof typeof f] === 'number'
            ) {
              val = f[nutrient as keyof typeof f] as number;
            } else if (f.custom_nutrients && nutrient in f.custom_nutrients) {
              val = Number(f.custom_nutrients[nutrient]) || 0;
            }
            total += val * scale;
            if (nutrient === 'carbs' && showNetCarbs) {
              totalFiber += (Number(f.dietary_fiber) || 0) * scale;
            }
          });
          if (nutrient === 'calories') {
            return Math.round(convertEnergy(total, 'kcal', energyUnit));
          }
          if (nutrient === 'carbs' && showNetCarbs) {
            return toDisplayCarbs(total, totalFiber, 'excluding_fiber');
          }
          return total;
        },
        cell: (info: CellContext<DataTableFeatures, Meal, unknown>) => {
          const meta = getNutrientMetadata(nutrient, customNutrients);
          return (
            <span className={`font-medium ${meta.color}`}>
              {nutrient === 'calories'
                ? (info.getValue() as number)
                : formatNutrientValue(
                    nutrient,
                    info.getValue() as number,
                    customNutrients
                  )}
            </span>
          );
        },
        meta: {
          hideOnMobile: false,
        },
        enableSorting: true,
      })),
      {
        id: 'actions',
        header: t('common.actions', 'Actions'),
        cell: ({ row }) => {
          const meal = row.original;
          return (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="h-8 w-8 p-0">
                  <span className="sr-only">
                    {t('foods.mealManagement.openMenu', 'Open menu')}
                  </span>
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>
                  {t('common.actions', 'Actions')}
                </DropdownMenuLabel>
                <DropdownMenuItem onClick={() => handleViewDetails(meal)}>
                  <Eye className="mr-2 h-4 w-4" />
                  {t('mealManagement.viewMealDetails', 'View Details')}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => handleEditMeal(meal.id!)}>
                  <Edit className="mr-2 h-4 w-4" />
                  {t('mealManagement.editMeal', 'Edit Meal')}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => handleDuplicateMeal(meal.id!)}>
                  <Copy className="mr-2 h-4 w-4" />
                  {t('mealManagement.duplicateMeal', 'Duplicate Meal')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!meal.id}
                  onClick={() =>
                    meal.id &&
                    toggleFavorite({
                      type: 'meal',
                      id: meal.id,
                      isFavorite: favoriteMealIds.has(meal.id),
                    })
                  }
                >
                  <Star
                    className={`mr-2 h-4 w-4 ${
                      meal.id && favoriteMealIds.has(meal.id)
                        ? 'fill-current text-yellow-500'
                        : ''
                    }`}
                  />
                  {meal.id && favoriteMealIds.has(meal.id)
                    ? t(
                        'mealManagement.removeFromFavorites',
                        'Remove from favorites'
                      )
                    : t('mealManagement.addToFavorites', 'Add to favorites')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() =>
                    meal.is_public
                      ? handleUnshareMeal(meal.id!)
                      : handleShareMeal(meal.id!)
                  }
                >
                  {meal.is_public ? (
                    <>
                      <Lock className="mr-2 h-4 w-4" />
                      {t('mealManagement.unshareMeal', 'Make Private')}
                    </>
                  ) : (
                    <>
                      <Share2 className="mr-2 h-4 w-4" />
                      {t('mealManagement.shareMeal', 'Share Public')}
                    </>
                  )}
                </DropdownMenuItem>
                {!isActingOnBehalf &&
                  meal.id &&
                  meal.user_id === activeUserId && (
                    <DropdownMenuItem
                      onClick={() =>
                        setSharingMeal({
                          id: meal.id!,
                          name: meal.name,
                          ownerId: activeUserId,
                        })
                      }
                    >
                      <Send className="mr-2 h-4 w-4" />
                      {t('mealShare.menu', 'Share a copy…')}
                    </DropdownMenuItem>
                  )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onClick={() => openDeleteConfirmation(meal.id!)}
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  {t('mealManagement.deleteMeal', 'Delete Meal')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          );
        },
      },
    ],
    [
      t,
      visibleNutrients,
      energyUnit,
      convertEnergy,
      showNetCarbs,
      handleEditMeal,
      handleDuplicateMeal,
      openDeleteConfirmation,
      handleViewDetails,
      handleUnshareMeal,
      handleShareMeal,
      getEnergyUnitString,
      customNutrients,
      favoriteMealIds,
      showRecipeBook,
      toggleFavorite,
      isActingOnBehalf,
      activeUserId,
    ]
  );

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2 pb-4">
          <CardTitle className="text-xl sm:text-2xl font-bold tracking-tight">
            {t('mealManagement.manageMeals', 'Meal Management')}
          </CardTitle>
          <div className="flex flex-wrap justify-end gap-2">
            {!isActingOnBehalf && activeUserId && (
              <Button variant="outline" onClick={() => setOpenSharedMeal(true)}>
                <Inbox className="mr-2 h-4 w-4" />
                {t('mealShare.open.button', 'Add a shared meal')}
              </Button>
            )}
            {!isActingOnBehalf && activeUserId && (
              <Button
                variant="outline"
                onClick={() => setShowShoppingList(true)}
              >
                <ShoppingCart className="mr-2 h-4 w-4" />
                {t('shoppingList.title', 'Shopping list')}
              </Button>
            )}
            {showRecipeBook && !isActingOnBehalf && activeUserId && (
              <Button
                variant="outline"
                onClick={() => setSourceImportOwner(activeUserId)}
              >
                <Download className="mr-2 h-4 w-4" />
                {t('recipes.import.button', 'Import a recipe')}
              </Button>
            )}
            {!isActingOnBehalf && activeUserId && (
              <Button
                variant="outline"
                onClick={() => setShowRecipeImport(true)}
              >
                {t('recipeImport.title', 'Import Mealie ingredients')}
              </Button>
            )}
            <Button
              variant="outline"
              size={isMobile ? 'icon' : 'default'}
              onClick={toggleEditMode}
              className={`shrink-0 ${
                isEditMode
                  ? 'bg-blue-50 border-blue-200 text-blue-600 dark:bg-blue-900/30 dark:border-blue-800 dark:text-blue-400'
                  : ''
              }`}
              title={
                isEditMode
                  ? t('common.cancel', 'Cancel')
                  : t('common.select', 'Select')
              }
            >
              {isEditMode ? (
                isMobile ? (
                  <X className="w-5 h-5" />
                ) : (
                  t('common.cancel', 'Cancel')
                )
              ) : isMobile ? (
                <CheckSquare className="w-5 h-5" />
              ) : (
                t('common.select', 'Select')
              )}
            </Button>
            <Button
              onClick={handleCreateNewMeal}
              size={isMobile ? 'icon' : 'default'}
              className="shrink-0"
              title={t('mealManagement.createNewMeal', 'Create New Meal')}
            >
              <Plus className={isMobile ? 'h-5 w-5' : 'mr-2 h-4 w-4'} />
              {!isMobile && (
                <span>
                  {t('mealManagement.createNewMeal', 'Create New Meal')}
                </span>
              )}
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-4 mb-4">
            <Input
              placeholder={t(
                'mealManagement.searchMealsPlaceholder',
                'Search meals...'
              )}
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                clearSelection();
                setRowSelection({});
              }}
              className="flex-1 min-w-[200px]"
            />
            <div className="flex items-center gap-2">
              <Filter className="h-4 w-4 text-gray-500" />
              <Select
                value={filter}
                onValueChange={(value: MealFilter) => {
                  setFilter(value);
                  clearSelection();
                  setRowSelection({});
                }}
              >
                <SelectTrigger className="w-32">
                  <SelectValue placeholder={t('mealManagement.all', 'All')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    {t('mealManagement.all', 'All')}
                  </SelectItem>
                  <SelectItem value="mine">
                    {t('mealManagement.myMeals', 'My Meals')}
                  </SelectItem>
                  <SelectItem value="family">
                    {t('mealManagement.family', 'Family')}
                  </SelectItem>
                  <SelectItem value="public">
                    {t('mealManagement.public', 'Public')}
                  </SelectItem>
                  <SelectItem value="needs-review">
                    {t('mealManagement.needsReview', 'Needs Review')}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            {showRecipeBook && meals && meals.length > 0 ? (
              <div
                className="flex w-full flex-wrap gap-2"
                role="group"
                aria-label={t('recipes.filterLabel', 'Filter recipes')}
              >
                {libraryChips.map((chip) => {
                  const key = chipKey(chip.filter);
                  const selected = key === chipKey(libraryFilter);
                  return (
                    <Button
                      key={key}
                      type="button"
                      size="sm"
                      variant={selected ? 'default' : 'outline'}
                      className="rounded-full"
                      aria-pressed={selected}
                      onClick={() => {
                        setLibraryFilter(chip.filter);
                        clearSelection();
                        setRowSelection({});
                      }}
                    >
                      {chip.label}
                    </Button>
                  );
                })}
              </div>
            ) : null}
          </div>

          {filteredMeals.length === 0 ? (
            <p className="text-center text-muted-foreground">
              {t('mealManagement.noMealsFound', 'No meals found. Create one!')}
            </p>
          ) : (
            <DataTable
              titleColumnId="name"
              onRowDoubleClick={handleViewDetails}
              rowSelection={rowSelection}
              onRowSelectionChange={setRowSelection}
              columns={
                isEditMode ? columns : columns.filter((c) => c.id !== 'select')
              }
              data={filteredMeals}
            />
          )}
        </CardContent>
      </Card>

      {!isActingOnBehalf && activeUserId && (
        <React.Suspense fallback={null}>
          {sharingMeal && sharingMeal.ownerId === activeUserId && (
            <ShareMealCopyDialog
              key={activeUserId}
              meal={sharingMeal}
              onOpenChange={(open) => {
                if (!open) setSharingMeal(null);
              }}
            />
          )}
          {(openSharedMeal || sharedMealCode !== undefined) && (
            <OpenSharedMealDialog
              key={activeUserId}
              open
              initialCode={sharedMealCode ?? ''}
              onOpenChange={(open) => {
                if (!open) closeSharedMeal();
              }}
              onAdded={(mealId) => {
                closeSharedMeal();
                handleEditMeal(mealId);
              }}
            />
          )}
        </React.Suspense>
      )}

      {(showRecipeImport || initialRecipe) &&
        !isActingOnBehalf &&
        activeUserId && (
          <React.Suspense fallback={null}>
            <RecipeImportDialog
              key={activeUserId}
              open
              initialRecipe={initialRecipe}
              onOpenChange={(open) => {
                if (!open) closeRecipeImport();
              }}
              onOpenMeal={(mealId) => {
                closeRecipeImport();
                handleEditMeal(mealId);
              }}
            />
          </React.Suspense>
        )}

      <BulkActionToolbar
        selectedCount={selectedCount}
        totalCount={editableMealIds.length}
        allSelected={allSelected}
        onClear={() => {
          clearSelection();
          setRowSelection({});
        }}
        onDelete={() => setShowBulkDeleteDialog(true)}
        onSelectAll={(checked) => {
          if (checked) {
            selectAll(editableMealIds);
            const newSelection: RowSelectionState = {};
            filteredMeals.forEach((meal, index) => {
              if (meal.id) newSelection[index] = true;
            });
            setRowSelection(newSelection);
          } else {
            clearSelection();
            setRowSelection({});
          }
        }}
      />

      <BulkDeleteDialog
        isOpen={showBulkDeleteDialog}
        onOpenChange={setShowBulkDeleteDialog}
        selectedCount={selectedCount}
        entityName={t('mealManagement.meals', 'meals')}
        onConfirm={handleBulkDeleteConfirm}
      />
      <Dialog
        open={showMealBuilderDialog}
        onOpenChange={setShowMealBuilderDialog}
      >
        <DialogContent
          requireConfirmation
          className="max-w-4xl max-h-[90vh] overflow-y-auto"
        >
          <DialogHeader>
            <DialogTitle>
              {editingMealId
                ? t('mealManagement.editMealDialogTitle', 'Edit Meal')
                : t(
                    'mealManagement.createNewMealDialogTitle',
                    'Create New Meal'
                  )}
            </DialogTitle>
            <DialogDescription>
              {editingMealId
                ? t(
                    'mealManagement.editMealDialogDescription',
                    'Edit the details of your meal.'
                  )
                : t(
                    'mealManagement.createNewMealDialogDescription',
                    'Create a new meal by adding foods.'
                  )}
            </DialogDescription>
          </DialogHeader>
          {editingMealId && !isActingOnBehalf && (
            <RecipeImportSourcePanel
              mealId={editingMealId}
              ingredientsDirty={ingredientsDirty}
              ingredientsLoaded={ingredientsLoaded}
            />
          )}
          <MealBuilder
            key={importedRecipe ? `import-${importKey}` : 'builder'}
            mealId={editingMealId}
            importedRecipe={importedRecipe ?? undefined}
            onIngredientsDirtyChange={setIngredientsDirty}
            onIngredientsLoadedChange={setIngredientsLoaded}
            onSave={handleMealSave}
            onCancel={handleMealCancel}
            showRecipeBook={showRecipeBook}
            recipeTagSuggestions={allTags}
          />
        </DialogContent>
      </Dialog>

      <ShoppingListDialog
        open={showShoppingList}
        onOpenChange={setShowShoppingList}
      />

      {sourceImportOwner && (
        <RecipeSourceImportDialog
          open
          paused={!showRecipeBook}
          onOpenChange={(open) => {
            if (!open) setSourceImportOwner(null);
          }}
          onImported={handleRecipeImported}
        />
      )}

      {/* Duplicate Meal Dialog */}
      <Dialog
        open={showDuplicateDialog}
        onOpenChange={(open) => {
          if (!open) handleDuplicateClose();
        }}
      >
        <DialogContent
          requireConfirmation
          className="max-w-4xl max-h-[90vh] overflow-y-auto"
        >
          <DialogHeader>
            <DialogTitle>
              {t('mealManagement.duplicateMealDialogTitle', 'Duplicate Meal')}
            </DialogTitle>
            <DialogDescription>
              {t(
                'mealManagement.duplicateMealDialogDescription',
                'Adjust the details and save this as a new meal. The original is not changed.'
              )}
            </DialogDescription>
          </DialogHeader>
          {duplicatingMealId && (
            <MealBuilder
              key={duplicatingMealId}
              duplicateFromMealId={duplicatingMealId}
              onSave={handleDuplicateSave}
              onCancel={handleDuplicateClose}
              showRecipeBook={showRecipeBook}
              recipeTagSuggestions={allTags}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* View Meal Details Dialog */}
      <Dialog
        open={!!viewingMeal}
        onOpenChange={(isOpen) => !isOpen && setViewingMeal(null)}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{viewingMeal?.name}</DialogTitle>
            <DialogDescription>
              {viewingMeal?.description ||
                t(
                  'mealManagement.noDescriptionProvided',
                  'No description provided.'
                )}
            </DialogDescription>
          </DialogHeader>
          <div>
            <h4 className="font-semibold mb-2">
              {t('mealManagement.foodsInThisMeal', 'Foods in this Meal:')}
            </h4>
            {viewingMeal?.foods && viewingMeal.foods.length > 0 ? (
              <ul className="list-disc pl-5 space-y-1">
                {viewingMeal.foods.map((food, index) => (
                  <li key={index}>
                    {formatQuantityUnit(t, food.quantity, food.unit)} -{' '}
                    <span>{food.food_name}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">
                {t(
                  'mealManagement.noFoodsAddedToMealYet',
                  'No foods have been added to this meal yet.'
                )}
              </p>
            )}
            {viewingMealEstimatedWeight !== null ? (
              <p className="text-xs text-muted-foreground mt-2">
                {viewingMealEstimatedPerServing !== null
                  ? t('mealBuilder.estimatedWeightPerServing', {
                      total: viewingMealEstimatedWeight,
                      perServing: viewingMealEstimatedPerServing,
                      unit: preferredWeightUnit,
                      defaultValue:
                        'Estimated weight: ~{{total}} {{unit}} total · ~{{perServing}} {{unit}} / serving',
                    })
                  : t('mealBuilder.estimatedWeightTotal', {
                      total: viewingMealEstimatedWeight,
                      unit: preferredWeightUnit,
                      defaultValue:
                        'Estimated weight: ~{{total}} {{unit}} total',
                    })}
              </p>
            ) : null}
          </div>

          {showRecipeBook && viewingMeal ? (
            <RecipeDetailsView
              meal={viewingMeal}
              images={usableFoodImages(viewingMeal.images)}
            />
          ) : null}

          {viewingMeal?.id ? (
            <div className="flex flex-wrap gap-2">
              <AddMealToPlanButton meal={viewingMeal} />
              {!isActingOnBehalf && (viewingMeal.foods?.length ?? 0) > 0 ? (
                <AddMealToShoppingListButton mealId={viewingMeal.id} />
              ) : null}
            </div>
          ) : null}

          {viewingMeal?.id && !isActingOnBehalf && (
            <RecipeImportSourcePanel mealId={viewingMeal.id} />
          )}

          {/* After the ingredient list: the foods are what this dialog is
              opened to check, and a full recipe above them pushes them down. */}
          {viewingMeal?.notes ? (
            <div className="rounded-md border bg-muted/40 px-3 py-2">
              <h4 className="font-semibold mb-1 text-sm">
                {t('mealManagement.notes', 'Notes')}
              </h4>
              <MarkdownView images={usableFoodImages(viewingMeal.images)}>
                {viewingMeal.notes}
              </MarkdownView>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog
        open={!!mealToDelete}
        onOpenChange={(isOpen) => {
          if (!isOpen) {
            setMealToDelete(null);
            setDeletionImpact(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t('mealManagement.deleteMealDialogTitle', 'Delete Meal')}
            </DialogTitle>
          </DialogHeader>
          {deletionImpact && (
            <div>
              {deletionImpact.usedByOtherUsers ? (
                <p>
                  {t(
                    'mealManagement.usedByOtherUsersWarning',
                    'This meal is used in meal plans by other users. You can only hide it, which will prevent it from being used in the future.'
                  )}
                </p>
              ) : deletionImpact.usedByCurrentUser ? (
                <p>
                  {t(
                    'mealManagement.usedByCurrentUserWarning',
                    'This meal is used in your meal plans. Deleting it will remove it from those plans.'
                  )}
                </p>
              ) : (
                <p>
                  {t(
                    'mealManagement.confirmPermanentDelete',
                    'Are you sure you want to permanently delete this meal?'
                  )}
                </p>
              )}
            </div>
          )}
          <div className="flex justify-end space-x-2 mt-4">
            <Button
              variant="outline"
              onClick={() => {
                setMealToDelete(null);
                setDeletionImpact(null);
              }}
            >
              {t('common.cancel', 'Cancel')}
            </Button>
            {deletionImpact?.usedByOtherUsers ? (
              <Button
                variant="destructive"
                onClick={() => handleDeleteMeal(mealToDelete!)}
              >
                {t('mealManagement.hide', 'Hide')}
              </Button>
            ) : (
              <Button
                variant="destructive"
                onClick={() =>
                  handleDeleteMeal(
                    mealToDelete!,
                    deletionImpact?.usedByCurrentUser
                  )
                }
              >
                {t('mealManagement.delete', 'Delete')}
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
};

export default MealManagement;
