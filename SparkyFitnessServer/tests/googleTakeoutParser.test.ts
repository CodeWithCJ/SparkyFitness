import { describe, it, expect } from 'vitest';
import { parseGoogleTakeoutFiles } from '../services/googleTakeoutParserService.js';

const toNanos = (iso: string) => String(Date.parse(iso) * 1_000_000);

describe('googleTakeoutParserService', () => {
  it('parses Google Fit All data JSON, All sessions JSON, TCX, and Daily activity metrics CSV', () => {
    const allDataJson = JSON.stringify({
      'Data Points': [
        {
          startTimeNanos: toNanos('2026-03-05T10:00:00Z'),
          endTimeNanos: toNanos('2026-03-05T11:00:00Z'),
          dataTypeName: 'com.google.step_count.delta',
          originDataSourceId: 'raw:com.google.android.gms:com.xiaomi.hm.health',
          value: [{ intVal: 4200 }],
        },
        {
          startTimeNanos: toNanos('2026-03-05T10:00:00Z'),
          endTimeNanos: toNanos('2026-03-05T11:00:00Z'),
          dataTypeName: 'com.google.step_count.delta',
          originDataSourceId:
            'derived:com.google.step_count.delta:com.google.android.gms',
          value: [{ intVal: 4100 }],
        },
        {
          startTimeNanos: toNanos('2026-03-05T08:00:00Z'),
          endTimeNanos: toNanos('2026-03-05T08:00:00Z'),
          dataTypeName: 'com.google.weight',
          value: [{ fpVal: 72.4 }],
        },
        {
          startTimeNanos: toNanos('2026-03-05T01:00:00Z'),
          endTimeNanos: toNanos('2026-03-05T06:00:00Z'),
          dataTypeName: 'com.google.sleep.segment',
          value: [{ intVal: 4 }],
        },
        {
          startTimeNanos: toNanos('2026-03-05T06:00:00Z'),
          endTimeNanos: toNanos('2026-03-05T07:00:00Z'),
          dataTypeName: 'com.google.sleep.segment',
          value: [{ intVal: 5 }],
        },
        {
          startTimeNanos: toNanos('2026-03-05T12:00:00Z'),
          endTimeNanos: toNanos('2026-03-05T12:00:00Z'),
          dataTypeName: 'com.google.hydration',
          value: [{ fpVal: 0.75 }],
        },
      ],
    });

    const sessionsJson = JSON.stringify({
      sessions: [
        {
          startTimeMillis: Date.parse('2026-03-05T17:00:00Z'),
          endTimeMillis: Date.parse('2026-03-05T17:45:00Z'),
          name: 'Evening Strength',
          activityType: 90,
          description: 'Upper body',
        },
      ],
    });

    const tcxXml = `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase>
  <Activities>
    <Activity Sport="Running">
      <Lap StartTime="2026-03-06T07:00:00Z">
        <TotalTimeSeconds>1800</TotalTimeSeconds>
        <DistanceMeters>5000</DistanceMeters>
        <Calories>350</Calories>
        <Track>
          <Trackpoint>
            <Time>2026-03-06T07:00:00Z</Time>
            <HeartRateBpm><Value>145</Value></HeartRateBpm>
          </Trackpoint>
          <Trackpoint>
            <Time>2026-03-06T07:15:00Z</Time>
            <HeartRateBpm><Value>155</Value></HeartRateBpm>
          </Trackpoint>
        </Track>
      </Lap>
    </Activity>
  </Activities>
</TrainingCenterDatabase>`;

    const dailyCsv = [
      'Date,Move Minutes count,Calories (kcal),Distance (m),Step count,Average weight (kg)',
      '2026-03-01,45,2100.5,6400.0,8500,73.1',
    ].join('\n');

    const res = parseGoogleTakeoutFiles(
      [
        {
          path: 'Takeout/Fit/All data/raw_com.google.step_count.delta.json',
          content: allDataJson,
        },
        {
          path: 'Takeout/Fit/All sessions/2026-03-05.json',
          content: sessionsJson,
        },
        {
          path: 'Takeout/Fit/Activities/2026-03-06_Running.tcx',
          content: tcxXml,
        },
        {
          path: 'Takeout/Fit/Daily activity metrics/Daily activity metrics.csv',
          content: dailyCsv,
        },
      ],
      'UTC'
    );

    expect(res.detectedFormat).toBe('google_fit');
    expect(res.filesRecognized).toBe(4);
    expect(res.counts.steps).toBe(2);
    expect(res.counts.measurements).toBe(2); // 2026-03-05 weight + 2026-03-01 CSV weight
    expect(res.counts.sleep).toBe(1);
    expect(res.counts.workouts).toBe(2);
    expect(res.counts.hydration).toBe(1);

    // Raw steps (4200) should win over derived (4100) for 2026-03-05
    const mar5Steps = res.records.find(
      (r) => r.category === 'steps' && r.date === '2026-03-05'
    );
    expect(mar5Steps?.payload.value).toBe(4200);

    const tcxWorkout = res.records.find(
      (r) => r.category === 'workouts' && r.date === '2026-03-06'
    );
    expect(tcxWorkout?.payload).toMatchObject({
      activityType: 'Running',
      duration: 1800,
      distance: 5,
      caloriesBurned: 350,
      avg_heart_rate: 150,
    });
  });

  it('parses Google Health UserSleeps, UserSleepStages, UserSleepScores, and UserExercises CSVs', () => {
    const sleepsCsv = [
      'sleep_id,sleep_type,minutes_in_sleep_period,minutes_asleep,sleep_start,sleep_end',
      '123,STAGES,480,430,2026-01-01T22:30:00Z,2026-01-02T06:30:00Z',
    ].join('\n');
    const stagesCsv = [
      'sleep_id,sleep_stage_id,sleep_stage_type,sleep_stage_start,sleep_stage_end',
      '123,1,LIGHT,2026-01-01T22:30:00Z,2026-01-01T23:00:00Z',
      '123,2,DEEP,2026-01-01T23:00:00Z,2026-01-02T00:00:00Z',
    ].join('\n');
    const scoresCsv = [
      'sleep_id,sleep_score_id,overall_score',
      '123,9,84',
    ].join('\n');
    const exercisesCsv = [
      'exercise_id,exercise_start,exercise_end,activity_name,tracker_total_calories,tracker_total_distance_mm',
      '77,2026-01-05T07:00:00Z,2026-01-05T07:40:00Z,Outdoor Run,410,6200000',
    ].join('\n');

    const res = parseGoogleTakeoutFiles(
      [
        {
          path: 'Takeout/Google Health/Health Fitness Data_GoogleData/UserSleeps.csv',
          content: sleepsCsv,
        },
        {
          path: 'Takeout/Google Health/Health Fitness Data_GoogleData/UserSleepStages.csv',
          content: stagesCsv,
        },
        {
          path: 'Takeout/Google Health/Health Fitness Data_GoogleData/UserSleepScores.csv',
          content: scoresCsv,
        },
        {
          path: 'Takeout/Google Health/Health Fitness Data_GoogleData/UserExercises.csv',
          content: exercisesCsv,
        },
      ],
      'UTC'
    );

    expect(res.detectedFormat).toBe('google_health');
    expect(res.counts.sleep).toBe(1);
    expect(res.counts.workouts).toBe(1);
    const sleep = res.records.find((r) => r.category === 'sleep');
    expect(sleep?.payload.sleep_score).toBe(84);
    expect(sleep?.payload.stage_events).toHaveLength(2);
  });

  it('imports daily activity CSVs with German headers', () => {
    const res = parseGoogleTakeoutFiles(
      [
        {
          path: 'Takeout/Fit/Tägliche Aktivitätswerte/2026-12-27.csv',
          content: [
            'Beginn,Ende,Anzahl der Aktivitätsminuten,Kalorien (kcal),Distanz (m),Schrittzahl,Durchschnittsgewicht (kg),Maximales Gewicht (kg),Minimales Gewicht (kg)',
            '08:00:00.000+01:00,08:15:00.000+01:00,12,30.5,900.1,1200,73.1,74.0,72.5',
            '08:15:00.000+01:00,08:30:00.000+01:00,3,19.5,200.0,300,,,',
          ].join('\n'),
        },
      ],
      'Europe/Berlin'
    );

    expect(res.detectedFormat).toBe('google_fit');
    expect(res.filesRecognized).toBe(1);
    expect(res.filesIgnored).toBe(0);
    expect(res.warnings).toEqual([]);
    const valueOf = (category: string) =>
      res.records.find(
        (r) => r.category === category && r.date === '2026-12-27'
      )?.payload.value;
    expect(valueOf('steps')).toBe(1500);
    expect(valueOf('calories')).toBe(50);
    expect(valueOf('measurements')).toBe(73.1);
  });

  it('reads the named average weight wherever its column is', () => {
    const res = parseGoogleTakeoutFiles(
      [
        {
          path: 'Takeout/Fit/Daily activity metrics/2026-12-27.csv',
          content: [
            'Start time,Max weight (kg),Average weight (kg),Step count',
            '08:00:00.000Z,74.0,73.1,1200',
          ].join('\n'),
        },
      ],
      'UTC'
    );

    const weight = res.records.find((r) => r.category === 'measurements');
    expect(weight?.payload.value).toBe(73.1);
  });

  it('warns when the step column of a daily activity CSV is not recognized', () => {
    const content = [
      'Début,Fin,Calories (kcal),Nombre de pas,Poids moyen (kg)',
      '08:00:00.000+01:00,08:15:00.000+01:00,30,1200,73.1',
    ].join('\n');
    const res = parseGoogleTakeoutFiles(
      [
        { path: 'Takeout/Fit/Quotidien/2026-12-26.csv', content },
        { path: 'Takeout/Fit/Quotidien/2026-12-27.csv', content },
      ],
      'UTC'
    );

    expect(res.counts).toMatchObject({
      steps: 0,
      calories: 2,
      measurements: 2,
    });
    expect(res.warnings).toEqual([
      'Steps were not imported from 2026-12-26.csv because no step column was recognized. Header row: Début,Fin,Calories (kcal),Nombre de pas,Poids moyen (kg)',
    ]);
  });

  it('warns about a missing step column even when another header is known', () => {
    const res = parseGoogleTakeoutFiles(
      [
        {
          path: 'Takeout/Fit/2026-12-27.csv',
          content:
            'Calories (kcal),Nombre de pas,Average weight (kg)\n30,1200,73.1',
        },
      ],
      'UTC'
    );

    expect(res.warnings).toEqual([
      'Steps were not imported from 2026-12-27.csv because no step column was recognized. Header row: Calories (kcal),Nombre de pas,Average weight (kg)',
    ]);
  });

  it('names an unrecognized CSV and its header row once per header row', () => {
    const res = parseGoogleTakeoutFiles(
      [
        { path: 'Takeout/a.csv', content: 'foo,bar\n1,2' },
        { path: 'Takeout/b.csv', content: 'foo,bar\n3,4' },
        { path: 'Takeout/c.csv', content: `${'x'.repeat(300)},y\n5,6` },
        { path: 'Takeout/d.csv', content: '"p,q",r\n7,8' },
        { path: 'Takeout/e.csv', content: 'p,"q,r"\n9,10' },
      ],
      'UTC'
    );

    expect(res.filesIgnored).toBe(5);
    expect(res.warnings).toEqual([
      'Skipped CSV with an unrecognized format: a.csv. Header row: foo,bar',
      `Skipped CSV with an unrecognized format: c.csv. Header row: ${'x'.repeat(200)}…`,
      'Skipped CSV with an unrecognized format: d.csv. Header row: p,q,r',
      'Skipped CSV with an unrecognized format: e.csv. Header row: p,q,r',
    ]);
  });
});
