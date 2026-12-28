export interface OpenNutritionMappedFood {
  externalId: string;
  name: string;
  brand: string | null;
  barcode: string | null;
  servingSize: number;
  servingUnit: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  saturatedFat: number;
  dietaryFiber: number;
  sugars: number;
  sodium: number;
  cholesterol: number;
}

function safeJsonParse(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === 'object') return raw as Record<string, unknown>;
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function num(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0;
}

/**
 * Maps a row from OpenNutrition's TSV dataset into a normalized food record.
 * Supports both nested `nutrition_100g` / `serving` JSON fields and flat TSV columns.
 */
export function mapOpenNutritionRow(
  row: Record<string, unknown>
): OpenNutritionMappedFood | null {
  const id = String(row.id ?? row.food_id ?? '').trim();
  const name = String(row.name ?? '').trim();
  if (!id || !name) return null;

  const nutrition = safeJsonParse(row.nutrition_100g) ?? row;
  const serving = safeJsonParse(row.serving);
  const common = serving?.common as Record<string, unknown> | undefined;
  const metric = serving?.metric as Record<string, unknown> | undefined;

  const brandRaw = row.brand ?? row.brand_name ?? row.restaurant ?? null;
  const brand =
    typeof brandRaw === 'string' && brandRaw.trim() ? brandRaw.trim() : null;
  const barcodeRaw = row.ean_13 ?? row.barcode ?? null;
  const barcode =
    typeof barcodeRaw === 'string' && barcodeRaw.trim()
      ? barcodeRaw.trim()
      : null;

  const metricQty = num(metric?.quantity);
  const servingSize = metricQty > 0 ? metricQty : 100;
  const servingUnit =
    typeof metric?.unit === 'string' && metric.unit.trim()
      ? metric.unit.trim()
      : typeof common?.unit === 'string' && common.unit.trim()
        ? common.unit.trim()
        : 'g';

  return {
    externalId: id,
    name,
    brand,
    barcode,
    servingSize,
    servingUnit,
    calories: Math.round(num(nutrition.calories ?? nutrition.energy_kcal)),
    protein: num(nutrition.protein ?? nutrition.proteins),
    carbs: num(nutrition.carbohydrates ?? nutrition.carbs),
    fat: num(nutrition.total_fat ?? nutrition.fat),
    saturatedFat: num(nutrition.saturated_fats ?? nutrition.saturated_fat),
    dietaryFiber: num(nutrition.dietary_fiber ?? nutrition.fiber),
    sugars: num(nutrition.total_sugars ?? nutrition.sugars),
    sodium: num(nutrition.sodium),
    cholesterol: num(nutrition.cholesterol),
  };
}
