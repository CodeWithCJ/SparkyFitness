import { sourceDisplayName } from '@workspace/shared';

// Data management and water rows name a few non-provider tags, and keep FIT
// imports apart from Garmin sync. Provider names come from the shared helper.
const LOCAL_SOURCE_LABELS: Record<string, string> = {
  garmin_fit: 'Garmin (FIT)',
  imported: 'Imported',
  csv: 'CSV Import',
  csv_import: 'CSV Import',
};

/** Maps a stored `source` tag to a display label. */
export const prettifySource = (source: string): string => {
  const tag = source.trim().toLowerCase();
  // Own keys only: a tag such as `constructor` must not read Object.prototype.
  const local = Object.hasOwn(LOCAL_SOURCE_LABELS, tag)
    ? LOCAL_SOURCE_LABELS[tag]
    : undefined;
  return local ?? sourceDisplayName(source);
};

/** Rows written by the user directly rather than pulled from a provider. */
export const MANUAL_SOURCE = 'manual';

export const isManualSource = (source?: string | null): boolean =>
  (source ?? MANUAL_SOURCE) === MANUAL_SOURCE;
