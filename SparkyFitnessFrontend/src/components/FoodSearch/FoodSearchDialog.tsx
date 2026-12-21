import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { useTranslation } from 'react-i18next';
import type { Food } from '@/types/food';
import type { Meal } from '@/types/meal';
import EnhancedFoodSearch from './FoodSearch';
import { FOOD_SEARCH_DIALOG_CONTENT_CLASS } from './foodSearchDialogLayout';

interface FoodSearchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onFoodSelect: (item: Food | Meal, type: 'food' | 'meal') => void;
  title?: string;
  description?: string;
  hideDatabaseTab?: boolean;
  hideMealTab?: boolean;
  mealType?: string;
  allowRecipeImport?: boolean;
  /** Starts the search with this term (an imported recipe's ingredient). */
  initialSearchTerm?: string;
}

const FoodSearchDialog = ({
  open,
  onOpenChange,
  onFoodSelect,
  title = 'Search and Add Food',
  description = 'Search for foods to add to your database.',
  hideDatabaseTab = false,
  hideMealTab = false,
  mealType = undefined,
  allowRecipeImport,
  initialSearchTerm,
}: FoodSearchDialogProps) => {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={FOOD_SEARCH_DIALOG_CONTENT_CLASS}>
        <DialogHeader>
          <DialogTitle>{t('foodSearchDialog.title', title)}</DialogTitle>
          <DialogDescription>
            {t('foodSearchDialog.description', description)}
          </DialogDescription>
        </DialogHeader>
        <EnhancedFoodSearch
          onFoodSelect={onFoodSelect}
          hideDatabaseTab={hideDatabaseTab}
          hideMealTab={hideMealTab}
          mealType={mealType}
          allowRecipeImport={allowRecipeImport}
          initialSearchTerm={initialSearchTerm}
        />
      </DialogContent>
    </Dialog>
  );
};

export default FoodSearchDialog;
