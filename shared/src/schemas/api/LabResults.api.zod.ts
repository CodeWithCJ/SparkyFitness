import { z } from 'zod';
import { labReportOriginSchema } from '../database/LabReports.zod.ts';
import { LAB_MARKER_PRESETS } from '../../constants/labMarkers.ts';
import { calendarDaySchema } from './calendarDay.zod.ts';

const BUILT_IN_MARKER_KEYS = new Set(LAB_MARKER_PRESETS.map((p) => p.key));

export const labResultSourceSchema = z.enum(['manual', 'report', 'fhir']);
export type LabResultSource = z.infer<typeof labResultSourceSchema>;

export const dateStringSchema = calendarDaySchema;
export const LAB_UNIT_MAX_LENGTH = 40;
const labText = z
  .string()
  .refine((value) => !value.includes('\0'), 'Remove the null character');
export const unitSchema = labText.trim().max(LAB_UNIT_MAX_LENGTH);
/** The longest name one of the user's own markers can have. */
export const LAB_MARKER_NAME_MAX_LENGTH = 120;

/**
 * Whether the sample was taken fasting. Null is "not recorded", which is not
 * the same as "not fasting": results saved before the flag existed have none.
 */
export const labFastingSchema = z.boolean().nullable();
export const rangeBoundSchema = z.number().finite().nullable().optional();

type RangeFields = {
  ref_range_low?: number | null;
  ref_range_high?: number | null;
};

const refRangeOrdered = (body: RangeFields): boolean =>
  body.ref_range_low == null ||
  body.ref_range_high == null ||
  body.ref_range_low <= body.ref_range_high;

const refRangeOrderedIssue = {
  message: 'ref_range_low must not exceed ref_range_high',
  path: ['ref_range_low'],
};

export const createLabMarkerBodySchema = z
  .object({
    name: labText.trim().min(1).max(LAB_MARKER_NAME_MAX_LENGTH),
    unit: unitSchema.default(''),
    ref_range_low: rangeBoundSchema,
    ref_range_high: rangeBoundSchema,
  })
  .refine(refRangeOrdered, refRangeOrderedIssue);
export type CreateLabMarkerBody = z.infer<typeof createLabMarkerBodySchema>;

export const updateLabMarkerBodySchema = z
  .object({
    name: labText.trim().min(1).max(LAB_MARKER_NAME_MAX_LENGTH).optional(),
    unit: unitSchema.optional(),
    ref_range_low: rangeBoundSchema,
    ref_range_high: rangeBoundSchema,
  })
  .refine(refRangeOrdered, refRangeOrderedIssue);
export type UpdateLabMarkerBody = z.infer<typeof updateLabMarkerBodySchema>;

export const labMarkerResponseSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  name: z.string(),
  unit: z.string(),
  ref_range_low: z.number().nullable(),
  ref_range_high: z.number().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type LabMarkerResponse = z.infer<typeof labMarkerResponseSchema>;

const resultFields = z.object({
  marker_key: z
    .string()
    .refine((key) => BUILT_IN_MARKER_KEYS.has(key), 'unknown marker_key')
    .nullable()
    .optional(),
  custom_marker_id: z.string().uuid().nullable().optional(),
  /**
   * One of the user's own markers by name, reused when one has that name
   * (any case) and created with this result's unit and range otherwise, in
   * the same transaction as the result.
   */
  custom_marker_name: labText
    .trim()
    .min(1)
    .max(LAB_MARKER_NAME_MAX_LENGTH)
    .nullable()
    .optional(),
  entry_date: dateStringSchema,
  value_numeric: z.number().finite().nullable().optional(),
  value_text: labText.trim().min(1).max(200).nullable().optional(),
  unit: unitSchema.default(''),
  ref_range_low: rangeBoundSchema,
  ref_range_high: rangeBoundSchema,
  lab_name: labText.trim().max(200).nullable().optional(),
  notes: labText.trim().max(2000).nullable().optional(),
  fasting: labFastingSchema.optional(),
  source: labResultSourceSchema.default('manual'),
});

const hasOneMarker = (
  body: Pick<
    z.infer<typeof resultFields>,
    'marker_key' | 'custom_marker_id' | 'custom_marker_name'
  >
) =>
  [body.marker_key, body.custom_marker_id, body.custom_marker_name].filter(
    (value) => value != null
  ).length === 1;
const markerIssue = {
  message:
    'Provide exactly one of marker_key, custom_marker_id or custom_marker_name',
  path: ['marker_key'],
};

export const createLabResultBodySchema = resultFields
  .refine(hasOneMarker, markerIssue)
  .refine((body) => body.value_numeric != null || body.value_text != null, {
    message: 'Provide value_numeric or value_text',
    path: ['value_numeric'],
  })
  .refine(refRangeOrdered, refRangeOrderedIssue);
export type CreateLabResultBody = z.infer<typeof createLabResultBodySchema>;

const collectionTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const groupedLabResultFields = resultFields
  .extend({ explicit_marker: z.boolean().optional() })
  .omit({ entry_date: true, lab_name: true, source: true })
  .extend({ unit: unitSchema.optional() })
  .strict()
  .refine(hasOneMarker, markerIssue)
  .refine(refRangeOrdered, refRangeOrderedIssue);
const groupedLabResultSchema = groupedLabResultFields
  .safeExtend({ unit: resultFields.shape.unit })
  .refine((row) => (row.value_numeric != null) !== (row.value_text != null), {
    path: ['value_numeric'],
    message: 'Provide exactly one numeric or text value',
  });

// Older entry clients could store a numeric value with a text qualifier.
// A report correction can retain both. New rows still require exactly one.
const editedLabResultSchema = groupedLabResultFields
  .safeExtend({
    id: z.string().uuid().optional(),
  })
  .refine(
    (row) =>
      row.id
        ? row.value_numeric != null || row.value_text != null
        : (row.value_numeric != null) !== (row.value_text != null),
    {
      path: ['value_numeric'],
      message: 'Provide a result value. New rows accept only one value.',
    }
  );

export const createLabReportBodySchema = z.strictObject({
  client_request_id: z.string().uuid(),
  entry_date: dateStringSchema,
  collected_time: collectionTime.nullable().optional(),
  lab_name: resultFields.shape.lab_name,
  results: z.array(groupedLabResultSchema).min(1).max(200),
});
export type CreateLabReportBody = z.infer<typeof createLabReportBodySchema>;

const reportRevision = z.number().int().positive();

/**
 * A result's values, and optionally the marker it belongs to: send
 * `marker_key` or `custom_marker_id` (not both) to move one misfiled result to
 * another marker. The result keeps its own unit and range.
 */
export const updateLabResultBodySchema = z
  .object({
    /** When editing a linked result, reject a stale report snapshot. */
    report_revision: reportRevision.optional(),
    marker_key: z
      .string()
      .refine((key) => BUILT_IN_MARKER_KEYS.has(key), 'unknown marker_key')
      .optional(),
    custom_marker_id: z.string().uuid().optional(),
    entry_date: dateStringSchema.optional(),
    value_numeric: z.number().finite().nullable().optional(),
    value_text: labText.trim().min(1).max(200).nullable().optional(),
    unit: unitSchema.optional(),
    ref_range_low: rangeBoundSchema,
    ref_range_high: rangeBoundSchema,
    lab_name: labText.trim().max(200).nullable().optional(),
    notes: labText.trim().max(2000).nullable().optional(),
    fasting: labFastingSchema.optional(),
  })
  .refine(
    (body) =>
      body.marker_key === undefined || body.custom_marker_id === undefined,
    {
      message: 'Provide at most one of marker_key or custom_marker_id',
      path: ['marker_key'],
    }
  )
  .refine(refRangeOrdered, refRangeOrderedIssue);
export type UpdateLabResultBody = z.infer<typeof updateLabResultBodySchema>;

export const labResultResponseSchema = z.object({
  report_id: z.string().uuid().nullable().optional(),
  /** Only manual reports share a locked date and lab across their results. */
  report_origin: labReportOriginSchema.optional(),
  /** Optional on older servers, absent on standalone results. */
  report_revision: reportRevision.optional(),
  report_created_at: z.string().nullable().optional(),
  report_position: z.number().int().nonnegative().nullable().optional(),
  collected_time: collectionTime.nullable().optional(),
  id: z.string(),
  user_id: z.string(),
  marker_key: z.string().nullable(),
  custom_marker_id: z.string().nullable(),
  entry_date: z.string(),
  value_numeric: z.number().nullable(),
  value_text: z.string().nullable(),
  unit: z.string(),
  /** Only on /latest. For comparisons, never a substitute for this result's unit. */
  latest_numeric_unit: z.string().nullable().optional(),
  /** Only on /latest. Includes text results and rows outside the history page. */
  has_unit_history: z.boolean().optional(),
  ref_range_low: z.number().nullable(),
  ref_range_high: z.number().nullable(),
  lab_name: z.string().nullable(),
  notes: z.string().nullable(),
  /** Missing from servers older than the flag; read it as not recorded. */
  fasting: labFastingSchema.optional(),
  source: labResultSourceSchema,
  created_at: z.string(),
  updated_at: z.string(),
});
export type LabResultResponse = z.infer<typeof labResultResponseSchema>;

export const labResultListQuerySchema = z
  .object({
    markerKey: z.string().min(1).optional(),
    markerId: z.string().uuid().optional(),
    startDate: dateStringSchema.optional(),
    endDate: dateStringSchema.optional(),
    limit: z.coerce.number().int().min(1).max(5000).default(1000),
  })
  .refine((q) => !(q.markerKey && q.markerId), {
    message: 'Use markerKey or markerId, not both',
    path: ['markerKey'],
  });
export type LabResultListQuery = z.infer<typeof labResultListQuerySchema>;

const importResultSchema = z
  .object({
    /** A built-in marker, or... */
    marker_key: z
      .string()
      .refine((key) => BUILT_IN_MARKER_KEYS.has(key), 'unknown marker_key')
      .nullable()
      .optional(),
    /** ...the name of one of the user's own markers, created when it is new. */
    marker_name: labText
      .trim()
      .min(1)
      .max(LAB_MARKER_NAME_MAX_LENGTH)
      .nullable()
      .optional(),
    /**
     * The person picked this marker in the review, so the marker is used as
     * given and merged names are not applied to it.
     */
    explicit_marker: z.boolean().optional(),
    value_numeric: z.number().finite(),
    unit: unitSchema.default(''),
    ref_range_low: rangeBoundSchema,
    ref_range_high: rangeBoundSchema,
    /** Overrides the report's `fasting` for this one result. */
    fasting: labFastingSchema.optional(),
  })
  .refine(
    (result) => (result.marker_key != null) !== (result.marker_name != null),
    {
      message: 'Provide exactly one of marker_key or marker_name',
      path: ['marker_key'],
    }
  )
  .refine(refRangeOrdered, refRangeOrderedIssue);

/** POST /api/v2/lab-results/imports: the reviewed results of one lab report. */
export const importLabReportBodySchema = z.object({
  /**
   * A key the client makes once per reviewed report and sends again when it
   * retries the same save. A key already used by this user returns the report
   * it saved. A retired key or a different report origin returns 409.
   */
  client_request_id: z.string().uuid().nullable().optional(),
  lab_name: labText.trim().max(200).nullable().optional(),
  /** The test date, `YYYY-MM-DD`; every result of the report gets it. */
  entry_date: dateStringSchema,
  /** Whether the report's samples were taken fasting; each result can override it. */
  fasting: labFastingSchema.optional(),
  results: z.array(importResultSchema).min(1).max(200),
});
export type ImportLabReportBody = z.infer<typeof importLabReportBodySchema>;

export const labReportResponseSchema = z.object({
  collected_time: collectionTime.nullable().optional(),
  origin: labReportOriginSchema.optional(),
  revision: z.number().int().positive().optional(),
  id: z.string(),
  user_id: z.string(),
  lab_name: z.string().nullable(),
  collected_on: z.string().nullable(),
  created_at: z.string(),
});
export type LabReportResponse = z.infer<typeof labReportResponseSchema>;

export const importLabReportResponseSchema = z.object({
  report: labReportResponseSchema,
  results: z.array(labResultResponseSchema),
});
export type ImportLabReportResponse = z.infer<
  typeof importLabReportResponseSchema
>;

/** What a delete of imports or of one built-in marker's results removed. */
export const deleteLabImportsResponseSchema = z.object({
  reports: z.number().int(),
  results: z.number().int(),
  /** The user's own markers deleted because the delete left them with no results. */
  markers: z.number().int(),
});
export type DeleteLabImportsResponse = z.infer<
  typeof deleteLabImportsResponseSchema
>;

export const deleteMarkerResultsResponseSchema = z.object({
  results: z.number().int(),
});
export type DeleteMarkerResultsResponse = z.infer<
  typeof deleteMarkerResultsResponseSchema
>;

export const labReportListQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(2147483647).default(0),
});
export type LabReportListQuery = z.infer<typeof labReportListQuerySchema>;

export const savedLabReportSchema = labReportResponseSchema.required({
  origin: true,
  revision: true,
  collected_time: true,
});
export const labReportSummarySchema = savedLabReportSchema.extend({
  result_count: z.number().int().positive(),
  marker_ids: z.array(z.string()).max(3),
});
export type LabReportSummary = z.infer<typeof labReportSummarySchema>;
export const labReportDetailSchema = importLabReportResponseSchema.extend({
  report: savedLabReportSchema,
});
export type LabReportDetail = z.infer<typeof labReportDetailSchema>;

export const deleteLabReportBodySchema = z.strictObject({
  revision: reportRevision,
});
/** The complete ordered result set. Retain a row with its ID, omit it to remove it. */
export const updateLabReportBodySchema = z
  .strictObject({
    revision: reportRevision,
    entry_date: dateStringSchema.optional(),
    lab_name: resultFields.shape.lab_name,
    collected_time: collectionTime.nullable().optional(),
    results: z.array(editedLabResultSchema).min(1).max(200),
  })
  .refine(
    ({ results }) => {
      const ids = results.flatMap((row) =>
        row.id ? [row.id.toLowerCase()] : []
      );
      return new Set(ids).size === ids.length;
    },
    { path: ['results'], message: 'A saved result may appear only once' }
  );
export type UpdateLabReportBody = z.infer<typeof updateLabReportBodySchema>;
const builtInMarkerKeySchema = z
  .string()
  .refine((key) => BUILT_IN_MARKER_KEYS.has(key), 'unknown marker_key');

/** A marker: a built-in one by key, or one of the user's own by id. */
export const labMarkerRefSchema = z
  .object({
    marker_key: builtInMarkerKeySchema.nullable().optional(),
    // Lower case, as the database returns ids, so two spellings of one id
    // are the same marker.
    custom_marker_id: z
      .string()
      .uuid()
      .transform((id) => id.toLowerCase())
      .nullable()
      .optional(),
  })
  .refine(
    (ref) => (ref.marker_key != null) !== (ref.custom_marker_id != null),
    {
      message: 'Provide exactly one of marker_key or custom_marker_id',
      path: ['marker_key'],
    }
  );
export type LabMarkerRef = z.infer<typeof labMarkerRefSchema>;

/** The same marker, whichever way it is named. */
export const sameLabMarkerRef = (a: LabMarkerRef, b: LabMarkerRef): boolean =>
  (a.marker_key ?? null) === (b.marker_key ?? null) &&
  (a.custom_marker_id ?? null) === (b.custom_marker_id ?? null);

/**
 * POST /api/v2/lab-results/markers/merge: moves every result of the sources
 * onto the target, deletes the sources that are the user's own markers, and
 * remembers each source's name so later imports land on the target.
 */
export const mergeLabMarkersBodySchema = z
  .object({
    target: labMarkerRefSchema,
    sources: z.array(labMarkerRefSchema).min(1).max(50),
    /** Report what the merge would do without changing anything. */
    dry_run: z.boolean().default(false),
  })
  .refine(
    (body) => !body.sources.some((s) => sameLabMarkerRef(s, body.target)),
    { message: 'A marker cannot be merged into itself', path: ['sources'] }
  );
export type MergeLabMarkersBody = z.infer<typeof mergeLabMarkersBodySchema>;

export const mergeLabMarkersResponseSchema = z.object({
  dry_run: z.boolean(),
  /** Results moved onto the target (or that would be). */
  moved: z.number().int(),
  /** The user's own markers deleted because they were merged away. */
  deleted_markers: z.number().int(),
  /** Units among the moved results that are not the target's unit. Not converted. */
  unit_conflicts: z.array(
    z.object({ unit: z.string(), count: z.number().int() })
  ),
  /** Days that will have more than one result of the target after the merge. */
  same_day: z.array(
    z.object({ entry_date: z.string(), count: z.number().int() })
  ),
});
export type MergeLabMarkersResponse = z.infer<
  typeof mergeLabMarkersResponseSchema
>;

/**
 * Another name for a marker, remembered when a marker was merged into it. An
 * import whose result has the alias name (any case), or is matched to the
 * alias built-in marker, is saved to the target marker instead.
 */
export const labMarkerAliasResponseSchema = z.object({
  id: z.string(),
  /** The name a report may print, when the alias is a name. */
  alias_name: z.string().nullable(),
  /** The built-in marker that now points elsewhere, when the alias is one. */
  alias_marker_key: z.string().nullable(),
  /** The target: a built-in marker... */
  marker_key: z.string().nullable(),
  /** ...or one of the user's own. */
  custom_marker_id: z.string().nullable(),
  created_at: z.string(),
});
export type LabMarkerAliasResponse = z.infer<
  typeof labMarkerAliasResponseSchema
>;

/** PUT /api/v2/lab-results/markers/names/:markerKey */
export const setLabMarkerNameBodySchema = z.object({
  display_name: labText.trim().min(1).max(120),
});
export type SetLabMarkerNameBody = z.infer<typeof setLabMarkerNameBodySchema>;

/** The user's own name for a built-in marker, shown in place of the catalog name. */
export const labMarkerNameResponseSchema = z.object({
  marker_key: z.string(),
  display_name: z.string(),
  updated_at: z.string(),
});
export type LabMarkerNameResponse = z.infer<typeof labMarkerNameResponseSchema>;

/** Whether `key` is a built-in marker. */
export const isBuiltInLabMarkerKey = (key: string): boolean =>
  BUILT_IN_MARKER_KEYS.has(key);
