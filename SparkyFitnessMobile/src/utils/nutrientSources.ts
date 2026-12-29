import type { FoodEntry } from '../types/foodEntries';

export interface NutrientSourceEntry {
  entry: FoodEntry;
  /** This entry's contribution, in the nutrient's own unit. */
  amount: number;
}

/** Key of the source that stands for the day's supplement doses. */
export const SUPPLEMENTS_SOURCE_KEY = 'supplements';

export interface NutrientSource {
  /** Stable grouping key: the library food id, else the snapshot name + brand. */
  key: string;
  name: string;
  brand?: string;
  /** Total contributed to the nutrient, in the nutrient's own unit. */
  amount: number;
  /** Fraction (0-1) of the filtered selection's total for this nutrient. */
  share: number;
  entryCount: number;
  /** The entries behind the total, newest day first. */
  entries: NutrientSourceEntry[];
}

/** The foods too small to name, as one remainder. */
export interface OtherSources {
  /** How many foods it holds; never 1, as a single one is named instead. */
  count: number;
  amount: number;
  /** Fraction (0-1) of the filtered selection's total for this nutrient. */
  share: number;
}

export interface TopSources {
  sources: NutrientSource[];
  /** What the named sources leave over, or null when they cover everything. */
  other: OtherSources | null;
  /** Total of the nutrient across the whole filtered selection. */
  total: number;
}

export interface TopSourcesOptions {
  /** Restrict to one `YYYY-MM-DD` day; omit for the whole range. */
  day?: string | null;
  /** Restrict to one meal type, matched on `meal_type` name; omit for all meals. */
  mealType?: string | null;
  /**
   * What logged supplement doses gave, ranked as one source of its own and
   * always named, never counted among the other foods. Doses belong to no meal,
   * so they are left out while `mealType` is set.
   */
  supplementAmount?: number;
  /** Foods named however small they are. */
  minSources?: number;
  /** Foods keep being named until the rest is at most this fraction (0-1). */
  maxOtherShare?: number;
}

const DEFAULT_MIN_SOURCES = 3;
const DEFAULT_MAX_OTHER_SHARE = 0.1;

/**
 * One entry's contribution to a nutrient, scaled from its per-serving snapshot
 * to the quantity eaten (the same rule the daily totals use). Custom nutrients
 * live in `custom_nutrients` by name.
 */
export function entryNutrientAmount(
  entry: FoodEntry,
  nutrientKey: string
): number {
  if (!entry.serving_size) return 0;
  const direct = entry[nutrientKey as keyof FoodEntry];
  const raw =
    typeof direct === 'number' || typeof direct === 'string'
      ? direct
      : entry.custom_nutrients?.[nutrientKey];
  const value = Number(raw);
  if (!Number.isFinite(value)) return 0;
  return (value * entry.quantity) / entry.serving_size;
}

/** Distinct meal type names in the entries, in the order first seen. */
export function mealTypesInEntries(entries: FoodEntry[]): string[] {
  const seen = new Set<string>();
  for (const entry of entries) {
    if (entry.meal_type) seen.add(entry.meal_type);
  }
  return [...seen];
}

/**
 * The foods contributing most to a nutrient, largest first, and what is left
 * over. Entries of the same food are combined, so a food eaten on several days
 * counts once.
 */
export function buildTopSources(
  entries: FoodEntry[],
  nutrientKey: string,
  {
    day,
    mealType,
    supplementAmount = 0,
    minSources = DEFAULT_MIN_SOURCES,
    maxOtherShare = DEFAULT_MAX_OTHER_SHARE,
  }: TopSourcesOptions = {}
): TopSources {
  const groups = new Map<string, Omit<NutrientSource, 'share'>>();
  let total = 0;

  for (const entry of entries) {
    if (day && entry.entry_date !== day) continue;
    if (mealType && entry.meal_type !== mealType) continue;

    const amount = entryNutrientAmount(entry, nutrientKey);
    if (amount <= 0) continue;
    total += amount;

    const name = entry.food_name ?? '';
    const key = entry.food_id ?? `${name}|${entry.brand_name ?? ''}`;
    const group = groups.get(key);
    if (group) {
      group.amount += amount;
      group.entryCount += 1;
      group.entries.push({ entry, amount });
    } else {
      groups.set(key, {
        key,
        name,
        brand: entry.brand_name || undefined,
        amount,
        entryCount: 1,
        entries: [{ entry, amount }],
      });
    }
  }

  const named = [...groups.values()].sort((a, b) => b.amount - a.amount);
  const supplements = mealType ? 0 : Math.max(0, supplementAmount);
  total += supplements;

  // Fold foods into the rest from the smallest up, while it stays small enough.
  let count = 0;
  let otherAmount = 0;
  while (named.length - count > minSources) {
    const next = otherAmount + named[named.length - 1 - count].amount;
    if (next > total * maxOtherShare) break;
    otherAmount = next;
    count += 1;
  }
  // A single food left over is named: its row would take the same space.
  const other =
    count > 1
      ? { count, amount: otherAmount, share: otherAmount / total }
      : null;
  if (other) named.splice(-count);

  if (supplements > 0) {
    named.push({
      key: SUPPLEMENTS_SOURCE_KEY,
      name: '',
      amount: supplements,
      entryCount: 0,
      entries: [],
    });
    named.sort((a, b) => b.amount - a.amount);
  }

  const sources = named.map((group) => ({
    ...group,
    entries: [...group.entries].sort(
      (a, b) =>
        b.entry.entry_date.localeCompare(a.entry.entry_date) ||
        b.amount - a.amount
    ),
    share: total > 0 ? group.amount / total : 0,
  }));

  return { sources, other, total };
}
