export interface FoodEntryCopyFingerprintInput {
  id?: unknown;
  food_id?: unknown;
  meal_id?: unknown;
  meal_type_id?: unknown;
  quantity?: unknown;
  unit?: unknown;
  entry_time?: unknown;
  variant_id?: unknown;
  meal_plan_template_id?: unknown;
  food_entry_meal_id?: unknown;
  food_name?: unknown;
  brand_name?: unknown;
  serving_size?: unknown;
  serving_unit?: unknown;
  calories?: unknown;
  protein?: unknown;
  carbs?: unknown;
  fat?: unknown;
  saturated_fat?: unknown;
  polyunsaturated_fat?: unknown;
  monounsaturated_fat?: unknown;
  trans_fat?: unknown;
  cholesterol?: unknown;
  sodium?: unknown;
  potassium?: unknown;
  dietary_fiber?: unknown;
  sugars?: unknown;
  vitamin_a?: unknown;
  vitamin_c?: unknown;
  calcium?: unknown;
  iron?: unknown;
  glycemic_index?: unknown;
  custom_nutrients?: unknown;
  notes?: unknown;
  caffeine_mg?: unknown;
  water_ml?: unknown;
  alcohol_g?: unknown;
  added_sugars?: unknown;
}

export interface ReviewedFoodEntryFingerprint {
  entryId: string;
  sourceFingerprint: string;
}

export type FoodEntryCopyFingerprintVersion = 'to-user' | undefined;

const numericFields = [
  'quantity',
  'serving_size',
  'calories',
  'protein',
  'carbs',
  'fat',
  'saturated_fat',
  'polyunsaturated_fat',
  'monounsaturated_fat',
  'trans_fat',
  'cholesterol',
  'sodium',
  'potassium',
  'dietary_fiber',
  'sugars',
  'vitamin_a',
  'vitamin_c',
  'calcium',
  'iron',
] as const;

const stringFields = [
  'food_id',
  'meal_type_id',
  'unit',
  'entry_time',
  'variant_id',
  'meal_plan_template_id',
  'food_entry_meal_id',
  'food_name',
  'brand_name',
  'serving_unit',
  'glycemic_index',
] as const;

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, child]) => [key, stableValue(child)])
    );
  }
  return value ?? null;
}

/**
 * Exact, deterministic snapshot used to reject copies when a diary row changes
 * after it was reviewed. It is deliberately not a hash: exact serialized data
 * avoids collision risk and lets server and mobile share one implementation.
 */
export function foodEntryCopyFingerprint(
  entry: FoodEntryCopyFingerprintInput
): string {
  return buildFoodEntryCopyFingerprint(entry, false);
}

/** Reverse-copy reviews include fields added after the original mobile API. */
export function foodEntryCopyToUserFingerprint(
  entry: FoodEntryCopyFingerprintInput
): string {
  return buildFoodEntryCopyFingerprint(entry, true);
}

/** Undefined keeps the original copy-from contract for installed clients. */
export function copyFingerprintFor(version: FoodEntryCopyFingerprintVersion) {
  return version === 'to-user'
    ? foodEntryCopyToUserFingerprint
    : foodEntryCopyFingerprint;
}

/**
 * Every fingerprint the server accepts for a version. Clients built before
 * added sugars send the to-user form without that key.
 *
 * shortcut: the legacy form does not see an added sugars edit made after the
 * review, so such a row is still copied for those clients (every other field
 * is still checked). There is no minimum app version to gate on; drop the
 * second entry once mobile builds older than the release that shipped added
 * sugars are no longer supported, and the test that sends the legacy form.
 */
export function acceptedCopyFingerprints(
  version: FoodEntryCopyFingerprintVersion
): (entry: FoodEntryCopyFingerprintInput) => string[] {
  return version === 'to-user'
    ? (entry) => [
        foodEntryCopyToUserFingerprint(entry),
        buildFoodEntryCopyFingerprint(entry, true, false),
      ]
    : (entry) => [foodEntryCopyFingerprint(entry)];
}

function buildFoodEntryCopyFingerprint(
  entry: FoodEntryCopyFingerprintInput,
  includeSnapshotFields: boolean,
  includeAddedSugars = true
): string {
  const snapshot: Record<string, unknown> = {};
  for (const field of stringFields) snapshot[field] = entry[field] ?? null;
  for (const field of numericFields) {
    const value = entry[field];
    snapshot[field] = value == null ? null : Number(value);
  }
  snapshot['custom_nutrients'] = stableValue(entry.custom_nutrients);
  // Keep the original endpoint byte-compatible with installed older clients.
  if (includeSnapshotFields) {
    snapshot['meal_id'] = entry.meal_id ?? null;
    snapshot['notes'] = entry.notes ?? null;
    const fields = includeAddedSugars
      ? (['caffeine_mg', 'water_ml', 'alcohol_g', 'added_sugars'] as const)
      : (['caffeine_mg', 'water_ml', 'alcohol_g'] as const);
    for (const field of fields) {
      const value = entry[field];
      snapshot[field] = value == null ? null : Number(value);
    }
  }
  return JSON.stringify(snapshot);
}

/** Checks that reviewed IDs and fingerprints exactly match the current rows. */
export function hasExactReviewedFoodEntrySnapshot(
  sourceEntries: ReadonlyArray<
    FoodEntryCopyFingerprintInput & { id?: unknown }
  >,
  reviewedEntries: readonly ReviewedFoodEntryFingerprint[],
  fingerprint: (
    entry: FoodEntryCopyFingerprintInput
  ) => string | readonly string[] = foodEntryCopyFingerprint
): boolean {
  if (sourceEntries.length !== reviewedEntries.length) return false;

  const reviewedFingerprintById = new Map(
    reviewedEntries.map(({ entryId, sourceFingerprint }) => [
      entryId,
      sourceFingerprint,
    ])
  );
  if (reviewedFingerprintById.size !== reviewedEntries.length) return false;

  const sourceIds = new Set<string>();
  return sourceEntries.every((entry) => {
    if (
      typeof entry.id !== 'string' ||
      entry.id.length === 0 ||
      sourceIds.has(entry.id)
    ) {
      return false;
    }
    sourceIds.add(entry.id);
    const reviewed = reviewedFingerprintById.get(entry.id);
    return [fingerprint(entry)].flat().some((value) => value === reviewed);
  });
}
