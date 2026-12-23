import {
  foodPhotoEstimateResponseSchema,
  isDayString,
  type FoodPhotoEstimateResponse,
} from '@workspace/shared';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { ToolCallMessagePart } from '@assistant-ui/react-native';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { useEnergyUnit } from '../../hooks/useEnergyUnit';
import { useMealTypes } from '../../hooks/useMealTypes';
import type { RootStackParamList } from '../../types/navigation';
import { formatEnergy } from '../../utils/energyUnit';
import { formatLocalizedNumber } from '../../localization';

/** Chat tools whose result carries a meal estimate the photo flow can review. */
export const MEAL_ESTIMATE_TOOL_NAMES: readonly string[] = [
  'sparky_analyze_food_image',
  'sparky_estimate_meal_description',
];

interface MealEstimateToolResult {
  estimate: FoodPhotoEstimateResponse;
  mealType: string | null;
  entryDate: string | null;
}

/**
 * The estimate in a finished photo or description tool call, or null when the
 * call failed, is still running or returned something else (an error string).
 */
export function readMealEstimateToolResult(
  part: Pick<ToolCallMessagePart, 'toolName' | 'result' | 'isError'>
): MealEstimateToolResult | null {
  if (!MEAL_ESTIMATE_TOOL_NAMES.includes(part.toolName) || part.isError) {
    return null;
  }
  const result = part.result;
  if (!result || typeof result !== 'object') return null;
  const record = result as Record<string, unknown>;
  const parsed = foodPhotoEstimateResponseSchema.safeParse(record.estimate);
  if (!parsed.success) return null;
  const mealType =
    typeof record.meal_type === 'string' && record.meal_type.trim()
      ? record.meal_type.trim()
      : null;
  const entryDate =
    typeof record.entry_date === 'string' && isDayString(record.entry_date)
      ? record.entry_date
      : null;
  return { estimate: parsed.data, mealType, entryDate };
}

const MAX_LISTED_ITEMS = 6;

/**
 * A meal estimate from the chat (a photo or a described meal). It shows the
 * dish and opens the photo flow's review screen with the estimate, where the
 * person edits it, picks how to save it (ingredients + reusable meal,
 * ingredients only or one food) and logs it. Nothing is logged from here.
 */
export default function MealEstimateCard({
  result,
}: {
  result: MealEstimateToolResult;
}) {
  const { t } = useTranslation();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const energyUnit = useEnergyUnit();
  const { mealTypes, isLoading: mealTypesLoading } = useMealTypes();
  const { estimate, mealType, entryDate } = result;
  const { totals } = estimate;

  const mealTypeId = mealType
    ? mealTypes.find(
        (type) => type.name.toLowerCase() === mealType.toLowerCase()
      )?.id
    : undefined;

  // A named meal type is looked up by name, so wait for the list rather than
  // open the review without it.
  const waitingForMealType = Boolean(mealType) && mealTypesLoading;

  const openReview = () => {
    if (waitingForMealType) return;
    navigation.navigate('FoodPhotoFlow', {
      screen: 'EstimateReview',
      params: {
        estimate,
        request: {},
        ...(entryDate ? { date: entryDate } : {}),
        ...(mealTypeId ? { mealTypeId } : {}),
      },
    });
  };

  const listed = estimate.items.slice(0, MAX_LISTED_ITEMS);
  const moreCount = estimate.items.length - listed.length;
  const name =
    estimate.meal_summary.trim() ||
    t('chat.mealEstimate.untitled', { defaultValue: 'Meal' });

  return (
    <View
      className="bg-surface border border-border-subtle rounded-xl my-1 p-3 gap-2"
      testID="meal-estimate-card"
    >
      <View className="gap-0.5">
        <Text className="text-xs text-text-muted">
          {t('chat.mealEstimate.title', { defaultValue: 'Meal estimate' })}
        </Text>
        <Text className="text-base font-semibold text-text-primary">
          {name}
        </Text>
        <Text className="text-sm text-text-secondary">
          {t('chat.mealEstimate.totals', {
            defaultValue:
              '{{energy}} · P {{protein}} g · C {{carbs}} g · F {{fat}} g',
            energy: formatEnergy(totals.calories_kcal, energyUnit, t),
            protein: formatLocalizedNumber(Math.round(totals.protein_g)),
            carbs: formatLocalizedNumber(Math.round(totals.carbs_g)),
            fat: formatLocalizedNumber(Math.round(totals.fat_g)),
          })}
        </Text>
      </View>

      <View className="gap-1">
        {listed.map((item, index) => (
          <View
            key={item.item_id ?? `${item.name}-${index}`}
            className="flex-row justify-between gap-2"
          >
            <Text
              className="flex-1 text-sm text-text-primary"
              numberOfLines={1}
            >
              {item.name}
            </Text>
            <Text className="text-sm text-text-muted">
              {t('chat.mealEstimate.itemAmount', {
                defaultValue: '{{grams}} g · {{energy}}',
                grams: formatLocalizedNumber(Math.round(item.estimated_grams)),
                energy: formatEnergy(item.calories_kcal, energyUnit, t),
              })}
            </Text>
          </View>
        ))}
        {moreCount > 0 ? (
          <Text className="text-xs text-text-muted">
            {t('chat.mealEstimate.more', {
              defaultValue: '+{{count}} more',
              count: moreCount,
            })}
          </Text>
        ) : null}
      </View>

      <Pressable
        onPress={openReview}
        disabled={waitingForMealType}
        accessibilityRole="button"
        accessibilityState={{ disabled: waitingForMealType }}
        className={`bg-accent-primary rounded-lg py-2.5 items-center${
          waitingForMealType ? ' opacity-50' : ''
        }`}
        testID="meal-estimate-review"
      >
        <Text className="text-white font-semibold">
          {t('chat.mealEstimate.review', { defaultValue: 'Review & log' })}
        </Text>
      </Pressable>
    </View>
  );
}
