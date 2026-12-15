import { useTranslation } from 'react-i18next';
import {
  CARB_DISPLAY_BASES,
  FOOD_QUANTITY_MODES,
  FOOD_SERVING_UNITS,
  NUTRIENT_DISPLAY_MODES,
  type CarbDisplayBasis,
  type FoodQuantityMode,
  type FoodServingUnitPreference,
  type NutrientDisplayMode,
} from '@workspace/shared';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useFoodLoggingPreferences } from '@/hooks/Settings/useFoodLoggingPreferences';

/**
 * Food logging defaults and nutrient display (#3929, #2792, #2435). Unlike the
 * rest of Preferences these save as soon as they change.
 */
export const FoodLoggingPreferences = () => {
  const { t } = useTranslation();
  const prefs = useFoodLoggingPreferences();

  const quantityLabels: Record<FoodQuantityMode, string> = {
    current: t(
      'settings.foodLogging.quantity.current',
      "The serving's size (usually 100 g)"
    ),
    serving: t(
      'settings.foodLogging.quantity.serving',
      "The food's labelled serving, when it has one"
    ),
    last_used: t(
      'settings.foodLogging.quantity.lastUsed',
      'The amount I logged last time'
    ),
    blank: t('settings.foodLogging.quantity.blank', 'Empty, I type the amount'),
  };
  const displayLabels: Record<NutrientDisplayMode, string> = {
    consumed: t('settings.foodLogging.display.consumed', 'Eaten so far'),
    remaining: t('settings.foodLogging.display.remaining', 'Left for today'),
    both: t('settings.foodLogging.display.both', 'Eaten and left'),
  };
  const carbBasisLabels: Record<CarbDisplayBasis, string> = {
    total: t('settings.foodLogging.carbBasis.total', 'Total carbs (US)'),
    excluding_fiber: t(
      'settings.foodLogging.carbBasis.excludingFiber',
      'Excluding fiber (UK / EU)'
    ),
  };
  const servingUnitLabels: Record<FoodServingUnitPreference, string> = {
    metric: t('settings.foodLogging.servingUnit.metric', 'Metric (g / ml)'),
    imperial: t(
      'settings.foodLogging.servingUnit.imperial',
      'Imperial (oz / fl oz)'
    ),
  };

  return (
    <div className="col-span-full space-y-4 rounded-md border p-4">
      <div>
        <h4 className="text-sm font-semibold">
          {t('settings.foodLogging.title', 'Food logging')}
        </h4>
        <p className="text-sm text-muted-foreground">
          {t(
            'settings.foodLogging.hint',
            'These save as soon as you change them.'
          )}
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-1">
          <Label id="food-logging-quantity-label">
            {t(
              'settings.foodLogging.quantityLabel',
              'Starting quantity when logging a food'
            )}
          </Label>
          <Select
            value={prefs.quantityMode}
            onValueChange={(v) => prefs.setQuantityMode(v as FoodQuantityMode)}
          >
            <SelectTrigger aria-labelledby="food-logging-quantity-label">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {FOOD_QUANTITY_MODES.map((mode) => (
                <SelectItem key={mode} value={mode}>
                  {quantityLabels[mode]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1">
          <Label id="food-logging-display-label">
            {t(
              'settings.foodLogging.displayLabel',
              'Nutrient totals on the Diary'
            )}
          </Label>
          <Select
            value={prefs.nutrientDisplayMode}
            onValueChange={(v) =>
              prefs.setNutrientDisplayMode(v as NutrientDisplayMode)
            }
          >
            <SelectTrigger aria-labelledby="food-logging-display-label">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {NUTRIENT_DISPLAY_MODES.map((mode) => (
                <SelectItem key={mode} value={mode}>
                  {displayLabels[mode]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1">
          <Label id="food-logging-carb-basis-label">
            {t(
              'settings.foodLogging.carbBasisLabel',
              'Carbohydrate nutrition label format'
            )}
          </Label>
          <Select
            value={prefs.carbDisplayBasis}
            onValueChange={(v) =>
              prefs.setCarbDisplayBasis(v as CarbDisplayBasis)
            }
          >
            <SelectTrigger aria-labelledby="food-logging-carb-basis-label">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CARB_DISPLAY_BASES.map((basis) => (
                <SelectItem key={basis} value={basis}>
                  {carbBasisLabels[basis]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1">
          <Label id="food-logging-serving-unit-label">
            {t(
              'settings.foodLogging.servingUnitLabel',
              'Default food serving unit'
            )}
          </Label>
          <Select
            value={prefs.foodServingUnit}
            onValueChange={(v) =>
              prefs.setFoodServingUnit(v as FoodServingUnitPreference)
            }
          >
            <SelectTrigger aria-labelledby="food-logging-serving-unit-label">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {FOOD_SERVING_UNITS.map((unit) => (
                <SelectItem key={unit} value={unit}>
                  {servingUnitLabels[unit]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="flex items-center justify-between gap-4">
        <div className="space-y-0.5">
          <Label htmlFor="share-foods-public">
            {t(
              'settings.foodLogging.shareFoods',
              'Share new foods publicly by default'
            )}
          </Label>
          <p className="text-sm text-muted-foreground">
            {t(
              'settings.foodLogging.shareFoodsHint',
              'The switch on a new food starts on. You can still change it for each food.'
            )}
          </p>
        </div>
        <Switch
          id="share-foods-public"
          checked={prefs.shareFoodsPublic}
          onCheckedChange={prefs.setShareFoodsPublic}
        />
      </div>

      <div className="flex items-center justify-between gap-4">
        <div className="space-y-0.5">
          <Label htmlFor="share-exercises-public">
            {t(
              'settings.foodLogging.shareExercises',
              'Share new exercises publicly by default'
            )}
          </Label>
          <p className="text-sm text-muted-foreground">
            {t(
              'settings.foodLogging.shareExercisesHint',
              'The switch on a new exercise starts on. You can still change it for each exercise.'
            )}
          </p>
        </div>
        <Switch
          id="share-exercises-public"
          checked={prefs.shareExercisesPublic}
          onCheckedChange={prefs.setShareExercisesPublic}
        />
      </div>
    </div>
  );
};
