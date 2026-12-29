import {
  findChildrenByLocalName,
  findDescendantsByLocalName,
  findFirstChildByLocalName,
} from '../../utils/xmlParser.js';
import type { XmlNode } from '../../utils/xmlParser.js';
import {
  childText,
  nestedText,
  parseNumber,
  parseTimeMs,
  readAltitude,
  readCadence,
  readHeartRate,
  readPosition,
  readPower,
  readSpeed,
} from './trackFile.js';
import type {
  TrackFileParseResult,
  TrackLap,
  TrackSample,
} from './trackFile.js';

const MAX_METERS = 5_000_000;

/** `<HeartRateBpm><Value>150</Value></HeartRateBpm>` and its lap variants. */
function heartRateIn(node: XmlNode, name: string): number | null {
  const element = findFirstChildByLocalName(node, name);
  return element ? readHeartRate(childText(element, 'Value')) : null;
}

/**
 * Reads a recorded workout from a TCX document: the laps with the totals the
 * device wrote, and every trackpoint. Each `Track` is its own segment, since a
 * device starts a new one after a pause.
 */
export function parseTcxActivity(root: XmlNode): TrackFileParseResult {
  if (root.localName !== 'TrainingCenterDatabase') {
    return { ok: false, reason: 'Not a TCX file.' };
  }
  const activities = findDescendantsByLocalName(root, 'Activity');
  if (activities.length === 0) {
    return {
      ok: false,
      reason: 'This TCX file holds no recorded workout, only a planned one.',
    };
  }
  if (activities.length > 1) {
    return {
      ok: false,
      reason: 'This file holds several workouts. Export them as one file each.',
    };
  }
  const activity = activities[0]!;
  const samples: TrackSample[] = [];
  const laps: TrackLap[] = [];
  let segment = 0;

  for (const lap of findChildrenByLocalName(activity, 'Lap')) {
    const firstSample = samples.length;
    for (const track of findChildrenByLocalName(lap, 'Track')) {
      for (const point of findChildrenByLocalName(track, 'Trackpoint')) {
        const timeMs = parseTimeMs(childText(point, 'Time'));
        if (timeMs === null) continue;
        const position = findFirstChildByLocalName(point, 'Position');
        samples.push({
          timeMs,
          segment,
          ...readPosition(
            position && childText(position, 'LatitudeDegrees'),
            position && childText(position, 'LongitudeDegrees')
          ),
          altitude: readAltitude(childText(point, 'AltitudeMeters')),
          heartRate: heartRateIn(point, 'HeartRateBpm'),
          cadence: readCadence(
            childText(point, 'Cadence') ?? nestedText(point, ['runcadence'])
          ),
          speed: readSpeed(nestedText(point, ['speed'])),
          power: readPower(nestedText(point, ['watts'])),
          distance: parseNumber(
            childText(point, 'DistanceMeters'),
            0,
            MAX_METERS
          ),
        });
      }
      segment++;
    }

    const startMs =
      parseTimeMs(lap.attributes.StartTime) ??
      samples[firstSample]?.timeMs ??
      null;
    if (startMs === null) continue;
    const lastSample =
      samples.length > firstSample ? samples[samples.length - 1]! : null;
    const seconds =
      parseNumber(childText(lap, 'TotalTimeSeconds'), 0, 7 * 86400) ??
      (lastSample ? Math.max(0, lastSample.timeMs - startMs) / 1000 : 0);
    const meters = parseNumber(childText(lap, 'DistanceMeters'), 0, MAX_METERS);
    laps.push({
      startMs,
      endMs: Math.max(startMs + seconds * 1000, lastSample?.timeMs ?? 0),
      seconds,
      meters,
      calories: parseNumber(childText(lap, 'Calories'), 0, 50_000),
      avgHeartRate: heartRateIn(lap, 'AverageHeartRateBpm'),
      maxHeartRate: heartRateIn(lap, 'MaximumHeartRateBpm'),
      avgSpeed: meters !== null && seconds > 0 ? meters / seconds : null,
      maxSpeed: readSpeed(childText(lap, 'MaximumSpeed')),
      avgCadence: readCadence(
        childText(lap, 'Cadence') ??
          (findFirstChildByLocalName(lap, 'Extensions') &&
            nestedText(findFirstChildByLocalName(lap, 'Extensions')!, [
              'avgruncadence',
            ]))
      ),
      avgPower: readPower(
        findFirstChildByLocalName(lap, 'Extensions') &&
          nestedText(findFirstChildByLocalName(lap, 'Extensions')!, [
            'avgwatts',
          ])
      ),
      intensity: childText(lap, 'Intensity') || null,
    });
  }

  if (samples.length === 0 && !laps.some((lap) => lap.seconds > 0)) {
    return { ok: false, reason: 'No recorded times found in this TCX file.' };
  }
  return {
    ok: true,
    activity: {
      format: 'tcx',
      name: null,
      rawSport: activity.attributes.Sport ?? null,
      samples,
      laps,
    },
  };
}
