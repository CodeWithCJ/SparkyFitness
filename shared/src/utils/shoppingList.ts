import type { NewShoppingListItem } from '../schemas/api/ShoppingList.api.zod.ts';

/** What the merge needs to know about a line already on the list. */
export interface ShoppingListLine {
  id: string;
  name: string;
  quantity: number | null;
  unit: string | null;
  checked: boolean;
  food_id: string | null;
}

export interface ShoppingListAddPlan {
  /** Lines already on the list whose amount grows. */
  updates: { id: string; quantity: number | null }[];
  /** Lines to insert, after merging the new ones with each other. */
  inserts: NewShoppingListItem[];
}

const key = (line: {
  name: string;
  unit?: string | null;
  food_id?: string | null;
}) =>
  JSON.stringify([
    line.food_id ?? null,
    line.food_id ? null : line.name.trim().toLocaleLowerCase(),
    (line.unit ?? '').trim().toLocaleLowerCase(),
  ]);

const sum = (a: number | null | undefined, b: number | null | undefined) =>
  a == null && b == null
    ? null
    : Math.round(((a ?? 0) + (b ?? 0)) * 1000) / 1000;

/**
 * Merges lines being added into the list: a line for the same food (or, with
 * no food, the same name) in the same unit adds its amount to the unticked
 * line already there, or to another new line, instead of making a duplicate.
 * Ticked lines are left alone, since those are already bought.
 */
export function planShoppingListAdd(
  existing: readonly ShoppingListLine[],
  incoming: readonly NewShoppingListItem[]
): ShoppingListAddPlan {
  const open = new Map<string, { id: string; quantity: number | null }>();
  for (const line of existing) {
    if (!line.checked && !open.has(key(line))) {
      open.set(key(line), { id: line.id, quantity: line.quantity });
    }
  }
  const updated = new Map<string, number | null>();
  const inserts = new Map<string, NewShoppingListItem>();
  for (const item of incoming) {
    const k = key(item);
    const target = open.get(k);
    if (target) {
      target.quantity = sum(target.quantity, item.quantity);
      updated.set(target.id, target.quantity);
      continue;
    }
    const pending = inserts.get(k);
    if (pending) {
      pending.quantity = sum(pending.quantity, item.quantity);
    } else {
      inserts.set(k, { ...item, quantity: item.quantity ?? null });
    }
  }
  return {
    updates: [...updated].map(([id, quantity]) => ({ id, quantity })),
    inserts: [...inserts.values()],
  };
}
