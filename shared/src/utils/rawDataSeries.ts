// Integrations store a whole day's readings as one text value of a custom
// measurement category, for charts to read (Garmin's "Raw Stress Data", about
// 20 KB a day with measurement type "JSON"). They are not measurements a
// person types in or reads as a number. The apps' screens recognise them by
// their category (isRawSeriesCategory) and leave them out or summarise them;
// the web stress chart reads only Garmin's category, by its name.
// The AI tools also catch a series by its value (isRawSeriesValue) and give
// the model a placeholder instead; a long text value that starts with a
// bracket or a brace, in any other category (a person's own, say), gets
// the placeholder there too, so screens never use that test. A measurement's
// notes never go through it.

/** The category Garmin syncs fill with each day's stress readings. */
export const RAW_STRESS_DATA_CATEGORY_NAME = 'Raw Stress Data';

const RAW_SERIES_MEASUREMENT_TYPE = 'JSON';
const RAW_SERIES_MIN_LENGTH = 200;

/** The category fields the checks read; any category row shape fits. */
export interface RawSeriesCategoryLike {
  name?: string | null;
  measurement_type?: string | null;
}

/**
 * Whether a custom category holds raw data series. Matched by the name the
 * server creates (the unit can be edited) or by the `JSON` measurement type.
 */
export function isRawSeriesCategory(
  category: RawSeriesCategoryLike | null | undefined
): boolean {
  if (!category) return false;
  if (category.name === RAW_STRESS_DATA_CATEGORY_NAME) return true;
  return (
    category.measurement_type?.trim().toUpperCase() ===
    RAW_SERIES_MEASUREMENT_TYPE
  );
}

/**
 * Whether a custom measurement value is a raw data series: its category holds
 * them, or the value is long text that starts like a JSON or Postgres array
 * or object (so a series still matches after its category was renamed and
 * its unit changed by hand). The value test also matches a long text value
 * that starts with a bracket or a brace in any other category (a person's
 * own, say), so it is for the AI tools, where a match becomes a placeholder,
 * never for hiding or replacing a value on a screen.
 */
export function isRawSeriesValue(
  value: unknown,
  category?: RawSeriesCategoryLike | null
): boolean {
  if (isRawSeriesCategory(category)) return true;
  if (typeof value !== 'string') return false;
  const text = value.trim();
  return text.length > RAW_SERIES_MIN_LENGTH && /^[[{]/.test(text);
}
