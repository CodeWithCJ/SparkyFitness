import { toUtcInstant } from '../../services/garmin/garminTelemetryExtractors.js';
import { findFirstChildByLocalName } from '../../utils/xmlParser.js';
import type { XmlNode } from '../../utils/xmlParser.js';

/** One reading of a recorded workout. A missing value is null, never zero. */
export interface TrackSample {
  timeMs: number;
  /** Readings on both sides of a pause belong to different segments. */
  segment: number;
  lat: number | null;
  lon: number | null;
  altitude: number | null;
  heartRate: number | null;
  cadence: number | null;
  speed: number | null;
  power: number | null;
  /** Metres since the start, when the file carries them. */
  distance: number | null;
}

export interface TrackLap {
  startMs: number;
  endMs: number;
  seconds: number;
  meters: number | null;
  calories: number | null;
  avgHeartRate: number | null;
  maxHeartRate: number | null;
  avgSpeed: number | null;
  maxSpeed: number | null;
  avgCadence: number | null;
  avgPower: number | null;
  /** The file's own word for the lap, e.g. TCX `Active` or `Resting`. */
  intensity: string | null;
}

/** A workout read from a file, before anything is worked out from it. */
export interface TrackFileActivity {
  format: 'gpx' | 'tcx';
  name: string | null;
  /** The sport as the file writes it. */
  rawSport: string | null;
  samples: TrackSample[];
  laps: TrackLap[];
}

export type TrackFileParseResult =
  { ok: true; activity: TrackFileActivity } | { ok: false; reason: string };

/** Ten hours at a reading a second still fit; a 10 MB file reaches this first. */
export const MAX_TRACK_FILE_ELEMENTS = 600_000;

/** Times before this are an unset device clock, not a workout. */
const EARLIEST_TIME_MS = Date.UTC(1990, 0, 1);

export function parseTimeMs(text: string | undefined): number | null {
  const ms = toUtcInstant(text?.trim())?.getTime();
  return ms !== undefined && ms >= EARLIEST_TIME_MS ? ms : null;
}

/** A finite number within the range, or null. */
export function parseNumber(
  text: string | undefined,
  min: number,
  max: number
): number | null {
  if (text === undefined || text.trim() === '') return null;
  const value = Number(text);
  return Number.isFinite(value) && value >= min && value <= max ? value : null;
}

export function childText(node: XmlNode, name: string): string | undefined {
  return findFirstChildByLocalName(node, name)?.text;
}

/** The first text found under any of the (lowercase) element names, at any depth. */
export function nestedText(node: XmlNode, names: string[]): string | undefined {
  for (const child of node.children) {
    if (names.includes(child.localName.toLowerCase()) && child.text) {
      return child.text;
    }
    const nested = nestedText(child, names);
    if (nested !== undefined) return nested;
  }
  return undefined;
}

export const readHeartRate = (text: string | undefined): number | null =>
  parseNumber(text, 20, 260);
export const readCadence = (text: string | undefined): number | null =>
  parseNumber(text, 0, 400);
export const readSpeed = (text: string | undefined): number | null =>
  parseNumber(text, 0, 150);
export const readPower = (text: string | undefined): number | null =>
  parseNumber(text, 0, 5000);
export const readAltitude = (text: string | undefined): number | null =>
  parseNumber(text, -1000, 10000);

/** A position, or nulls when either half is missing or it is Null Island. */
export function readPosition(
  latText: string | undefined,
  lonText: string | undefined
): { lat: number | null; lon: number | null } {
  const lat = parseNumber(latText, -90, 90);
  const lon = parseNumber(lonText, -180, 180);
  return lat === null || lon === null || (lat === 0 && lon === 0)
    ? { lat: null, lon: null }
    : { lat, lon };
}
