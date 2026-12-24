import { useState } from 'react';
import {
  Alert,
  RefreshControl,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable } from 'uniwind';
import {
  SHOPPING_LIST_LIMITS,
  parseIngredientLine,
  type ShoppingListItem,
} from '@workspace/shared';
import { useScreenHeader } from '../hooks/useScreenHeader';
import {
  useShoppingList,
  useShoppingListMutations,
} from '../hooks/useShoppingList';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import FormInput from '../components/FormInput';
import Button from '../components/ui/Button';
import Icon from '../components/Icon';
import StatusView from '../components/StatusView';
import { formatLocalizedNumber } from '../localization';
import type { RootStackScreenProps } from '../types/navigation';

function amountText(item: ShoppingListItem): string | null {
  if (item.quantity == null && !item.unit) return null;
  const amount =
    item.quantity == null
      ? ''
      : formatLocalizedNumber(item.quantity, { maximumFractionDigits: 3 });
  return [amount, item.unit].filter(Boolean).join(' ');
}

/**
 * The person's shopping list: type a line ("2 l milk") or add a recipe from its
 * page, tick lines off in the shop, clear what is bought. While offline it
 * shows the copy last loaded on this phone.
 */
export default function ShoppingListScreen({
  navigation,
}: RootStackScreenProps<'ShoppingList'>) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const padding = useActiveWorkoutBarPadding('stack');
  const [accentColor, mutedColor] = useCSSVariable([
    '--color-accent-primary',
    '--color-text-muted',
  ]) as [string, string];
  const { items, isLoading, isError, refetch } = useShoppingList();
  const { addItems, update, remove, clear } = useShoppingListMutations();
  const [draft, setDraft] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const header = useScreenHeader({
    title: t('shoppingList.title', { defaultValue: 'Shopping list' }),
    left: { kind: 'back' },
  });

  const open = items.filter((item) => !item.checked);
  const ticked = items.filter((item) => item.checked);

  const addDraft = () => {
    const text = draft.trim();
    if (!text || addItems.isPending) return;
    const line = parseIngredientLine(text);
    addItems.mutate(
      [
        {
          name: (line.name || text).slice(
            0,
            SHOPPING_LIST_LIMITS.nameMaxLength
          ),
          quantity: line.quantity,
          unit: line.unit,
        },
      ],
      // Keep anything typed while the request was out.
      { onSuccess: () => setDraft((now) => (now.trim() === text ? '' : now)) }
    );
  };

  const confirmClearAll = () =>
    Alert.alert(
      t('shoppingList.clearAllTitle', { defaultValue: 'Clear the list?' }),
      t('shoppingList.clearAllMessage', {
        defaultValue: 'Every line is removed, ticked or not.',
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('shoppingList.clearAll', { defaultValue: 'Clear list' }),
          style: 'destructive',
          onPress: () => clear.mutate('all'),
        },
      ]
    );

  const row = (item: ShoppingListItem) => {
    const amount = amountText(item);
    return (
      <View
        key={item.id}
        className="flex-row items-center gap-3 rounded-lg bg-surface px-3 py-2"
      >
        <TouchableOpacity
          onPress={() =>
            update.mutate({ id: item.id, body: { checked: !item.checked } })
          }
          accessibilityRole="checkbox"
          accessibilityState={{ checked: item.checked }}
          accessibilityLabel={item.name}
          className="min-h-11 flex-1 flex-row items-center gap-3"
        >
          <Icon
            name={item.checked ? 'checkmark-circle' : 'radio-button-off'}
            size={22}
            color={item.checked ? accentColor : mutedColor}
          />
          <View className="flex-1">
            <Text
              className={`text-base ${
                item.checked
                  ? 'text-text-muted line-through'
                  : 'text-text-primary'
              }`}
            >
              {item.name}
            </Text>
            {item.meal_name ? (
              <Text className="text-xs text-text-muted" numberOfLines={1}>
                {t('shoppingList.fromRecipe', {
                  defaultValue: 'For {{recipe}}',
                  recipe: item.meal_name,
                })}
              </Text>
            ) : null}
          </View>
          {amount ? (
            <Text className="text-base font-semibold text-text-primary">
              {amount}
            </Text>
          ) : null}
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => remove.mutate(item.id)}
          accessibilityRole="button"
          accessibilityLabel={t('shoppingList.remove', {
            defaultValue: 'Remove {{name}}',
            name: item.name,
          })}
          className="min-h-11 min-w-11 items-center justify-center"
        >
          <Icon name="close" size={18} color={mutedColor} />
        </TouchableOpacity>
      </View>
    );
  };

  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          padding: 16,
          gap: 12,
          paddingBottom: insets.bottom + padding + 24,
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await refetch();
              setRefreshing(false);
            }}
          />
        }
      >
        <View className="flex-row items-center gap-2">
          <View className="flex-1">
            <FormInput
              value={draft}
              onChangeText={setDraft}
              placeholder={t('shoppingList.addPlaceholder', {
                defaultValue: 'Add an item, e.g. 2 l milk',
              })}
              accessibilityLabel={t('shoppingList.addLabel', {
                defaultValue: 'Add an item',
              })}
              returnKeyType="done"
              onSubmitEditing={addDraft}
              maxLength={SHOPPING_LIST_LIMITS.nameMaxLength}
            />
          </View>
          <Button
            onPress={addDraft}
            disabled={!draft.trim() || addItems.isPending}
          >
            {t('shoppingList.add', { defaultValue: 'Add' })}
          </Button>
        </View>

        {isLoading ? (
          <StatusView loading />
        ) : isError && items.length === 0 ? (
          <StatusView
            icon="alert-circle"
            iconTone="danger"
            title={t('shoppingList.loadError', {
              defaultValue: 'The shopping list could not be loaded',
            })}
            action={{
              label: t('common.retry', { defaultValue: 'Retry' }),
              onPress: () => void refetch(),
              variant: 'primary',
            }}
          />
        ) : items.length === 0 ? (
          <Text className="py-6 text-center text-text-secondary">
            {t('shoppingList.empty', {
              defaultValue:
                'Nothing to buy. Add items here, or add a recipe from its page.',
            })}
          </Text>
        ) : (
          <>
            {open.map(row)}
            {ticked.length > 0 ? (
              <View className="gap-2 pt-2">
                <View className="flex-row items-center justify-between">
                  <Text className="text-sm font-semibold text-text-secondary">
                    {t('shoppingList.inBasket', {
                      defaultValue: 'In the basket ({{number}})',
                      number: ticked.length,
                    })}
                  </Text>
                  <TouchableOpacity
                    onPress={() => clear.mutate('checked')}
                    accessibilityRole="button"
                    className="min-h-11 justify-center"
                  >
                    <Text className="text-sm font-semibold text-accent-primary">
                      {t('shoppingList.clearTicked', {
                        defaultValue: 'Clear ticked',
                      })}
                    </Text>
                  </TouchableOpacity>
                </View>
                {ticked.map(row)}
              </View>
            ) : null}
            <Button
              variant="ghost"
              className="mt-2 self-center"
              onPress={confirmClearAll}
            >
              {t('shoppingList.clearAll', { defaultValue: 'Clear list' })}
            </Button>
          </>
        )}
      </ScrollView>
    </View>
  );
}
