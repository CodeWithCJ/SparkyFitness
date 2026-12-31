import {
  LAB_MARKER_PRESETS,
  foldLabMarkerName,
  labPresetRange,
  labRangeStatus,
} from '../constants/labMarkers.ts';
import type {
  LabMarkerPreset,
  LabRangeStatus,
  LabSex,
} from '../constants/labMarkers.ts';
import type {
  LabMarkerAliasResponse,
  LabMarkerNameResponse,
  LabMarkerRef,
  LabMarkerResponse,
  LabResultResponse,
} from '../schemas/api/LabResults.api.zod.ts';

/** Localized names of the built-in markers, keyed by preset key. */
export type LabMarkerLabels = Record<string, string>;

/**
 * A marker as the screens show it: a built-in preset that has results, or one
 * of the user's own markers. `id` is `builtin:<key>` or `custom:<uuid>`; it
 * keys the query caches and list rows.
 */
export interface LabMarker {
  id: string;
  markerKey: string | null;
  markerId: string | null;
  name: string;
  unit: string;
  /** The range to judge a result by when it was saved without its own. */
  ref_range_low: number | null;
  ref_range_high: number | null;
  /** The unit that range is in, which a result's own unit may not match. */
  ref_range_unit: string;
  latest: LabResultResponse | null;
}

/** Older servers return just the latest result, without its earlier unit. */
export const labComparisonUnit = (
  latest: LabResultResponse | null | undefined
): string | null => {
  if (!latest) return null;
  if (latest.latest_numeric_unit !== undefined)
    return latest.latest_numeric_unit;
  return latest.value_numeric !== null ? latest.unit.trim() || null : null;
};

export const builtinMarkerId = (key: string) => `builtin:${key}`;
export const customMarkerId = (id: string) => `custom:${id}`;

/** The query for a marker id (`builtin:<key>` or `custom:<uuid>`), or null if it is neither. */
export const labMarkerQueryFromId = (
  id: string
): { markerKey: string } | { markerId: string } | null => {
  if (id.startsWith('builtin:')) return { markerKey: id.slice(8) };
  if (id.startsWith('custom:')) return { markerId: id.slice(7) };
  return null;
};

const presetByKey = (key: string): LabMarkerPreset | undefined =>
  LAB_MARKER_PRESETS.find((p) => p.key === key);

/** The localized name of a built-in preset. */
export const labPresetName = (
  preset: LabMarkerPreset,
  labels: LabMarkerLabels = {}
): string => labels[preset.key] ?? preset.displayName;

/**
 * The zero of each digit script a browser or phone may format numbers in
 * (Arabic-Indic, Persian, Devanagari, Bengali, Thai, full-width and others).
 * Each script's digits run 0 to 9 from its zero.
 */
const DIGIT_ZEROS: readonly number[] = [
  0x0660, 0x06f0, 0x07c0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6,
  0x0c66, 0x0ce6, 0x0d66, 0x0de6, 0x0e50, 0x0ed0, 0x0f20, 0x1040, 0x1090,
  0x17e0, 0x1810, 0x1946, 0x19d0, 0x1a80, 0x1a90, 0x1b50, 0x1bb0, 0x1c40,
  0x1c50, 0xa620, 0xa8d0, 0xa900, 0xa9d0, 0xa9f0, 0xaa50, 0xabf0, 0xff10,
];

/** Digits of other scripts as ASCII digits, so `Number` can read them. */
const toAsciiDigits = (text: string): string =>
  text.replace(/\p{Nd}/gu, (digit) => {
    const code = digit.codePointAt(0) ?? 0;
    const zero = DIGIT_ZEROS.find((z) => code >= z && code <= z + 9);
    return zero === undefined ? digit : String(code - zero);
  });

/**
 * Parses a typed lab value; accepts a decimal comma (or the Arabic decimal
 * separator), digits in any script and a minus sign (base
 * excess and bone-density T-scores are negative). Null when not a number.
 */
export const parseLabValue = (text: string): number | null => {
  const trimmed = toAsciiDigits(text.trim())
    .replace(/[,\u066B]/, '.')
    .replace('\u2212', '-');
  if (trimmed === '') return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
};

/** Parses an optional range bound: empty is "no bound", junk is invalid. */
export const parseRangeBound = (
  text: string
): { ok: true; value: number | null } | { ok: false } => {
  if (text.trim() === '') return { ok: true, value: null };
  const value = parseLabValue(text);
  return value === null ? { ok: false } : { ok: true, value };
};

/**
 * Spellings of the same unit, as printed by different labs, after the basic
 * normalisation below. Only exact equivalences belong here: a value in one
 * spelling is numerically identical in the other, so no conversion is needed.
 */
const UNIT_EQUIVALENTS = new Map([
  // Explicit legacy spellings. Never lowercase arbitrary prefixes (mIU vs MIU).
  ['MG/DL', 'mg/dL'],
  ['MG/L', 'mg/L'],
  ['MG/G', 'mg/g'],
  ['MM/HR', 'mm/hr'],
  ['RATIO', 'ratio'],
  ['MEQ/L', 'mEq/L'],
  ['meq/L', 'mEq/L'],
  ['MMOL/L', 'mmol/L'],
  ['NMOL/L', 'nmol/L'],
  ['UMOL/L', 'umol/L'],
  ['uMOL/L', 'umol/L'],
  ['G/DL', 'g/dL'],
  ['NG/ML', 'ng/mL'],
  ['NG/DL', 'ng/dL'],
  ['PG', 'pg'],
  ['PG/ML', 'pg/mL'],
  ['MCG/DL', 'ug/dL'],
  ['UG/DL', 'ug/dL'],
  ['UG/L', 'ng/mL'],
  ['uG/DL', 'ug/dL'],
  ['uG/L', 'ng/mL'],
  ['FL', 'fL'],
  ['IU/ML', 'IU/mL'],
  ['iu/mL', 'IU/mL'],
  ['miu/L', 'mIU/L'],
  ['miu/mL', 'mIU/mL'],
  ['UIU/ML', 'mIU/L'],
  ['uIU/ML', 'mIU/L'],
  ['uiu/mL', 'mIU/L'],
  ['iu/L', 'U/L'],
  ['u/L', 'U/L'],
  ['uIU/mL', 'mIU/L'],
  ['IU/L', 'U/L'],
  ['ug/L', 'ng/mL'],
  ['mcg/dL', 'ug/dL'],
  ['K/UL', '10^3/uL'],
  ['K/uL', '10^3/uL'],
  ['k/uL', '10^3/uL'],
  ['thousand/uL', '10^3/uL'],
  ['Thousand/uL', '10^3/uL'],
  ['THOUSAND/UL', '10^3/uL'],
  ['M/UL', '10^6/uL'],
  ['M/uL', '10^6/uL'],
  ['million/uL', '10^6/uL'],
  ['Million/uL', '10^6/uL'],
  ['MILLION/UL', '10^6/uL'],
  ['ML/MIN/1.73', 'mL/min/1.73m2'],
  ['ML/MIN/1.73M2', 'mL/min/1.73m2'],
  ['ML/MIN/1.73M^2', 'mL/min/1.73m2'],
  ['mL/min/1.73', 'mL/min/1.73m2'],
  ['mL/min/1.73m^2', 'mL/min/1.73m2'],
]);

/**
 * Markers whose ions carry one charge, where 1 mEq/L is exactly 1 mmol/L. It
 * is not true of divalent ions such as calcium and magnesium (1 mmol is 2
 * mEq), so the two spellings are the same unit only for these.
 */
const MONOVALENT_MARKER_KEYS: ReadonlySet<string> = new Set([
  'sodium',
  'potassium',
  'chloride',
  'bicarbonate',
]);

// A preset's special equivalence can only carry a range to another marker
// when both accept it. An unknown destination allows spelling changes only.
export function labPrefillUnitKey(
  source: string | null,
  destination: string | null | undefined
) {
  return source &&
    destination &&
    MONOVALENT_MARKER_KEYS.has(source) &&
    MONOVALENT_MARKER_KEYS.has(destination)
    ? source
    : null;
}

// Only normalize notation. No arithmetic or changes to the stored unit.
const normalizeUnit = (
  unit: string | null | undefined,
  markerKey: string | null | undefined
): string => {
  const spelling = (unit ?? '')
    .trim()
    .replace(/\s+/g, '')
    // Uppercasing the micro sign produces Greek capital mu, distinct from Latin M.
    .replace(/[µμ\u039C]/g, 'u')
    .replace(/(^|\/)([fmunpdkM]?)l(?=$|\/)/g, '$1$2L')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/⁶/g, '^6')
    .replace(/^[xX]?10[eE^]([36])\/[uU]L$/, '10^$1/uL');
  const base = UNIT_EQUIVALENTS.get(spelling) ?? spelling;
  if (base === 'mEq/L' && markerKey && MONOVALENT_MARKER_KEYS.has(markerKey)) {
    return 'mmol/L';
  }
  return base;
};

/**
 * Whether two unit spellings are the same unit, so no conversion is needed.
 * Pass the marker's key where there is one: some equivalences hold only for
 * certain markers.
 */
export const sameLabUnit = (
  a: string | null | undefined,
  b: string | null | undefined,
  markerKey?: string | null
): boolean => normalizeUnit(a, markerKey) === normalizeUnit(b, markerKey);

// Both bounds belong to the unit in which they were entered. Keep the
// original pair while a unit is being typed, but expose only compatible bounds.
export function labRangeForUnit(
  bounds: { unit: string; low: string; high: string },
  unit: string,
  markerKey?: string | null
) {
  // Keep the source spelling while editing one bound. An alias arriving
  // later may invalidate a marker-specific equivalence for the other one.
  if (!bounds.unit.trim()) return { ...bounds, unit };
  return sameLabUnit(unit, bounds.unit, markerKey)
    ? bounds
    : { unit, low: '', high: '' };
}

type Range = {
  ref_range_low: number | null;
  ref_range_high: number | null;
};

type LabRangeBounds = { low: number | null; high: number | null };

/** A marker's fallback range, with the unit that range is in. */
type FallbackRange = Range &
  Partial<
    Pick<
      LabMarker,
      'ref_range_unit' | 'markerKey' | 'markerId' | 'unit' | 'latest'
    >
  > & { hasUnitHistory?: boolean };

// An empty unit is meaningful only for a custom marker with no known scale.
// Summary views need confirmation from /latest. With an older server,
// only a loaded, unfiltered history can establish that a unit is absent.
function unitlessMarkerId(marker: FallbackRange) {
  const { markerId, markerKey, latest, hasUnitHistory } = marker;
  if (
    !markerId ||
    markerKey ||
    marker.unit?.trim() ||
    marker.ref_range_unit?.trim() !== ''
  )
    return null;
  if (
    latest?.unit.trim() ||
    labComparisonUnit(latest) ||
    latest?.has_unit_history ||
    hasUnitHistory
  )
    return null;
  return latest?.has_unit_history === false || hasUnitHistory === false
    ? markerId
    : null;
}

/**
 * The range a result is read against: the one saved with it, else the
 * marker's. A result with neither bound falls back as a whole, so a bound is
 * never taken from one range and its partner from the other. The marker's
 * range is only applied to a result in the same unit: a result saved in
 * another unit has no range to judge it by, rather than a wrong one.
 */
export const effectiveLabRange = (
  result:
    | (Range & { unit?: string; custom_marker_id?: string | null })
    | null
    | undefined,
  fallback: FallbackRange
): LabRangeBounds => {
  const own =
    result != null &&
    (result.ref_range_low !== null || result.ref_range_high !== null);
  if (own) {
    return { low: result.ref_range_low, high: result.ref_range_high };
  }
  if (
    result &&
    (result.unit?.trim()
      ? !sameLabUnit(result.unit, fallback.ref_range_unit, fallback.markerKey)
      : !result.custom_marker_id ||
        result.custom_marker_id !== unitlessMarkerId(fallback))
  ) {
    return { low: null, high: null };
  }
  return {
    low: fallback.ref_range_low ?? null,
    high: fallback.ref_range_high ?? null,
  };
};

/** A result is judged by its own range, else the marker's. */
export const labResultStatus = (
  result: Pick<LabResultResponse, 'value_numeric' | 'unit'> &
    Range & { custom_marker_id?: string | null },
  fallback: FallbackRange
): LabRangeStatus => {
  if (result.value_numeric === null) return 'unknown';
  const { low, high } = effectiveLabRange(result, fallback);
  return labRangeStatus(result.value_numeric, low, high);
};

function compareLabResults(a: LabResultResponse, b: LabResultResponse) {
  return (
    a.entry_date.localeCompare(b.entry_date) ||
    (a.collected_time ?? '').localeCompare(b.collected_time ?? '') ||
    (a.report_created_at ?? a.created_at ?? '').localeCompare(
      b.report_created_at ?? b.created_at ?? ''
    ) ||
    (a.report_id ?? a.id).localeCompare(b.report_id ?? b.id) ||
    (a.report_position ?? -1) - (b.report_position ?? -1) ||
    a.id.localeCompare(b.id)
  );
}

export type LabHistoryPoint = {
  day: string;
  value: number;
  /** Whether the sample was taken fasting; null when not recorded. */
  fasting: boolean | null;
};

/**
 * The results a chart plots, oldest first; text-only results are
 * dropped. Given a unit, results in another unit are left out too, since
 * values in different units do not share a scale. On a given day, timed results
 * follow date-only results. Break ties in reverse of the newest-first API.
 *
 * A blank can only be plotted for a confirmed unitless custom marker.
 * A range unit alone is never evidence of a result's unit.
 */
export const labPlottedResults = (
  results: LabResultResponse[],
  unit = results.find((r) => r.value_numeric !== null && r.unit.trim())?.unit,
  marker?: FallbackRange | string
): LabResultResponse[] => {
  const unitlessId =
    !unit?.trim() &&
    marker &&
    typeof marker !== 'string' &&
    !results.some((r) => r.unit.trim())
      ? unitlessMarkerId(marker)
      : null;
  return results
    .filter((r) => {
      if (r.value_numeric === null) return false;
      if (!r.unit.trim())
        return unitlessId !== null && r.custom_marker_id === unitlessId;
      return sameLabUnit(r.unit, unit, r.marker_key);
    })
    .sort(compareLabResults);
};

const chartPoints = (plotted: LabResultResponse[]): LabHistoryPoint[] =>
  plotted.map((r) => ({
    day: r.entry_date,
    value: r.value_numeric as number,
    fasting: r.fasting ?? null,
  }));

export const labHistoryPoints = (
  results: LabResultResponse[],
  unit?: string,
  marker?: FallbackRange | string
): LabHistoryPoint[] => chartPoints(labPlottedResults(results, unit, marker));

/** Check for a known unit before filtering. Choose the chart scale afterwards. */
export function labMarkerHistory(
  allResults: LabResultResponse[],
  marker: LabMarker | null | undefined,
  filter: LabFastingFilter
) {
  const hasFasting = allResults.some((r) => r.fasting != null);
  const results = hasFasting
    ? allResults.filter((r) => matchesLabFastingFilter(r, filter))
    : allResults;
  const fallback: FallbackRange = marker
    ? {
        ...marker,
        hasUnitHistory: allResults.length
          ? allResults.some((r) => r.unit.trim())
          : undefined,
      }
    : { ref_range_low: null, ref_range_high: null };
  const plotted = labPlottedResults(results, undefined, fallback);
  const lastPlotted = plotted.at(-1);
  return {
    results,
    hasFasting,
    fallback,
    lastPlotted,
    unitless: unitlessMarkerId(fallback) !== null,
    points: chartPoints(plotted),
    notPlotted:
      results.filter((r) => r.value_numeric !== null).length - plotted.length,
    range: lastPlotted
      ? effectiveLabRange(lastPlotted, fallback)
      : { low: null, high: null },
  };
}

/** Profile gender as a lab sex; anything else (unset, other) is unknown. */
export const labSexFromGender = (
  gender: string | null | undefined
): LabSex | null => (gender === 'male' || gender === 'female' ? gender : null);

/**
 * The markers to list: one per built-in preset that has a result, and every
 * custom marker (with or without results), newest result first.
 */
export const buildLabMarkers = (
  customMarkers: LabMarkerResponse[],
  latestResults: LabResultResponse[],
  labels: LabMarkerLabels = {},
  sex: LabSex | null = null
): LabMarker[] => {
  const markers: LabMarker[] = [];

  for (const result of latestResults) {
    if (result.marker_key === null) continue;
    const preset = presetByKey(result.marker_key);
    if (!preset) continue;
    const range = labPresetRange(preset, sex);
    markers.push({
      id: builtinMarkerId(preset.key),
      markerKey: preset.key,
      markerId: null,
      name: labPresetName(preset, labels),
      unit: result.unit || preset.unit,
      ref_range_low: range.low,
      ref_range_high: range.high,
      ref_range_unit: preset.unit,
      latest: result,
    });
  }

  for (const custom of customMarkers) {
    const latest =
      latestResults.find((r) => r.custom_marker_id === custom.id) ?? null;
    markers.push({
      id: customMarkerId(custom.id),
      markerKey: null,
      markerId: custom.id,
      name: custom.name,
      unit: latest?.unit || custom.unit,
      ref_range_low: custom.ref_range_low,
      ref_range_high: custom.ref_range_high,
      ref_range_unit: custom.unit,
      latest,
    });
  }

  return markers.sort((a, b) => {
    const byDate = (b.latest?.entry_date ?? '').localeCompare(
      a.latest?.entry_date ?? ''
    );
    return byDate !== 0 ? byDate : a.name.localeCompare(b.name);
  });
};

/**
 * The markers a merge can keep: the listed ones, plus every built-in marker
 * that has no result yet, so a name can be merged into a built-in marker the
 * user has not used.
 */
export const labMergeDestinations = (
  markers: LabMarker[],
  labels: LabMarkerLabels = {},
  sex: LabSex | null = null
): LabMarker[] => {
  const listed = new Set(markers.map((m) => m.id));
  const unused: LabMarker[] = [];
  for (const preset of LAB_MARKER_PRESETS) {
    const id = builtinMarkerId(preset.key);
    if (listed.has(id)) continue;
    const range = labPresetRange(preset, sex);
    unused.push({
      id,
      markerKey: preset.key,
      markerId: null,
      name: labPresetName(preset, labels),
      unit: preset.unit,
      ref_range_low: range.low,
      ref_range_high: range.high,
      ref_range_unit: preset.unit,
      latest: null,
    });
  }
  return [...markers, ...unused.sort((a, b) => a.name.localeCompare(b.name))];
};

/** One row of the marker picker: a built-in preset or one of the user's own. */
export type LabPickerOption =
  | { kind: 'preset'; preset: LabMarkerPreset }
  | { kind: 'custom'; marker: LabMarker };

/**
 * Picker contents for a search string: the user's own markers first, then the
 * built-in presets. Presets match on their localized name, English name and
 * aliases. A marker whose name or alias is exactly the search comes first, so
 * a picker that shows only the first results still offers it.
 */
export const buildLabPickerOptions = (
  markers: LabMarker[],
  query: string,
  labels: LabMarkerLabels = {}
): LabPickerOption[] => {
  const needle = foldLabMarkerName(query);
  const matches = (text: string) =>
    needle === '' || foldLabMarkerName(text).includes(needle);

  const custom = markers
    .filter((m) => m.markerId !== null && matches(m.name))
    .sort((a, b) => a.name.localeCompare(b.name));

  const presets = LAB_MARKER_PRESETS.filter(
    (p) =>
      matches(labPresetName(p, labels)) ||
      matches(p.displayName) ||
      p.aliases.some((alias) => matches(alias))
  ).sort((a, b) =>
    labPresetName(a, labels).localeCompare(labPresetName(b, labels))
  );

  const options: LabPickerOption[] = [
    ...custom.map((marker) => ({ kind: 'custom' as const, marker })),
    ...presets.map((preset) => ({ kind: 'preset' as const, preset })),
  ];
  if (needle === '') return options;
  const exact = (text: string) => foldLabMarkerName(text) === needle;
  const isExact = (option: LabPickerOption) =>
    option.kind === 'custom'
      ? exact(option.marker.name)
      : exact(labPresetName(option.preset, labels)) ||
        exact(option.preset.displayName) ||
        option.preset.aliases.some(exact);
  return [
    ...options.filter(isExact),
    ...options.filter((option) => !isExact(option)),
  ];
};

/** The unit and range a new result for a preset starts from. */
export const labPresetDefaults = (
  preset: LabMarkerPreset,
  sex: LabSex | null = null
) => {
  const range = labPresetRange(preset, sex);
  return {
    unit: preset.unit,
    ref_range_low: range.low,
    ref_range_high: range.high,
  };
};

/** The fasting states a person can filter results by. */
export type LabFastingFilter = 'all' | 'fasting' | 'not_fasting';

/** Whether a result passes the fasting filter; "not recorded" shows only under all. */
export const matchesLabFastingFilter = (
  result: Pick<LabResultResponse, 'fasting'>,
  filter: LabFastingFilter
): boolean => {
  if (filter === 'all') return true;
  if (filter === 'fasting') return result.fasting === true;
  return result.fasting === false;
};

/** One test day: every result taken that day. */
export interface LabResultDay {
  date: string;
  results: LabResultResponse[];
}

/**
 * Results grouped by test day, newest day first. Results of a day keep the
 * order they were entered in.
 */
export const labResultsByDate = (
  results: LabResultResponse[]
): LabResultDay[] => {
  const byDate = new Map<string, LabResultResponse[]>();
  for (const result of results) {
    const day = byDate.get(result.entry_date);
    if (day) day.push(result);
    else byDate.set(result.entry_date, [result]);
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, dayResults]) => ({
      date,
      results: [...dayResults].sort(compareLabResults),
    }));
};

/** The id the screens use for a marker ref (`builtin:<key>` or `custom:<uuid>`). */
export const labMarkerIdFromRef = (ref: LabMarkerRef): string =>
  ref.marker_key
    ? builtinMarkerId(ref.marker_key)
    : customMarkerId(ref.custom_marker_id as string);

/** The marker ref for a screen marker. */
export const labMarkerRef = (
  marker: Pick<LabMarker, 'markerKey' | 'markerId'>
): LabMarkerRef =>
  marker.markerKey
    ? { marker_key: marker.markerKey }
    : { custom_marker_id: marker.markerId };

/** The marker id of a result (`builtin:<key>` or `custom:<uuid>`). */
export const labResultMarkerId = (
  result: Pick<LabResultResponse, 'marker_key' | 'custom_marker_id'>
): string =>
  result.marker_key
    ? builtinMarkerId(result.marker_key)
    : customMarkerId(result.custom_marker_id as string);

/** What alias resolution needs from an alias (or a built-in marker's own name). */
export type LabMarkerAliasLookup = Pick<
  LabMarkerAliasResponse,
  'alias_name' | 'alias_marker_key' | 'marker_key' | 'custom_marker_id'
>;
type AliasLookup = LabMarkerAliasLookup;

/**
 * The marker a result goes to when the user merged its marker into another:
 * first by the name the report printed (any case), then by the built-in
 * marker that name matched. Null when no alias applies. An alias never points
 * at itself, so one lookup is enough.
 */
export const resolveLabMarkerAlias = (
  aliases: readonly AliasLookup[],
  name: string | null | undefined,
  markerKey: string | null | undefined
): LabMarkerRef | null => {
  const needle = name?.trim().toLowerCase();
  const hit =
    (needle
      ? aliases.find((a) => a.alias_name?.toLowerCase() === needle)
      : undefined) ??
    (markerKey
      ? aliases.find((a) => a.alias_marker_key === markerKey)
      : undefined);
  if (!hit) return null;
  return hit.marker_key
    ? { marker_key: hit.marker_key }
    : { custom_marker_id: hit.custom_marker_id };
};

/**
 * The marker labels with the user's own names for built-in markers in place
 * of the catalog names.
 */
export const withLabMarkerNames = (
  labels: LabMarkerLabels,
  names: readonly Pick<LabMarkerNameResponse, 'marker_key' | 'display_name'>[]
): LabMarkerLabels =>
  names.length === 0
    ? labels
    : {
        ...labels,
        ...Object.fromEntries(names.map((n) => [n.marker_key, n.display_name])),
      };

/**
 * The aliases to resolve imported names with: the merge aliases, and the
 * user's own name for each renamed built-in marker, so a report printing that
 * name lands on the built-in marker.
 */
export const labMarkerAliasLookups = (
  aliases: readonly LabMarkerAliasLookup[],
  names: readonly Pick<
    LabMarkerNameResponse,
    'marker_key' | 'display_name'
  >[] = []
): LabMarkerAliasLookup[] => [
  ...aliases,
  ...names
    .filter(
      (n) =>
        !aliases.some(
          (a) => a.alias_name?.toLowerCase() === n.display_name.toLowerCase()
        )
    )
    .map((n) => ({
      alias_name: n.display_name,
      alias_marker_key: null,
      marker_key: n.marker_key,
      custom_marker_id: null,
    })),
];
