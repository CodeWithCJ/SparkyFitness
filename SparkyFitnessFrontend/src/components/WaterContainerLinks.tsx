import { Trans, useTranslation } from 'react-i18next';
import { UtensilsCrossed, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

interface MealCategorySelectProps {
  value: string | null;
  onChange: (mealTypeId: string | null) => void;
  mealTypes: { id: string; name: string }[];
}

/** The meal category a linked drink is logged under; empty means by time. */
export const MealCategorySelect = ({
  value,
  onChange,
  mealTypes,
}: MealCategorySelectProps) => {
  const { t } = useTranslation();
  if (mealTypes.length === 0) return null;
  const placeholder = t(
    'waterContainerManager.selectMealTypePlaceholder',
    'Select meal category (optional)'
  );
  return (
    <div className="grid gap-1">
      <Label className="text-xs">
        {t('waterContainerManager.selectMealType', 'Meal Category')}
      </Label>
      <Select
        value={value || 'none'}
        onValueChange={(next) => onChange(next === 'none' ? null : next)}
      >
        <SelectTrigger className="h-8 text-xs">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">{placeholder}</SelectItem>
          {mealTypes.map((mealType) => (
            <SelectItem key={mealType.id} value={mealType.id}>
              {mealType.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
};

interface LinkedMealCardProps {
  name: string;
  /** What one press logs, such as "1 serving". */
  press: string;
  onUnlink: () => void;
  /** Absent when the meal cannot be read any more. */
  onChangeQuantity?: () => void;
  category: MealCategorySelectProps;
}

/** The saved meal a drink is linked to (#2898). */
export const LinkedMealCard = ({
  name,
  press,
  onUnlink,
  onChangeQuantity,
  category,
}: LinkedMealCardProps) => {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-2 p-2 border rounded-md bg-muted/40">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <UtensilsCrossed className="w-4 h-4 text-blue-500" />
          <span>{name}</span>
          <Badge variant="secondary" className="text-xs">
            {t('waterContainerManager.mealBadge', 'Meal')}
          </Badge>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onUnlink}
          className="h-6 px-2 text-xs text-red-500 hover:text-red-700"
        >
          <X className="w-3 h-3 mr-1" />
          {t('waterContainerManager.unlinkFood', 'Unlink')}
        </Button>
      </div>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-muted-foreground">
          <Trans
            i18nKey="waterContainerManager.onePressLogs"
            defaults={'One press logs <span>{{describeLink}}</span>'}
            values={{ describeLink: press }}
            components={{
              span: <span className="font-medium text-foreground" />,
            }}
          />
        </span>
        {onChangeQuantity && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-xs"
            onClick={onChangeQuantity}
          >
            {t('waterContainerManager.changeQuantity', 'Change quantity/unit')}
          </Button>
        )}
      </div>
      <MealCategorySelect {...category} />
    </div>
  );
};
