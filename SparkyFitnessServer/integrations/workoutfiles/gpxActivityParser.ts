import { findChildrenByLocalName } from '../../utils/xmlParser.js';
import type { XmlNode } from '../../utils/xmlParser.js';
import {
  childText,
  nestedText,
  parseTimeMs,
  readAltitude,
  readCadence,
  readHeartRate,
  readPosition,
  readPower,
  readSpeed,
} from './trackFile.js';
import type { TrackFileParseResult, TrackSample } from './trackFile.js';

/** Tracks further apart than this are separate workouts, not one with a break. */
const MAX_TRACK_GAP_MS = 6 * 60 * 60 * 1000;

/**
 * Reads a recorded workout from a GPX document. Heart rate, cadence, speed and
 * power come from the point's extensions by element name alone, because each
 * app picks its own namespace prefix for the same Garmin elements. The saved
 * routes have their own reader (`parseGpx` in shared), which keeps only the line.
 */
export function parseGpxActivity(root: XmlNode): TrackFileParseResult {
  if (root.localName.toLowerCase() !== 'gpx') {
    return { ok: false, reason: 'Not a GPX file.' };
  }
  const samples: TrackSample[] = [];
  let name: string | null = null;
  let rawSport: string | null = null;
  let segment = 0;
  let untimed = 0;
  let previousTrackEnd: number | null = null;

  for (const track of findChildrenByLocalName(root, 'trk')) {
    const first = samples.length;
    for (const trackSegment of findChildrenByLocalName(track, 'trkseg')) {
      for (const point of findChildrenByLocalName(trackSegment, 'trkpt')) {
        const timeMs = parseTimeMs(childText(point, 'time'));
        if (timeMs === null) {
          untimed++;
          continue;
        }
        samples.push({
          timeMs,
          segment,
          ...readPosition(point.attributes.lat, point.attributes.lon),
          altitude: readAltitude(childText(point, 'ele')),
          heartRate: readHeartRate(nestedText(point, ['hr', 'heartrate'])),
          cadence: readCadence(nestedText(point, ['cad', 'cadence'])),
          speed: readSpeed(nestedText(point, ['speed'])),
          power: readPower(nestedText(point, ['power', 'powerinwatts'])),
          distance: null,
        });
      }
      segment++;
    }
    if (samples.length === first) continue;
    name ??= childText(track, 'name') || null;
    rawSport ??= childText(track, 'type') || null;
    const start = samples[first]!.timeMs;
    if (
      previousTrackEnd !== null &&
      Math.abs(start - previousTrackEnd) > MAX_TRACK_GAP_MS
    ) {
      return {
        ok: false,
        reason:
          'This file holds several workouts. Export them as one file each.',
      };
    }
    previousTrackEnd = samples[samples.length - 1]!.timeMs;
  }

  if (samples.length === 0) {
    return {
      ok: false,
      reason:
        'This GPX file has no recorded times, so it is a route and not a workout. You can import it under Routes in the mobile app.',
    };
  }
  // A few stray times on a route would make a tiny workout out of a long line.
  if (untimed > samples.length) {
    return {
      ok: false,
      reason:
        'Most points in this GPX file have no recorded time, so it cannot be imported as a workout.',
    };
  }
  return {
    ok: true,
    activity: { format: 'gpx', name, rawSport, samples, laps: [] },
  };
}
