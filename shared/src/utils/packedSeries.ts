import type { HealthMetricSamplesWriteBody } from '../schemas/api/HealthMetricSamples.api.zod.ts';
import { HEALTH_METRIC_SAMPLES_WRITE_MAX_SAMPLES } from '../schemas/api/HealthMetricSamples.api.zod.ts';
import { MAX_WORKOUT_TRACK_POINTS } from '../constants/exercise.ts';

/**
 * Long series (a GPS track, a week of heart rate) as one compact text value.
 *
 * Web application firewalls count every JSON value in a request body and may
 * refuse a request with too many (Coraza, which CrowdSec AppSec uses, stops at
 * 1,000), while one long workout holds about 30,000 (#4789). Packed, a series
 * is a single value and nothing is dropped.
 *
 * Format: `v1;<columns>;<row>;<row>...`, cells separated by commas, an empty
 * cell for a missing value, times as epoch milliseconds, text URI-encoded. For
 * example `v1;t,bpm;1785834000000,120;1785834005000,122`.
 */

/** Listed in `features` of GET /api/health-data/capabilities. */
export const PACKED_SERIES_FEATURE = 'packedSeries';

/**
 * Most JSON values the app puts in one health upload. Below 1,000, the usual
 * firewall limit, with room for how a firewall counts lists and objects.
 */
export const HEALTH_UPLOAD_VALUE_BUDGET = 900;

/** A `raw_data` record with more values than this is sent as one text value. */
const RAW_DATA_VALUE_LIMIT = 60;

const VERSION = 'v1';
const NUMBER_CELL = /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i;
const TIME_CELL = /^-?\d+$/;

type ColumnType = 'time' | 'number' | 'text';
export type PackedColumns = Readonly<Record<string, ColumnType>>;

const GPS_COLUMNS: PackedColumns = {
  t: 'time',
  lat: 'number',
  lon: 'number',
  alt: 'number',
  speed: 'number',
  hr: 'number',
  cad: 'number',
  power: 'number',
  gct: 'number',
  vo: 'number',
  stride: 'number',
  dist: 'number',
  hacc: 'number',
  vacc: 'number',
  course: 'number',
};
const HEART_RATE_COLUMNS: PackedColumns = { t: 'time', bpm: 'number' };
const LAP_COLUMNS: PackedColumns = {
  lap_index: 'number',
  start_time: 'time',
  end_time: 'time',
};

const SAMPLE_COLUMNS: Readonly<Record<string, PackedColumns>> = {
  heart_rate: HEART_RATE_COLUMNS,
  steps: { t: 'time', steps: 'number', seconds: 'number' },
  blood_glucose: { t: 'time', mmol_l: 'number', source_bundle_id: 'text' },
};

/** The workout series that are packed, each into `<field>_packed`. */
const WORKOUT_SERIES: Readonly<Record<string, PackedColumns>> = {
  gps_points: GPS_COLUMNS,
  hr_samples: HEART_RATE_COLUMNS,
  laps: LAP_COLUMNS,
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const packCell = (value: unknown, type: ColumnType): string | null => {
  if (type === 'number') {
    return typeof value === 'number' && Number.isFinite(value)
      ? String(value)
      : null;
  }
  if (typeof value !== 'string') return null;
  if (type === 'text') {
    // An empty cell already means "missing".
    if (value === '') return null;
    try {
      return encodeURIComponent(value);
    } catch {
      return null;
    }
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? String(ms) : null;
};

const unpackCell = (
  cell: string,
  type: ColumnType
): string | number | undefined => {
  if (type === 'text') {
    try {
      return decodeURIComponent(cell);
    } catch {
      return undefined;
    }
  }
  if (type === 'number') {
    const value = NUMBER_CELL.test(cell) ? Number(cell) : NaN;
    return Number.isFinite(value) ? value : undefined;
  }
  const date = new Date(TIME_CELL.test(cell) ? Number(cell) : NaN);
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
};

/**
 * The rows as one text value, or null when a row holds something the columns
 * cannot carry, so the caller sends the plain list instead of losing it.
 */
export function packSeries(
  rows: readonly unknown[],
  columns: PackedColumns
): string | null {
  const used = new Set<string>();
  for (const row of rows) {
    if (!isRecord(row)) return null;
    for (const key of Object.keys(row)) {
      if (row[key] === undefined || row[key] === null) continue;
      if (!Object.hasOwn(columns, key)) return null;
      used.add(key);
    }
  }
  const names = Object.keys(columns).filter((name) => used.has(name));
  const parts = [VERSION, names.join(',')];
  for (const row of rows as readonly Record<string, unknown>[]) {
    const cells: string[] = [];
    for (const name of names) {
      const value = row[name];
      if (value === undefined || value === null) {
        cells.push('');
        continue;
      }
      const cell = packCell(value, columns[name]!);
      if (cell === null) return null;
      cells.push(cell);
    }
    parts.push(cells.join(','));
  }
  return parts.join(';');
}

/** The rows of a packed series, or null when the text cannot be read in full. */
export function unpackSeries(
  packed: unknown,
  columns: PackedColumns,
  maxRows: number
): Record<string, string | number>[] | null {
  if (typeof packed !== 'string') return null;
  // Counted before splitting, so an oversized text never becomes a big list.
  let separators = 0;
  for (
    let at = packed.indexOf(';');
    at !== -1;
    at = packed.indexOf(';', at + 1)
  ) {
    separators += 1;
    if (separators > maxRows + 1) return null;
  }
  const [version, header, ...lines] = packed.split(';');
  if (version !== VERSION || header === undefined) return null;
  const names = header === '' ? [] : header.split(',');
  if (
    new Set(names).size !== names.length ||
    names.some((name) => !Object.hasOwn(columns, name))
  ) {
    return null;
  }
  const rows: Record<string, string | number>[] = [];
  for (const line of lines) {
    const cells = line.split(',', names.length + 1);
    if (cells.length !== Math.max(1, names.length)) return null;
    const row: Record<string, string | number> = {};
    for (let i = 0; i < names.length; i++) {
      const cell = cells[i]!;
      if (cell === '') continue;
      const value = unpackCell(cell, columns[names[i]!]!);
      if (value === undefined) return null;
      row[names[i]!] = value;
    }
    rows.push(row);
  }
  return rows;
}

/** How many values a firewall counts in this JSON, each empty list as one. */
export function countJsonValues(value: unknown): number {
  if (typeof value !== 'object' || value === null) {
    return value === undefined ? 0 : 1;
  }
  const items = Array.isArray(value) ? value : Object.values(value);
  let count = 0;
  for (const item of items) count += countJsonValues(item);
  return Math.max(1, count);
}

/** A workout record with its long series packed. Never changes `record`. */
export function packWorkoutSeries<T extends Record<string, unknown>>(
  record: T
): T {
  const out: Record<string, unknown> = { ...record };
  for (const [field, columns] of Object.entries(WORKOUT_SERIES)) {
    const rows = out[field];
    if (!Array.isArray(rows) || rows.length === 0) continue;
    const packed = packSeries(rows, columns);
    if (packed === null) continue;
    delete out[field];
    out[`${field}_packed`] = packed;
  }
  // Android's raw session can hold the phone's whole route a second time.
  if (countJsonValues(out['raw_data']) > RAW_DATA_VALUE_LIMIT) {
    out['raw_data_packed'] = JSON.stringify(out['raw_data']);
    delete out['raw_data'];
  }
  return out as T;
}

/**
 * Puts a packed workout's series back as plain lists. A packed field that
 * cannot be read stays, so the caller can refuse the record
 * (`unreadablePackedField`).
 */
export function unpackWorkoutSeries(
  record: Record<string, unknown>
): Record<string, unknown> {
  if (packedFieldsOf(record).length === 0) return record;
  const out = { ...record };
  for (const [field, columns] of Object.entries(WORKOUT_SERIES)) {
    const rows = unpackSeries(
      out[`${field}_packed`],
      columns,
      MAX_WORKOUT_TRACK_POINTS
    );
    if (rows === null) continue;
    delete out[`${field}_packed`];
    out[field] = rows;
  }
  if (typeof out['raw_data_packed'] === 'string') {
    try {
      out['raw_data'] = JSON.parse(out['raw_data_packed']);
      delete out['raw_data_packed'];
    } catch {
      // Left in place: the record is refused.
    }
  }
  return out;
}

/**
 * Field on one workout record of an upload that was split by day: the
 * `source_id`s sent in the other requests, as one text value. The server
 * deletes a source's stored workouts for the days of a request, so without
 * these a workout whose day has changed since (after travel, say) would be
 * deleted by one request before another updates it.
 */
export const OTHER_SOURCE_IDS_FIELD = 'other_source_ids';

export const packSourceIds = (ids: readonly string[]): string =>
  ids.map(encodeURIComponent).join(',');

export function unpackSourceIds(packed: unknown): string[] {
  if (typeof packed !== 'string' || packed === '') return [];
  return packed.split(',').flatMap((id) => {
    try {
      return [decodeURIComponent(id)];
    } catch {
      return [];
    }
  });
}

const PACKED_WORKOUT_FIELDS = [
  ...Object.keys(WORKOUT_SERIES).map((field) => `${field}_packed`),
  'raw_data_packed',
];

const packedFieldsOf = (record: Record<string, unknown>): string[] =>
  PACKED_WORKOUT_FIELDS.filter((field) => record[field] !== undefined);

/** The first packed field still on a record after `unpackWorkoutSeries`. */
export const unreadablePackedField = (
  record: Record<string, unknown>
): string | null => packedFieldsOf(record)[0] ?? null;

/** Body of POST /api/generic-health/samples with the samples packed. */
export type PackedHealthMetricSamplesBody = Omit<
  HealthMetricSamplesWriteBody,
  'samples'
> & { samples_packed: string };

/** The samples body packed, or as given when it is empty or cannot be. */
export function packHealthMetricSamplesBody(
  body: HealthMetricSamplesWriteBody
): HealthMetricSamplesWriteBody | PackedHealthMetricSamplesBody {
  const columns = SAMPLE_COLUMNS[body.metric];
  if (!columns || body.samples.length === 0) return body;
  const packed = packSeries(body.samples, columns);
  if (packed === null) return body;
  const { samples: _samples, ...rest } = body;
  return { ...rest, samples_packed: packed };
}

/**
 * A samples body with `samples_packed` put back as `samples`. One that cannot
 * be read is returned as it came, which the body schema then refuses.
 */
export function unpackHealthMetricSamplesBody(body: unknown): unknown {
  if (!isRecord(body) || body['samples_packed'] === undefined) return body;
  if (body['samples'] !== undefined || typeof body['metric'] !== 'string') {
    return body;
  }
  if (!Object.hasOwn(SAMPLE_COLUMNS, body['metric'])) return body;
  const samples = unpackSeries(
    body['samples_packed'],
    SAMPLE_COLUMNS[body['metric']]!,
    HEALTH_METRIC_SAMPLES_WRITE_MAX_SAMPLES
  );
  if (samples === null) return body;
  const { samples_packed: _packed, ...rest } = body;
  return { ...rest, samples };
}
