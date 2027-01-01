import { useTranslation } from 'react-i18next';
import { toDisplayCarbs } from '@workspace/shared';
import { useOnChange } from '@/hooks/useOnChange';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Search,
  Plus,
  Filter,
  CheckSquare,
  X,
  Share2,
  Lock,
  Eye,
  MoreHorizontal,
  Edit,
  Copy,
  Trash2,
  Star,
  Globe2,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from '@/components/ui/dropdown-menu';
import FoodUnitSelector from '@/components/FoodUnitSelector';
import FoodSourceCredit from '@/components/FoodSourceCredit';
import MealManagement from './MealManagement';
import { MealPlanSection } from '@/components/mealPlanner/MealPlanSection';
import CustomFoodForm from '@/components/FoodSearch/CustomFoodForm';
import { Meal, MealFilter } from '@/types/meal';
import { useFoodDatabaseManager } from '@/hooks/Foods/useFoodDatabaseManager';
import DeleteFoodDialog, { PendingDeletion } from './DeleteFoodDialog';
import FoodSearchDialog from '@/components/FoodSearch/FoodSearchDialog';
import { FoodUnitsLine } from '@/components/FoodUnitsLine';
import AllergenBadges from '@/components/AllergenBadges';
import FoodHealthBadges from '@/components/FoodHealthBadges';
import {
  useFavoritesQuery,
  useToggleFavoriteMutation,
} from '@/hooks/Foods/useFavorites';

import { useBulkSelection } from '@/hooks/useBulkSelection';
import BulkActionToolbar from '@/components/BulkActionToolbar';
import BulkDeleteDialog from '@/components/BulkDeleteDialog';
import BulkFoodSyncDialog from '@/components/BulkFoodSyncDialog';
import { DataTable } from '@/components/ui/DataTable';
import {
  ColumnDef,
  RowSelectionState,
  CellContext,
} from '@tanstack/react-table';
import { type DataTableFeatures } from '@/components/ui/dataTableFeatures';
import { Checkbox } from '@/components/ui/checkbox';
import {
  getNutrientMetadata,
  formatNutrientValue,
} from '@/utils/nutrientUtils';
import { Badge } from '@/components/ui/badge';
import type { Food, FoodVariant } from '@/types/food';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';
import { useCallback, useMemo, useState } from 'react';
import { useCustomNutrients } from '@/hooks/Foods/useCustomNutrients';
import { formatServingLabel } from '@/utils/foodServing';
import { usableFoodImages } from '@/utils/foodImages';
import { MarkdownView } from '@/components/ui/MarkdownView';
import { useImageLightbox } from '@/hooks/Foods/useImageLightbox';
import ImageLightbox from '@/components/ImageLightbox';
import { useOpenFoodFactsContributionAvailability } from '@/hooks/Foods/useOpenFoodFactsContribution';
import { isOpenFoodFactsContributionCandidate } from '@/utils/openFoodFactsContribution';
import OpenFoodFactsContributionDialog from './OpenFoodFactsContributionDialog';
import {
  FOOD_PROVIDER_TYPES,
  getProviderDisplayName,
} from '@/utils/foodProviderLabels';
import { usePreferences } from '@/contexts/PreferencesContext';
import { getEnergyUnitString } from '@/utils/nutritionCalculations';

const FoodDatabaseManager = () => {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const [viewingFood, setViewingFood] = useState<Food | null>(null);
  const [contributionFood, setContributionFood] = useState<Food | null>(null);
  const { available: contributionsAvailable, userId: contributionUserId } =
    useOpenFoodFactsContributionAvailability();
  const { data: customNutrients = [] } = useCustomNutrients();

  // Favorites: a star INDICATOR on favorited rows (a dedicated column on desktop,
  // a leading star by the name on mobile); the toggle itself lives in the ⋮ menu.
  const { data: favorites } = useFavoritesQuery();
  const { mutate: toggleFavorite } = useToggleFavoriteMutation();
  const favoriteFoodIds = useMemo(
    () => new Set((favorites?.favoriteFoods ?? []).map((f) => f.id)),
    [favorites]
  );

  const {
    user,
    isAuthenticated,
    visibleNutrients,
    searchTerm,
    setSearchTerm,
    itemsPerPage,
    currentPage,
    foodFilter,
    setFoodFilter,
    providerFilter,
    setProviderFilter,
    sortOrder,
    setSortOrder,
    foodData,
    loading,
    totalPages,
    pendingDeletion,
    handleConfirmDelete,
    handleCancelDelete,
    showFoodSearchDialog,
    setShowFoodSearchDialog,
    showEditDialog,
    setShowEditDialog,
    editingFood,
    showFoodUnitSelectorDialog,
    setShowFoodUnitSelectorDialog,
    handleFoodSelected,
    foodToAddToMeal,
    togglePublicSharing,
    canEdit,
    handlePageChange,
    handleEdit,
    handleDuplicate,
    handleDuplicateComplete,
    showDuplicateDialog,
    duplicatingFood,
    isDuplicating,
    handleSaveComplete,
    handleAddFoodToMeal,
    handleDeleteRequest,
    deleteFood,
    mealTypes,
  } = useFoodDatabaseManager();
  // Foods are stored in kcal; the calories column follows the energy unit.
  const { energyUnit, convertEnergy, showNetCarbs } = usePreferences();

  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  // Keep the food records selected on earlier pages so bulk actions (which use
  // IDs from rowSelection) still know their names and provider metadata.
  const [selectedFoodsCache, setSelectedFoodsCache] = useState<
    Record<string, Food>
  >({});

  // Sync rowSelection with useBulkSelection
  // Since we use getRowId={(row) => row.id}, rowSelection keys are food IDs.
  const selectedIdsFromTable = useMemo(() => {
    return new Set<string>(Object.keys(rowSelection));
  }, [rowSelection]);

  const {
    selectedIds,
    selectAll,
    clearSelection,
    selectedCount,
    isEditMode,
    toggleEditMode,
  } = useBulkSelection(selectedIdsFromTable);

  // Clear table selection when exiting edit mode
  useOnChange([isEditMode], () => {
    if (!isEditMode) {
      setRowSelection({});
      setSelectedFoodsCache({});
    }
  });

  const [showBulkDeleteDialog, setShowBulkDeleteDialog] = useState(false);
  const [showBulkSyncDialog, setShowBulkSyncDialog] = useState(false);

  const applyRowSelection = useCallback(
    (
      updater:
        RowSelectionState | ((old: RowSelectionState) => RowSelectionState)
    ) => {
      const next =
        typeof updater === 'function' ? updater(rowSelection) : updater;
      setRowSelection(next);
      const pageFoods = foodData?.foods ?? [];
      setSelectedFoodsCache((previous) => {
        const updated: Record<string, Food> = {};
        let changed = false;
        for (const food of pageFoods) {
          if (next[food.id]) {
            updated[food.id] = food;
            if (previous[food.id] !== food) changed = true;
          }
        }
        for (const [id, food] of Object.entries(previous)) {
          if (!next[id] || id in updated) continue;
          updated[id] = food;
        }
        return changed ? updated : previous;
      });
    },
    [foodData?.foods, rowSelection]
  );

  const clearRowSelection = useCallback(() => {
    setRowSelection({});
    setSelectedFoodsCache({});
  }, []);

  // Only remove the foods that entered the job when it starts, so selections
  // made later (while the job runs) are preserved until the job finishes.
  const handleSyncStarted = useCallback((foodIds: string[]) => {
    if (foodIds.length === 0) return;
    const completed = new Set(foodIds);
    setRowSelection((previous) => {
      const next = { ...previous };
      let changed = false;
      for (const id of completed) {
        if (next[id]) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : previous;
    });
    setSelectedFoodsCache((previous) => {
      const next = { ...previous };
      let changed = false;
      for (const id of completed) {
        if (id in next) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : previous;
    });
  }, []);

  const selectedSyncFoods = useMemo(() => {
    return Array.from(selectedIds).flatMap((id) => {
      const food = selectedFoodsCache[id];
      return food &&
        canEdit(food) &&
        food.user_id === user?.id &&
        Boolean(food.provider_type) &&
        Boolean(food.provider_external_id)
        ? [food]
        : [];
    });
  }, [canEdit, selectedFoodsCache, selectedIds, user?.id]);

  const editableFoodIds = useMemo(() => {
    return foodData?.foods.filter((f) => canEdit(f)).map((f) => f.id) || [];
  }, [foodData, canEdit]);

  const allSelected =
    editableFoodIds.length > 0 && selectedCount === editableFoodIds.length;

  const handleBulkDeleteConfirm = async () => {
    try {
      await Promise.all(
        // 'delete', never 'delete_with_history': a bulk tidy-up of the library
        // must not quietly destroy logged entries. This used to force-delete
        // every selected food with no warning at all.
        Array.from(selectedIds).map((id) =>
          deleteFood({ foodId: id, mode: 'delete' })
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

  const getFoodSourceBadge = useCallback(
    (food: Food) => {
      if (!food.user_id) {
        return (
          <Badge variant="outline" className="text-xs w-fit">
            {t('foodDatabaseManager.system', 'System')}
          </Badge>
        );
      }
      if (food.user_id === user?.id) {
        if (!food.shared_with_public) {
          return (
            <Badge variant="secondary" className="text-xs w-fit">
              {t('foodDatabaseManager.private', 'Private')}
            </Badge>
          );
        }
        return null;
      }
      return (
        <Badge
          variant="outline"
          className="text-xs w-fit bg-blue-50 text-blue-700"
        >
          {t('foodDatabaseManager.family', 'Family')}
        </Badge>
      );
    },
    [user?.id, t]
  );

  // One viewer for the whole table; the clicked row supplies its own images.
  const { lightboxProps, openLightbox } = useImageLightbox();

  const columns = useMemo<ColumnDef<DataTableFeatures, Food>[]>(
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
            disabled={!canEdit(row.original)}
          />
        ),
        enableSorting: false,
        enableHiding: false,
      },
      {
        accessorKey: 'name',
        id: 'name',
        header: t('foodDatabaseManager.name', 'Name'),
        enableSorting: true,
        cell: ({ row }) => {
          const food = row.original;
          const foodImages = usableFoodImages(food.images);
          const imageSrc = foodImages[0] ?? null;
          return (
            <div className="flex items-start gap-2 min-w-[150px]">
              {imageSrc && (
                <button
                  type="button"
                  className="flex-shrink-0 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  onClick={() => openLightbox(foodImages, 0, food.name)}
                  aria-label={t('food.viewImages', 'View images')}
                >
                  <img
                    src={imageSrc}
                    alt=""
                    aria-hidden="true"
                    loading="lazy"
                    className="w-10 h-10 object-cover rounded-md cursor-zoom-in"
                    onError={(e) => {
                      // A dead provider link shouldn't leave a broken-image icon.
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                </button>
              )}
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-gray-900 dark:text-gray-100">
                    {food.name}
                  </span>
                  {food.brand && (
                    <Badge
                      variant="secondary"
                      className="text-[10px] h-5 px-1.5 font-black uppercase tracking-tight bg-blue-100/50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 border border-blue-200/50"
                    >
                      {food.brand}
                    </Badge>
                  )}
                  {getFoodSourceBadge(food)}
                  {food.shared_with_public && (
                    <Badge
                      variant="outline"
                      className="text-[10px] bg-green-50 text-green-700 h-5 px-1.5 font-bold"
                    >
                      <Share2 className="h-2.5 w-2.5 mr-1" />
                      {t('foodDatabaseManager.public', 'Public')}
                    </Badge>
                  )}
                </div>
                <span className="text-[10px] text-gray-500">
                  {food.default_variant
                    ? t('foodDatabaseManager.perServing', {
                        servingSize: formatServingLabel(food.default_variant),
                        servingUnit: '',
                        defaultValue: `Per ${formatServingLabel(food.default_variant)}`,
                      })
                    : t('foodDatabaseManager.perServing', {
                        servingSize: 0,
                        servingUnit: '',
                        defaultValue: 'Per 0',
                      })}
                </span>
                <FoodUnitsLine food={food} compact />
                <AllergenBadges
                  allergens={food.default_variant?.allergens}
                  traces={food.default_variant?.traces}
                />
                <FoodHealthBadges healthScore={food.health_score} />
                <FoodSourceCredit providerType={food.provider_type} />
              </div>
            </div>
          );
        },
      },
      {
        // Indicator-only column (left of Calories on desktop). The favorite
        // TOGGLE lives in the ⋮ menu; this just shows a gold star when starred.
        id: 'favorite',
        header: () => (
          <span className="sr-only">{t('common.favorite', 'Favorite')}</span>
        ),
        enableSorting: false,
        enableHiding: false,
        meta: { hideOnMobile: true },
        cell: ({ row }) =>
          favoriteFoodIds.has(row.original.id) ? (
            <Star
              className="h-4 w-4 fill-current text-yellow-500"
              aria-label={t('common.favorited', 'Favorited')}
            />
          ) : null,
      },
      ...visibleNutrients.map((nutrient) => {
        const meta = getNutrientMetadata(nutrient, customNutrients);
        const isCustom = meta.group === 'custom';

        return {
          id: nutrient,
          header: () => (
            <div className="flex flex-col text-center">
              <span>
                {nutrient === 'carbs' && showNetCarbs
                  ? t('nutrition.netCarbs', 'Net Carbs')
                  : t(meta.label, meta.defaultLabel)}
              </span>
              <span className="text-[10px] font-normal text-muted-foreground">
                (
                {nutrient === 'calories'
                  ? getEnergyUnitString(energyUnit)
                  : meta.unit}
                )
              </span>
            </div>
          ),
          accessorFn: (row: Food) => {
            if (isCustom) {
              return row.default_variant?.custom_nutrients?.[nutrient] || 0;
            }
            const rawVal =
              (row.default_variant?.[
                nutrient as keyof FoodVariant
              ] as number) || 0;
            if (nutrient === 'carbs' && showNetCarbs) {
              return toDisplayCarbs(
                rawVal,
                row.default_variant?.dietary_fiber ?? 0,
                'excluding_fiber'
              );
            }
            return rawVal;
          },
          cell: (info: CellContext<DataTableFeatures, Food, unknown>) => (
            <div className="text-center">
              <span className={`font-medium ${meta.color}`}>
                {nutrient === 'calories'
                  ? Math.round(
                      convertEnergy(
                        info.getValue() as number,
                        'kcal',
                        energyUnit
                      )
                    )
                  : formatNutrientValue(
                      nutrient,
                      info.getValue() as number,
                      customNutrients
                    )}
              </span>
            </div>
          ),
          meta: {
            hideOnMobile: false,
          },
          // Sorting is disabled for dietary_fiber and custom nutrients as requested
          enableSorting: !isCustom && nutrient !== 'dietary_fiber',
        };
      }),
      {
        id: 'actions',
        header: t('common.actions', 'Actions'),
        cell: ({ row }) => {
          const food = row.original;
          const isEditable = canEdit(food);
          return (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="h-8 w-8 p-0">
                  <span className="sr-only">
                    {t('foods.openMenu', 'Open menu')}
                  </span>
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>
                  {t('common.actions', 'Actions')}
                </DropdownMenuLabel>
                <DropdownMenuItem onClick={() => setViewingFood(food)}>
                  <Eye className="mr-2 h-4 w-4" />
                  {t('common.view', 'View details')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!isEditable}
                  onClick={() => handleEdit(food)}
                >
                  <Edit className="mr-2 h-4 w-4" />
                  {t('foodDatabaseManager.editFood', 'Edit food')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={isDuplicating}
                  onClick={() => handleDuplicate(food)}
                >
                  <Copy className="mr-2 h-4 w-4" />
                  {t('foodDatabaseManager.duplicateFood', 'Duplicate food')}
                </DropdownMenuItem>
                {contributionsAvailable &&
                  isOpenFoodFactsContributionCandidate(
                    food,
                    contributionUserId
                  ) && (
                    <DropdownMenuItem onClick={() => setContributionFood(food)}>
                      <Globe2 className="mr-2 h-4 w-4" />
                      {t(
                        'openFoodFactsContribution.title',
                        'Contribute to Open Food Facts'
                      )}
                    </DropdownMenuItem>
                  )}
                <DropdownMenuItem
                  onClick={() =>
                    toggleFavorite({
                      type: 'food',
                      id: food.id,
                      isFavorite: favoriteFoodIds.has(food.id),
                    })
                  }
                >
                  <Star
                    className={`mr-2 h-4 w-4 ${
                      favoriteFoodIds.has(food.id)
                        ? 'fill-current text-yellow-500'
                        : ''
                    }`}
                  />
                  {favoriteFoodIds.has(food.id)
                    ? t(
                        'foodDatabaseManager.removeFromFavorites',
                        'Remove from favorites'
                      )
                    : t(
                        'foodDatabaseManager.addToFavorites',
                        'Add to favorites'
                      )}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!isEditable}
                  onClick={() =>
                    togglePublicSharing({
                      foodId: food.id,
                      currentState: food.shared_with_public || false,
                    })
                  }
                >
                  {food.shared_with_public ? (
                    <>
                      <Lock className="mr-2 h-4 w-4" />
                      {t('foodDatabaseManager.makePrivate', 'Make private')}
                    </>
                  ) : (
                    <>
                      <Share2 className="mr-2 h-4 w-4" />
                      {t(
                        'foodDatabaseManager.shareWithPublic',
                        'Share with public'
                      )}
                    </>
                  )}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  disabled={!isEditable}
                  className="text-destructive focus:text-destructive"
                  onClick={() => handleDeleteRequest(food)}
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  {t('foodDatabaseManager.deleteFood', 'Delete food')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          );
        },
      },
    ],
    [
      visibleNutrients,
      energyUnit,
      convertEnergy,
      showNetCarbs,
      t,
      canEdit,
      handleEdit,
      handleDuplicate,
      isDuplicating,
      handleDeleteRequest,
      togglePublicSharing,
      getFoodSourceBadge,
      customNutrients,
      favoriteFoodIds,
      toggleFavorite,
      openLightbox,
      contributionsAvailable,
      contributionUserId,
    ]
  );

  const displayColumns = useMemo(
    () => (isEditMode ? columns : columns.filter((c) => c.id !== 'select')),
    [isEditMode, columns]
  );

  if (!isAuthenticated) {
    return (
      <div>
        {t('foodDatabaseManager.pleaseSignInToManageFoodDatabase', '...')}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Food Database Section */}
      <Card>
        <CardHeader className="pb-4">
          <CardTitle className="text-xl sm:text-2xl font-bold tracking-tight">
            {t('foodDatabaseManager.foodDatabase', 'Food Database')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {/* Controls */}
          <div className="flex flex-col gap-4 mb-4">
            <div className="flex flex-row flex-wrap items-center gap-4">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="absolute left-3 top-3 h-4 w-4 text-gray-400" />
                <Input
                  placeholder={t(
                    'foodDatabaseManager.searchFoodsPlaceholder',
                    'Search foods...'
                  )}
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="pl-10"
                />
              </div>

              {/* Filter dropdown */}
              <div className="flex items-center gap-2 whitespace-nowrap">
                <Filter className="h-4 w-4 text-gray-500" />
                <Select
                  value={foodFilter}
                  onValueChange={(value: MealFilter) => {
                    setFoodFilter(value);
                    clearSelection();
                    setRowSelection({});
                  }}
                >
                  <SelectTrigger className="w-32">
                    <SelectValue
                      placeholder={t('foodDatabaseManager.all', 'All')}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">
                      {t('foodDatabaseManager.all', 'All')}
                    </SelectItem>
                    <SelectItem value="mine">
                      {t('foodDatabaseManager.myFoods', 'My Foods')}
                    </SelectItem>
                    <SelectItem value="family">
                      {t('foodDatabaseManager.family', 'Family')}
                    </SelectItem>
                    <SelectItem value="public">
                      {t('foodDatabaseManager.public', 'Public')}
                    </SelectItem>
                    <SelectItem value="needs-review">
                      {t('foodDatabaseManager.needsReview', 'Needs Review')}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Data source dropdown */}
              <div className="flex items-center gap-2 whitespace-nowrap">
                <Select
                  value={providerFilter}
                  onValueChange={(value) => {
                    setProviderFilter(value);
                    clearSelection();
                    setRowSelection({});
                  }}
                >
                  <SelectTrigger
                    className="w-44"
                    aria-label={t('common.source', 'Data source')}
                  >
                    <SelectValue
                      placeholder={t('common.source', 'Data source')}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">
                      {t('foodDatabaseManager.all', 'All')}
                    </SelectItem>
                    {FOOD_PROVIDER_TYPES.map((providerType) => (
                      <SelectItem key={providerType} value={providerType}>
                        {getProviderDisplayName(providerType)}
                      </SelectItem>
                    ))}
                    <SelectItem value="manual">
                      {t('foodDatabaseManager.manual', 'Manual')}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex gap-2 shrink-0 ml-auto">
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
                  size={isMobile ? 'icon' : 'default'}
                  onClick={() => setShowFoodSearchDialog(true)}
                  className="shrink-0"
                  title={t('foodDatabaseManager.addNewFood', 'Add New Food')}
                >
                  <Plus className={isMobile ? 'w-5 h-5' : 'w-4 h-4 mr-2'} />
                  {!isMobile && (
                    <span>
                      {t('foodDatabaseManager.addNewFood', 'Add New Food')}
                    </span>
                  )}
                </Button>
              </div>
            </div>
          </div>

          <DataTable
            titleColumnId="name"
            getRowId={(row) => row.id}
            onRowDoubleClick={(food) => {
              if (isEditMode) return;
              if (canEdit(food)) {
                handleEdit(food);
              } else {
                // Rows the user can't edit (public/family foods) open the
                // read-only view panel instead.
                setViewingFood(food);
              }
            }}
            onSortingChange={(sorting) => {
              if (sorting.length > 0) {
                const sort = sorting[0];
                if (sort) {
                  setSortOrder(`${sort.id}:${sort.desc ? 'desc' : 'asc'}`);
                }
              } else {
                setSortOrder('name:asc');
              }
            }}
            manualSorting
            rowSelection={rowSelection}
            onRowSelectionChange={applyRowSelection}
            pagination={{
              pageIndex: currentPage - 1,
              pageSize: itemsPerPage,
            }}
            sorting={[
              {
                id: sortOrder.split(':')[0] || 'name',
                desc: sortOrder.split(':')[1] === 'desc',
              },
            ]}
            columns={displayColumns}
            data={foodData?.foods || []}
            isLoading={loading}
            manualPagination
            pageCount={totalPages}
            onPaginationChange={(pageIndex, pageSize) => {
              handlePageChange(pageIndex + 1, pageSize);
            }}
          />
        </CardContent>
      </Card>

      <BulkActionToolbar
        selectedCount={selectedCount}
        totalCount={editableFoodIds.length}
        allSelected={allSelected}
        onClear={() => {
          clearSelection();
          clearRowSelection();
        }}
        onDelete={() => setShowBulkDeleteDialog(true)}
        onSync={() => setShowBulkSyncDialog(true)}
        syncDisabled={selectedSyncFoods.length === 0}
        onSelectAll={(checked) => {
          if (checked) {
            selectAll(editableFoodIds);
            // Sync with table
            const newSelection: RowSelectionState = {};
            foodData?.foods.forEach((food) => {
              if (canEdit(food)) newSelection[food.id] = true;
            });
            applyRowSelection(newSelection);
          } else {
            clearSelection();
            clearRowSelection();
          }
        }}
      />

      <BulkDeleteDialog
        isOpen={showBulkDeleteDialog}
        onOpenChange={setShowBulkDeleteDialog}
        selectedCount={selectedCount}
        entityName={t('foodDatabaseManager.foods', 'foods')}
        description={t('foodDatabaseManager.bulkDeleteDescription', {
          count: selectedCount,
          selectedCount,
          defaultValue: `Remove these ${selectedCount} foods from your library and from any meals and meal plans. Entries you have already logged are kept in your diary.`,
        })}
        onConfirm={handleBulkDeleteConfirm}
      />

      <BulkFoodSyncDialog
        isOpen={showBulkSyncDialog}
        onOpenChange={setShowBulkSyncDialog}
        foods={selectedSyncFoods}
        onStarted={handleSyncStarted}
      />

      {/* Meal Management Section */}
      <MealManagement />

      {/* Meal Plan Calendar Section */}
      <MealPlanSection />

      <Dialog open={showEditDialog} onOpenChange={setShowEditDialog}>
        <DialogContent
          requireConfirmation
          className="max-w-4xl max-h-[90vh] overflow-y-auto"
        >
          <DialogHeader>
            <DialogTitle>
              {t('foodDatabaseManager.editFoodDialogTitle', 'Edit Food')}
            </DialogTitle>
            <DialogDescription>
              {t(
                'foodDatabaseManager.editFoodDialogDescription',
                'Edit the details of the selected food item.'
              )}
            </DialogDescription>
          </DialogHeader>
          {editingFood && (
            <CustomFoodForm food={editingFood} onSave={handleSaveComplete} />
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={showDuplicateDialog}
        onOpenChange={(open) => {
          if (!open) handleDuplicateComplete();
        }}
      >
        <DialogContent
          requireConfirmation
          className="max-w-4xl max-h-[90vh] overflow-y-auto"
        >
          <DialogHeader>
            <DialogTitle>
              {t(
                'foodDatabaseManager.duplicateFoodDialogTitle',
                'Duplicate Food'
              )}
            </DialogTitle>
            <DialogDescription>
              {t(
                'foodDatabaseManager.duplicateFoodDialogDescription',
                'Adjust the details and save this as a new food. The original is not changed.'
              )}
            </DialogDescription>
          </DialogHeader>
          {duplicatingFood && (
            <CustomFoodForm
              food={duplicatingFood}
              onSave={handleDuplicateComplete}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* FoodUnitSelector Dialog */}
      {foodToAddToMeal && (
        <FoodUnitSelector
          food={foodToAddToMeal}
          open={showFoodUnitSelectorDialog}
          onOpenChange={setShowFoodUnitSelectorDialog}
          onSelect={handleAddFoodToMeal}
          showTimeInput={true}
          showMealTypeSelect={true}
          availableMealTypes={mealTypes}
        />
      )}

      <FoodSearchDialog
        open={showFoodSearchDialog}
        onOpenChange={setShowFoodSearchDialog}
        onFoodSelect={(item: Food | Meal, type: 'food' | 'meal') =>
          handleFoodSelected(item, type)
        }
        title={t(
          'foodDatabaseManager.addFoodToDatabaseTitle',
          'Add Food to Database'
        )}
        description={t(
          'foodDatabaseManager.addFoodToDatabaseDescription',
          'Search for foods to add to your personal database.'
        )}
        hideDatabaseTab={true}
        hideMealTab={true}
        allowRecipeImport
      />

      <DeleteFoodDialog
        pendingDeletion={pendingDeletion as PendingDeletion | null}
        onConfirm={handleConfirmDelete}
        onCancel={handleCancelDelete}
      />

      <Dialog
        open={!!viewingFood}
        onOpenChange={(open) => !open && setViewingFood(null)}
      >
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-2xl font-bold flex items-center gap-3">
              <span>{viewingFood?.name}</span>
              {viewingFood?.brand && (
                <Badge
                  variant="secondary"
                  className="text-sm font-black uppercase tracking-tight bg-blue-100 text-blue-700"
                >
                  {viewingFood.brand}
                </Badge>
              )}
            </DialogTitle>
            <DialogDescription>
              {viewingFood && getFoodSourceBadge(viewingFood)}
              <div className="mt-2 text-base font-medium text-gray-600">
                {viewingFood?.default_variant
                  ? t('foodDatabaseManager.perServing', {
                      servingSize: formatServingLabel(
                        viewingFood.default_variant
                      ),
                      servingUnit: '',
                      defaultValue: `Per ${formatServingLabel(viewingFood.default_variant)}`,
                    })
                  : t('foodDatabaseManager.perServing', {
                      servingSize: 0,
                      servingUnit: '',
                      defaultValue: 'Per 0',
                    })}
                {viewingFood && <FoodUnitsLine food={viewingFood} compact />}
              </div>
            </DialogDescription>
            <FoodHealthBadges healthScore={viewingFood?.health_score} />
            <FoodSourceCredit providerType={viewingFood?.provider_type} />
          </DialogHeader>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mt-6">
            {Array.from(
              new Set([
                ...visibleNutrients,
                ...Object.keys(
                  viewingFood?.default_variant?.custom_nutrients || {}
                ),
              ])
            ).map((nutrient) => {
              const meta = getNutrientMetadata(nutrient, customNutrients);
              const val =
                (viewingFood?.default_variant?.[
                  nutrient as keyof FoodVariant
                ] as number) ||
                Number(
                  viewingFood?.default_variant?.custom_nutrients?.[nutrient]
                ) ||
                0;

              if (val === 0 && !visibleNutrients.includes(nutrient))
                return null;

              return (
                <div
                  key={nutrient}
                  className="flex flex-col p-3 rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-100 dark:border-gray-700"
                >
                  <span className="text-[10px] uppercase font-bold text-gray-500 mb-1">
                    {t(meta.label, meta.defaultLabel)}
                  </span>
                  <span className={cn('text-lg font-bold', meta.color)}>
                    {formatNutrientValue(nutrient, val, customNutrients)}
                    <span className="text-xs ml-1 font-normal text-gray-400">
                      {meta.unit}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>

          {/* After the nutrition grid: the numbers are what this dialog is
              opened to check. */}
          {viewingFood?.notes ? (
            <div className="mt-6 rounded-md border bg-muted/40 px-3 py-2">
              <h4 className="font-semibold mb-1 text-sm">
                {t('foodDatabaseManager.notes', 'Notes')}
              </h4>
              <MarkdownView images={usableFoodImages(viewingFood.images)}>
                {viewingFood.notes}
              </MarkdownView>
            </div>
          ) : null}

          <div className="mt-8 flex justify-end">
            <Button variant="outline" onClick={() => setViewingFood(null)}>
              {t('common.close', 'Close')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <ImageLightbox {...lightboxProps} />
      {contributionFood && (
        <OpenFoodFactsContributionDialog
          open
          food={contributionFood}
          onOpenChange={(open) => !open && setContributionFood(null)}
        />
      )}
    </div>
  );
};

export default FoodDatabaseManager;
