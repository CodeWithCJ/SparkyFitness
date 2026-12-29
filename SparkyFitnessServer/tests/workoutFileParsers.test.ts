import { describe, expect, it } from 'vitest';
import { parseGpxActivity } from '../integrations/workoutfiles/gpxActivityParser.js';
import { parseTcxActivity } from '../integrations/workoutfiles/tcxActivityParser.js';
import {
  resolveTrackSport,
  transformTrackActivity,
} from '../integrations/workoutfiles/trackActivityTransform.js';
import type { TrackFileParseResult } from '../integrations/workoutfiles/trackFile.js';
import { parseXml } from '../utils/xmlParser.js';

const START = Date.UTC(2026, 5, 1, 6, 0, 0);
const at = (seconds: number) => new Date(START + seconds * 1000).toISOString();

const point = (seconds: number, lat: number, extra = '') =>
  `<trkpt lat="${lat}" lon="10"><time>${at(seconds)}</time>${extra}</trkpt>`;
const gpx = (body: string) => parseGpxActivity(parseXml(`<gpx>${body}</gpx>`));
const tcx = (body: string) =>
  parseTcxActivity(
    parseXml(
      `<TrainingCenterDatabase><Activities>${body}</Activities></TrainingCenterDatabase>`
    )
  );

function activityOf(result: TrackFileParseResult) {
  if (!result.ok) throw new Error(result.reason);
  return result.activity;
}
function transformed(result: TrackFileParseResult) {
  const workout = transformTrackActivity(activityOf(result));
  if (!workout.ok) throw new Error(workout.reason);
  return workout;
}

/** Points every 10 s moving 0.00027 degrees (about 30 m) north each. */
const run = (from: number, count: number, lat: number, extra = '') =>
  Array.from({ length: count }, (_, i) =>
    point(from + i * 10, lat + i * 0.00027, extra)
  ).join('');

describe('parseGpxActivity', () => {
  it('reads extensions whatever their prefix', () => {
    const { samples, name, rawSport } = activityOf(
      gpx(
        `<trk><name>Loop</name><type>9</type><trkseg>
          ${point(0, 50, '<ele>100</ele><extensions><power>210</power><gpxtpx:TrackPointExtension><gpxtpx:hr>150</gpxtpx:hr><gpxtpx:cad>85</gpxtpx:cad></gpxtpx:TrackPointExtension></extensions>')}
          ${point(1, 50.0001, '<extensions><ns3:TrackPointExtension><ns3:hr>152</ns3:hr></ns3:TrackPointExtension></extensions>')}
        </trkseg></trk>`
      )
    );
    expect({ name, rawSport }).toEqual({ name: 'Loop', rawSport: '9' });
    expect(samples[0]).toMatchObject({
      timeMs: START,
      altitude: 100,
      heartRate: 150,
      cadence: 85,
      power: 210,
    });
    expect(samples[1]).toMatchObject({ heartRate: 152, power: null });
  });

  it('refuses a route without times, and files that are not GPX', () => {
    expect(
      gpx('<trk><trkseg><trkpt lat="1" lon="2"/></trkseg></trk>')
    ).toMatchObject({ ok: false, reason: expect.stringMatching(/route/) });
    expect(parseGpxActivity(parseXml('<kml/>')).ok).toBe(false);
  });

  it('refuses a track where only a few points have a time', () => {
    const untimed = '<trkpt lat="50" lon="10"/>';
    const track = (count: number) =>
      gpx(
        `<trk><trkseg>${untimed.repeat(count)}${run(0, 5, 50)}</trkseg></trk>`
      );
    expect(track(6)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/Most points/),
    });
    expect(activityOf(track(2)).samples).toHaveLength(5);
  });

  it('joins tracks of one outing and refuses tracks of different days', () => {
    const track = (from: number) =>
      `<trk><trkseg>${run(from, 3, 50)}</trkseg></trk>`;
    expect(activityOf(gpx(track(0) + track(600))).samples).toHaveLength(6);
    expect(gpx(track(0) + track(86_400))).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/several workouts/),
    });
  });
});

describe('parseTcxActivity', () => {
  const lap = (from: number, extra = '') => `
    <Lap StartTime="${at(from)}"><TotalTimeSeconds>300</TotalTimeSeconds>
      <DistanceMeters>1000</DistanceMeters><Calories>70</Calories>
      <AverageHeartRateBpm><Value>145</Value></AverageHeartRateBpm>
      <Intensity>Active</Intensity>
      <Track><Trackpoint><Time>${at(from)}</Time>
        <Position><LatitudeDegrees>50</LatitudeDegrees><LongitudeDegrees>10</LongitudeDegrees></Position>
        <HeartRateBpm><Value>140</Value></HeartRateBpm>
        <Extensions><ns3:TPX><ns3:Speed>3.3</ns3:Speed><ns3:RunCadence>88</ns3:RunCadence><ns3:Watts>250</ns3:Watts></ns3:TPX></Extensions>
      </Trackpoint></Track>${extra}</Lap>`;

  it('reads laps with their totals, and points with their extensions', () => {
    const result = tcx(
      `<Activity Sport="Running">${lap(0)}${lap(300)}</Activity>`
    );
    const { laps, samples, rawSport } = activityOf(result);
    expect(rawSport).toBe('Running');
    expect(laps).toHaveLength(2);
    expect(laps[0]).toMatchObject({
      seconds: 300,
      meters: 1000,
      calories: 70,
      avgHeartRate: 145,
    });
    expect(samples[0]).toMatchObject({
      heartRate: 140,
      speed: 3.3,
      cadence: 88,
      power: 250,
    });

    const workout = transformed(result);
    expect(workout.entryData).toMatchObject({
      duration_minutes: 10,
      distance: 2,
      calories_burned: 140,
    });
    expect(workout.caloriesMissing).toBe(false);
  });

  it('imports an indoor workout that has laps but no points', () => {
    const workout = transformed(
      tcx(
        `<Activity Sport="Biking"><Lap StartTime="${at(0)}"><TotalTimeSeconds>1200</TotalTimeSeconds><Calories>200</Calories></Lap></Activity>`
      )
    );
    expect(workout.sport).toBe('cycling');
    expect(workout.entryData).toMatchObject({
      duration_minutes: 20,
      distance: null,
      calories_burned: 200,
    });
  });

  it('refuses planned courses and files with several workouts', () => {
    expect(
      parseTcxActivity(
        parseXml('<TrainingCenterDatabase><Courses/></TrainingCenterDatabase>')
      ).ok
    ).toBe(false);
    const one = `<Activity Sport="Running">${lap(0)}</Activity>`;
    expect(tcx(one + one)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/several workouts/),
    });
  });
});

describe('transformTrackActivity', () => {
  it('measures the route and leaves a standing pause out of the time', () => {
    // 5 min running, 10 min standing on the same spot, 5 min running.
    const lastLat = 50 + 30 * 0.00027;
    const workout = transformed(
      gpx(
        `<trk><type>running</type><trkseg>${run(0, 31, 50)}${run(900, 31, lastLat)}</trkseg></trk>`
      )
    );
    expect(workout.entryData.duration_minutes).toBeCloseTo(10, 5);
    expect(workout.detailData.activity.elapsedDuration).toBeCloseTo(20, 5);
    expect(workout.entryData.distance).toBeCloseTo(1.8, 1);
    expect(workout.caloriesMissing).toBe(true);
  });

  it('leaves a GPS jump out of the distance', () => {
    const track = `${run(0, 10, 50)}${point(100, 50.1)}${run(110, 10, 50.0027)}`;
    const workout = transformed(
      gpx(`<trk><type>running</type><trkseg>${track}</trkseg></trk>`)
    );
    expect(workout.entryData.distance).toBeCloseTo(0.54, 2);
  });

  it('keeps a long gap in which the person kept moving', () => {
    const workout = transformed(
      gpx(
        `<trk><type>cycling</type><trkseg>${point(0, 50)}${point(120, 50.005)}</trkseg></trk>`
      )
    );
    expect(workout.entryData.duration_minutes).toBeCloseTo(2, 5);
  });

  it('doubles one-foot cadence for a run and leaves cycling alone', () => {
    const cadence = (type: string, value: number) =>
      transformed(
        gpx(
          `<trk><type>${type}</type><trkseg>${run(0, 5, 50, `<extensions><cad>${value}</cad></extensions>`)}</trkseg></trk>`
        )
      ).detailData.activity.averageCadence;
    expect(cadence('running', 86)).toBe(172);
    expect(cadence('running', 172)).toBe(172);
    expect(cadence('cycling', 86)).toBe(86);
  });

  it('refuses a workout with no duration', () => {
    const parsed = activityOf(
      gpx(`<trk><trkseg>${point(0, 50)}</trkseg></trk>`)
    );
    expect(transformTrackActivity(parsed).ok).toBe(false);
  });
});

describe('resolveTrackSport', () => {
  it.each([
    ['9', null, 'running', true],
    ['1', null, 'cycling', true],
    ['Biking', null, 'cycling', true],
    ['trail_running', null, 'trail_running', true],
    ['TrailRunning', null, 'trail_running', true],
    ['Other', 'Morning Run', 'running', true],
    ['Other', 'Tuesday', 'workout', false],
    [null, null, 'workout', false],
  ])('%s / %s is %s', (raw, name, sport, known) => {
    expect(resolveTrackSport(raw, name)).toEqual({ sport, known });
  });
});
