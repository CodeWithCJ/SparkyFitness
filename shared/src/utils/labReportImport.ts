import {
  LAB_MARKER_PRESETS,
  labNameFasting,
  labPresetRange,
  type LabMarkerPreset,
  type LabSex,
} from '../constants/labMarkers.ts';
import {
  LAB_MARKER_NAME_MAX_LENGTH,
  LAB_UNIT_MAX_LENGTH,
  type ImportLabReportBody,
} from '../schemas/api/LabResults.api.zod.ts';
import type { LabReportScanResult } from '../schemas/api/LabReportScan.api.zod.ts';
import {
  buildLabPickerOptions,
  labComparisonUnit,
  labMarkerAliasLookups,
  labPresetName,
  parseRangeBound,
  resolveLabMarkerAlias,
  sameLabUnit,
  type LabMarker,
  type LabMarkerAliasLookup,
  type LabMarkerLabels,
} from './labResults.ts';

/**
 * Why a scanned result cannot be imported: its marker is already in the
 * report, or it would make a marker with a name too long to save.
 */
export type LabImportBlock = 'duplicate' | 'name_too_long' | 'unit_too_long';

/** Something to check before saving, which does not stop the import. */
export type LabImportWarning = 'unit_differs';

export interface RangeBounds {
  low: number | null;
  high: number | null;
}

/** A marker picked in the review in place of the one the scan matched. */
export type LabImportMarkerChoice =
  { kind: 'builtin'; key: string } | { kind: 'custom'; name: string };

/**
 * The corrections made to one scanned result in the review. A field left out
 * keeps what the scan and the marker give.
 */
export interface LabImportEdit {
  marker?: LabImportMarkerChoice;
  unit?: string;
  /** First accepted unit for printed bounds when the scan had no unit. */
  firstUnit?: string;
  range?: RangeBounds;
  /** A bound edited against an implicit unit must follow that scale. */
  rangeUnit?: string;
}

export interface LabImportRow {
  /** Stable key within one scan. */
  key: string;
  result: LabReportScanResult;
  /** Shown as the row title. */
  title: string;
  /** What the result is saved to. */
  target:
    | { kind: 'builtin'; preset: LabMarkerPreset }
    | { kind: 'custom'; name: string; existing: boolean };
  /** The unit saved with the result: the printed or corrected unit, blank if unknown. */
  unit: string;
  /** The unit of the marker's earlier results, when it has any. */
  earlierUnit: string | null;
  /** The reference range saved with the result. */
  range: RangeBounds;
  /** The range the report printed, when it printed one. */
  reportRange: RangeBounds | null;
  blocked: LabImportBlock | null;
  warning: LabImportWarning | null;
  /** Set when the person picked the marker in the review. */
  explicit?: boolean;
  /**
   * Whether the report marks this result as fasting or not (the AI read it, or
   * the printed name says so); null when it does not say.
   */
  fasting: boolean | null;
}

/** Built-in markers that are fasting by definition. */
const FASTING_PRESET_KEYS = new Set(['fasting_glucose', 'fasting_insulin']);

const presetByKey = (key: string | null): LabMarkerPreset | undefined =>
  key ? LAB_MARKER_PRESETS.find((p) => p.key === key) : undefined;

export type LabImportAliases =
  | readonly LabMarkerAliasLookup[]
  | { unverified: readonly LabMarkerAliasLookup[] };

// Keep independent renames and cached merges for matching and duplicate
// detection, even when the merge lookup cannot confirm a missing unit.
export function labImportAliases(
  aliases: readonly LabMarkerAliasLookup[] | undefined,
  names: Parameters<typeof labMarkerAliasLookups>[1],
  resolved: boolean
): LabImportAliases {
  const lookups = labMarkerAliasLookups(aliases ?? [], names);
  return resolved ? lookups : { unverified: lookups };
}

// Resolve both the preview and its editable bounds against the current
// aliases. The row handed to a screen can predate a completed alias lookup.
function importTarget(
  result: LabReportScanResult,
  choice: LabImportMarkerChoice | undefined,
  aliases: LabImportAliases
) {
  const pending = 'unverified' in aliases;
  const alias = choice
    ? null
    : resolveLabMarkerAlias(
        pending ? aliases.unverified : aliases,
        result.name.trim(),
        result.marker_key
      );
  const key = choice
    ? choice.kind === 'builtin'
      ? choice.key
      : null
    : alias
      ? (alias.marker_key ?? null)
      : result.marker_key;
  // Reports often omit the unit for this dimensionless built-in. Only
  // infer it once we know the target, or the person picked it explicitly.
  const ratio =
    key === 'bun_creatinine_ratio' && (choice !== undefined || !pending);
  const implicitUnit =
    result.unit?.trim() || (ratio ? (presetByKey(key)?.unit ?? '') : '');
  return { key, customId: alias?.custom_marker_id, implicitUnit };
}

/** One row, before results for the same marker are compared. */
const planRow = (
  key: string,
  result: LabReportScanResult,
  markers: LabMarker[],
  labels: LabMarkerLabels,
  sex: LabSex | null,
  edit: LabImportEdit,
  aliases: LabImportAliases = []
): LabImportRow & { identity: string } => {
  const reportRange: RangeBounds | null =
    result.ref_low !== null || result.ref_high !== null
      ? { low: result.ref_low, high: result.ref_high }
      : null;
  const printedUnit = result.unit?.trim() ?? '';

  const choice = edit.marker;
  const resolved = importTarget(result, choice, aliases);
  const aliasCustom = resolved.customId
    ? markers.find((m) => m.markerId === resolved.customId)
    : undefined;
  const preset = presetByKey(resolved.key);
  const name = (choice?.kind === 'custom' ? choice.name : result.name).trim();
  const custom = preset
    ? undefined
    : (aliasCustom ??
      markers.find(
        (m) =>
          m.markerId !== null && m.name.toLowerCase() === name.toLowerCase()
      ));

  let title: string;
  let target: LabImportRow['target'];
  let identity: string;
  let earlierUnit: string | null;
  let defaultRange: RangeBounds;
  let defaultRangeUnit: string;
  if (preset) {
    const earlier = markers.find((m) => m.markerKey === preset.key);
    title = labPresetName(preset, labels);
    target = { kind: 'builtin', preset };
    identity = `key:${preset.key}`;
    earlierUnit = labComparisonUnit(earlier?.latest);
    const range = labPresetRange(preset, sex);
    defaultRange = { low: range.low, high: range.high };
    defaultRangeUnit = preset.unit;
  } else {
    title = custom?.name ?? name;
    target = {
      kind: 'custom',
      name: custom?.name ?? name,
      existing: !!custom,
    };
    identity = `name:${(custom?.name ?? name).toLowerCase()}`;
    earlierUnit = labComparisonUnit(custom?.latest);
    defaultRange = {
      low: custom?.ref_range_low ?? null,
      high: custom?.ref_range_high ?? null,
    };
    defaultRangeUnit = custom?.ref_range_unit ?? '';
  }

  const unit = edit.unit?.trim() ?? resolved.implicitUnit;
  const editedRange =
    !edit.rangeUnit || sameLabUnit(edit.rangeUnit, unit, resolved.key)
      ? edit.range
      : undefined;
  const rangeUnit = printedUnit || edit.firstUnit || edit.rangeUnit;
  const printedRangeApplies =
    !rangeUnit || sameLabUnit(rangeUnit, unit, preset?.key);
  const fallbackRange =
    unit && sameLabUnit(unit, defaultRangeUnit, preset?.key)
      ? defaultRange
      : { low: null, high: null };

  return {
    key,
    identity,
    ...(choice ? { explicit: true } : {}),
    result,
    title,
    target,
    unit,
    earlierUnit,
    range:
      editedRange ??
      (reportRange === null
        ? fallbackRange
        : printedRangeApplies
          ? reportRange
          : { low: null, high: null }),
    reportRange,
    fasting:
      result.fasting ??
      labNameFasting(result.name) ??
      // From the marker the report named, so merging that marker elsewhere
      // keeps the hint; a marker picked in the review counts as well.
      (FASTING_PRESET_KEYS.has(result.marker_key ?? '') ||
      (choice !== undefined &&
        preset !== undefined &&
        FASTING_PRESET_KEYS.has(preset.key))
        ? true
        : null),
    blocked:
      target.kind === 'custom' &&
      !target.existing &&
      target.name.length > LAB_MARKER_NAME_MAX_LENGTH
        ? 'name_too_long'
        : labImportUnitTooLong(unit)
          ? 'unit_too_long'
          : null,
    warning:
      earlierUnit !== null &&
      unit !== '' &&
      !sameLabUnit(unit, earlierUnit, preset?.key)
        ? 'unit_differs'
        : null,
  };
};

/**
 * Turns scanned results into import rows. Each is matched to a built-in marker
 * (when the server recognised the name), to one of the user's own markers by
 * name, or to a new marker of that name; a marker picked in the review
 * replaces that match. It keeps the unit and the reference range the report
 * printed, unless they were corrected; with no printed range it takes the
 * marker's own. A second result for a marker already in the report is
 * blocked, and a unit that differs from the marker's earlier results is
 * flagged, not converted. A name or built-in marker the user merged into
 * another marker (`aliases`) goes to that marker instead; pass
 * `labMarkerAliasLookups` to include the names the user gave built-in
 * markers.
 */
export function planLabImport(
  results: LabReportScanResult[],
  markers: LabMarker[],
  labels: LabMarkerLabels,
  sex: LabSex | null,
  edits: Readonly<Record<string, LabImportEdit>> = {},
  aliases: LabImportAliases = []
): LabImportRow[] {
  const seen = new Set<string>();

  return results.map((result, index): LabImportRow => {
    const key = String(index);
    const { identity, ...row } = planRow(
      key,
      result,
      markers,
      labels,
      sex,
      edits[key] ?? {},
      aliases
    );
    const duplicate = seen.has(identity);
    seen.add(identity);
    return duplicate && row.blocked === null
      ? { ...row, blocked: 'duplicate' }
      : row;
  });
}

// Remember only the scale, never a stale marker match or a unit override.
// A correction made before the lookup completed may still contain one of
// the printed bounds. Bind that pair too, until the user replaces it.
function rememberLabImportUnit(
  row: LabImportRow,
  edit: LabImportEdit,
  unit: string
) {
  if (
    !row.reportRange ||
    row.result.unit?.trim() ||
    !unit ||
    edit.unit !== undefined ||
    edit.firstUnit ||
    edit.rangeUnit
  ) {
    return edit;
  }
  return {
    ...edit,
    firstUnit: unit,
    ...(edit.range ? { rangeUnit: unit } : {}),
  };
}

/** Capture inferred scales before the next lookup can fail. Preserve
 * identity when unchanged so the review can reconcile during render. */
export function rememberLabImportUnits(
  rows: readonly LabImportRow[],
  edits: Record<string, LabImportEdit>
): Record<string, LabImportEdit> {
  let next = edits;
  for (const row of rows) {
    const edit = edits[row.key] ?? {};
    const remembered = rememberLabImportUnit(row, edit, row.unit);
    if (remembered === edit) continue;
    if (next === edits) next = { ...edits };
    next[row.key] = remembered;
  }
  return next;
}

/**
 * One row as it would be planned with these corrections, for a form that
 * shows the unit and range a marker choice brings before it is applied. It is
 * not compared with the report's other rows.
 */
export function previewLabImportRow(
  row: LabImportRow,
  markers: LabMarker[],
  labels: LabMarkerLabels,
  sex: LabSex | null,
  edit: LabImportEdit,
  aliases: LabImportAliases = []
): LabImportRow {
  const { identity: _identity, ...preview } = planRow(
    row.key,
    row.result,
    markers,
    labels,
    sex,
    edit,
    aliases
  );
  return preview;
}

/**
 * Whether a row's unit is too long to save. The row forms check it on its
 * own, since a row blocked for its name is not also marked for its unit.
 */
export const labImportUnitTooLong = (unit: string): boolean =>
  unit.length > LAB_UNIT_MAX_LENGTH;

/**
 * What the marker search of a row starts with: the printed name when it finds
 * a marker, else nothing, so the whole list shows instead of only "Add as a
 * new marker" (a name like "Fasting Glucose (飯前血糖)" matches no marker as a
 * whole).
 */
export const labImportSearchStart = (
  name: string,
  markers: LabMarker[],
  labels: LabMarkerLabels = {}
): string =>
  buildLabPickerOptions(markers, name, labels).length > 0 ? name : '';

/** Where a row's result is saved, for the label on the row. */
export const labImportMarkerSource = (
  target: LabImportRow['target']
): 'builtin' | 'own' | 'new' =>
  target.kind === 'builtin' ? 'builtin' : target.existing ? 'own' : 'new';

/**
 * The corrections a row's form applies, or null while its range is not two
 * numbers with the low one not above the high one. The unit and range texts
 * are passed only once the person changed them: a field left alone keeps an
 * earlier correction or follows the marker, so a range filled in for one
 * unit is not saved under another.
 */
export function labImportEditFromForm(
  current: LabImportEdit,
  form: {
    marker?: LabImportMarkerChoice;
    unit?: string;
    /** The current scan or marker unit when the user has not set one. */
    implicitUnit?: string;
    /** The inferred scale of printed bounds before a unit or marker change. */
    inferredUnit?: string;
    range?: { low: string; high: string };
  },
  resolvedMarkerKey?: string | null
): LabImportEdit | null {
  const marker = form.marker ?? current.marker;
  const markerKey = marker
    ? marker.kind === 'builtin'
      ? marker.key
      : null
    : resolvedMarkerKey;
  const unit = form.unit ?? current.unit;
  const effectiveUnit = unit ?? form.implicitUnit;
  const originalUnit = current.unit ?? current.rangeUnit ?? form.inferredUnit;
  let range = current.range;
  if (
    effectiveUnit !== undefined &&
    originalUnit &&
    !sameLabUnit(originalUnit, effectiveUnit, markerKey)
  ) {
    range = undefined;
  }
  if (form.range) {
    const low = parseRangeBound(form.range.low);
    const high = parseRangeBound(form.range.high);
    if (
      !low.ok ||
      !high.ok ||
      (low.value !== null && high.value !== null && low.value > high.value)
    ) {
      return null;
    }
    range = { low: low.value, high: high.value };
  }
  const rangeUnit = effectiveUnit ?? current.rangeUnit;
  // Keep the first accepted scale for printed bounds, even if a later
  // edit overwrites or clears the unit.
  const firstUnit =
    current.firstUnit ??
    (effectiveUnit !== undefined &&
    originalUnit?.trim() !== effectiveUnit.trim()
      ? originalUnit?.trim()
      : undefined);
  return {
    ...(marker ? { marker } : {}),
    ...(firstUnit ? { firstUnit } : {}),
    ...(unit !== undefined ? { unit: unit.trim() } : {}),
    ...(range ? { range } : {}),
    ...(range && rangeUnit && unit === undefined ? { rangeUnit } : {}),
  };
}

/** Draft bounds belong to the unit displayed when they were typed. Keep
 * them while editing a spelling, but never apply them to another scale. */
export function labImportRowDraft(
  row: LabImportRow,
  edit: LabImportEdit,
  form: {
    marker?: LabImportMarkerChoice;
    unit?: string;
    range?: { unit: string; low: string; high: string };
  },
  aliases: LabImportAliases
) {
  const { marker, unit, range: draft } = form;
  const original = importTarget(row.result, edit.marker, aliases);
  const { key: markerKey, implicitUnit } =
    marker && marker !== edit.marker
      ? importTarget(row.result, marker, aliases)
      : original;
  // The scan can omit the unit even when the resolved marker supplies a
  // scale (BUN/Creatinine Ratio). Preserve it before applying corrections.
  // With no known scale, printed bounds can still adopt the first typed unit.
  const inferredUnit =
    row.reportRange && !row.result.unit?.trim()
      ? row.unit || original.implicitUnit || implicitUnit
      : undefined;
  // Reopening a row must not turn an untouched blank into an explicit clear.
  const effectiveUnit = unit ?? edit.unit ?? implicitUnit;
  // A mobile editor receives a snapshot. It can learn the scale while
  // open, independently of the parent review. The same applies to bounds
  // still being typed in either editor. Respect an explicitly cleared unit.
  const rememberedEdit = rememberLabImportUnit(
    row,
    edit,
    row.unit || original.implicitUnit
  );
  const boundDraft =
    draft &&
    !draft.unit &&
    unit === undefined &&
    edit.unit === undefined &&
    implicitUnit
      ? { ...draft, unit: implicitUnit }
      : undefined;
  const range =
    draft &&
    (!draft.unit.trim() || sameLabUnit(draft.unit, effectiveUnit, markerKey))
      ? draft
      : undefined;
  const fields = { marker, unit, implicitUnit, inferredUnit };
  const next = labImportEditFromForm(
    rememberedEdit,
    { ...fields, range },
    markerKey
  );
  // An invalid range blocks Apply, but the rest of the preview still updates.
  const previewEdit =
    next ??
    labImportEditFromForm(rememberedEdit, fields, markerKey) ??
    rememberedEdit;
  return { range, next, previewEdit, rememberedEdit, boundDraft };
}

/** The body for saving the included rows as one report. */
export function labImportBody(
  rows: LabImportRow[],
  options: {
    labName: string | null;
    date: string;
    values: Record<string, number>;
    /**
     * Whether the report's samples were taken fasting; null when not recorded.
     * A choice made here applies to every row; when it is null or left out,
     * a row the report marks as fasting is saved as fasting.
     */
    fasting?: boolean | null;
    /**
     * Made once per reviewed report and sent with every try to save it, so a
     * retry after a lost answer gets the saved report back, not a second copy.
     */
    clientRequestId?: string;
  }
): ImportLabReportBody {
  return {
    ...(options.clientRequestId
      ? { client_request_id: options.clientRequestId }
      : {}),
    lab_name: options.labName,
    entry_date: options.date,
    ...(options.fasting !== undefined ? { fasting: options.fasting } : {}),
    results: rows.map((row) => ({
      ...(row.target.kind === 'builtin'
        ? { marker_key: row.target.preset.key }
        : { marker_name: row.target.name }),
      ...(row.explicit ? { explicit_marker: true } : {}),
      value_numeric: options.values[row.key] ?? row.result.value,
      unit: row.unit,
      ref_range_low: row.range.low,
      ref_range_high: row.range.high,
      ...(options.fasting == null && row.fasting !== null
        ? { fasting: row.fasting }
        : {}),
    })),
  };
}
