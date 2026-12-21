import type React from 'react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Circle, Loader2, X } from 'lucide-react';
import {
  SHOPPING_LIST_LIMITS,
  parseIngredientLine,
  type ShoppingListItem,
} from '@workspace/shared';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  useShoppingList,
  useShoppingListMutations,
} from '@/hooks/Foods/useShoppingList';

interface ShoppingListDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function amountText(item: ShoppingListItem): string {
  return [item.quantity == null ? null : String(item.quantity), item.unit]
    .filter(Boolean)
    .join(' ');
}

/**
 * The person's shopping list: type a line ("2 l milk"), tick lines off, clear
 * what is bought. Recipes are added from their own view.
 */
export const ShoppingListDialog: React.FC<ShoppingListDialogProps> = ({
  open,
  onOpenChange,
}) => {
  const { t } = useTranslation();
  const list = useShoppingList(open);
  const { addItems, update, remove, clear } = useShoppingListMutations();
  const [draft, setDraft] = useState('');
  const items = list.data?.items ?? [];
  const openItems = items.filter((item) => !item.checked);
  const ticked = items.filter((item) => item.checked);

  const add = () => {
    const text = draft.trim();
    if (!text) return;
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

  const row = (item: ShoppingListItem) => (
    <li key={item.id} className="flex items-center gap-2">
      <button
        type="button"
        role="checkbox"
        aria-checked={item.checked}
        onClick={() =>
          update.mutate({ id: item.id, body: { checked: !item.checked } })
        }
        className="flex flex-1 items-center gap-3 rounded-md border p-2 text-left"
      >
        {item.checked ? (
          <CheckCircle2 className="h-5 w-5 flex-shrink-0 text-primary" />
        ) : (
          <Circle className="h-5 w-5 flex-shrink-0 text-muted-foreground" />
        )}
        <span className="flex-1">
          <span
            className={
              item.checked ? 'text-muted-foreground line-through' : undefined
            }
          >
            {item.name}
          </span>
          {item.meal_name ? (
            <span className="block text-xs text-muted-foreground">
              {t('shoppingList.fromRecipe', {
                recipe: item.meal_name,
                defaultValue: 'For {{recipe}}',
              })}
            </span>
          ) : null}
        </span>
        <span className="font-semibold">{amountText(item)}</span>
      </button>
      <Button
        size="icon"
        variant="ghost"
        onClick={() => remove.mutate(item.id)}
        aria-label={t('shoppingList.remove', {
          name: item.name,
          defaultValue: 'Remove {{name}}',
        })}
      >
        <X className="h-4 w-4" />
      </Button>
    </li>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('shoppingList.title', 'Shopping list')}</DialogTitle>
          <DialogDescription>
            {t(
              'shoppingList.description',
              'Add a recipe from its view, or type an item here.'
            )}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={t(
              'shoppingList.addPlaceholder',
              'Add an item, e.g. 2 l milk'
            )}
            aria-label={t('shoppingList.addLabel', 'Add an item')}
            maxLength={SHOPPING_LIST_LIMITS.nameMaxLength}
          />
          <Button type="submit" disabled={!draft.trim() || addItems.isPending}>
            {t('shoppingList.add', 'Add')}
          </Button>
        </form>
        {list.isLoading ? (
          <Loader2 className="mx-auto h-5 w-5 animate-spin" />
        ) : list.isError && !list.data ? (
          <div className="space-y-2 py-4 text-center text-sm">
            <p className="text-muted-foreground">
              {t(
                'shoppingList.loadError',
                'The shopping list could not be loaded.'
              )}
            </p>
            <Button size="sm" variant="outline" onClick={() => list.refetch()}>
              {t('shoppingList.retry', 'Try again')}
            </Button>
          </div>
        ) : items.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">
            {t(
              'shoppingList.empty',
              'Nothing to buy. Add items here, or add a recipe from its view.'
            )}
          </p>
        ) : (
          <div className="space-y-3">
            <ul className="space-y-2">{openItems.map(row)}</ul>
            {ticked.length > 0 ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-muted-foreground">
                    {t('shoppingList.inBasket', {
                      number: ticked.length,
                      defaultValue: 'In the basket ({{number}})',
                    })}
                  </h4>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => clear.mutate('checked')}
                  >
                    {t('shoppingList.clearTicked', 'Clear ticked')}
                  </Button>
                </div>
                <ul className="space-y-2">{ticked.map(row)}</ul>
              </div>
            ) : null}
            <div className="flex justify-end">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  if (
                    window.confirm(
                      t(
                        'shoppingList.clearAllConfirm',
                        'Clear the whole list, ticked or not?'
                      )
                    )
                  ) {
                    clear.mutate('all');
                  }
                }}
              >
                {t('shoppingList.clearAll', 'Clear list')}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};
