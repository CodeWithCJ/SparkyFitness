import {
  transformHealthRecords,
  extractTimezoneMetadata,
  setOwnPackageName,
} from '../../../src/services/healthconnect/dataTransformation';
import { toLocalDateString } from '../../../src/services/healthconnect/dataAggregation';
import type {
  TransformedRecord,
  TransformedNutritionEntry,
  AggregatedSleepSession,
  TransformedExerciseSession,
} from '../../../src/types/healthRecords';
import { atLocalTime } from '../../helpers/localTime';

jest.mock('../../../src/services/LogService', () => ({
  addLog: jest.fn(),
}));

describe('transformHealthRecords', () => {
  describe('basic validation', () => {
    test('returns empty array for empty array input', () => {
      expect(
        transformHealthRecords([], {
          recordType: 'Steps',
          unit: 'count',
          type: 'step',
        })
      ).toEqual([]);
    });
  });

  describe('pre-aggregated records passthrough', () => {
    test('passes through Steps records with {date, value, type} unchanged', () => {
      const records = [
        { date: '2024-01-15', value: 5000, type: 'step' },
        { date: '2024-01-16', value: 6000, type: 'step' },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'Steps',
        unit: 'count',
        type: 'step',
      });

      expect(result).toHaveLength(2);
      expect(result[0]).toMatchObject({
        date: '2024-01-15',
        value: 5000,
        type: 'step',
      });
      expect(result[1]).toMatchObject({
        date: '2024-01-16',
        value: 6000,
        type: 'step',
      });
    });

    test('transforms raw HeartRate records via value transformer', () => {
      const records = [
        {
          startTime: atLocalTime('2024-01-15', '08:00'),
          samples: [{ beatsPerMinute: 72 }],
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'HeartRate',
        unit: 'bpm',
        type: 'heart_rate',
      });

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        date: '2024-01-15',
        value: 72,
        type: 'heart_rate',
      });
      expect(result[0]).not.toHaveProperty('timestamp');
    });

    test('carries each HeartRate sample time as timestamp', () => {
      const t1 = atLocalTime('2024-01-15', '08:00');
      const t2 = atLocalTime('2024-01-15', '08:01');
      const records = [
        {
          startTime: t1,
          samples: [
            { time: t1, beatsPerMinute: 72 },
            { time: t2, beatsPerMinute: 75 },
          ],
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'HeartRate',
        unit: 'bpm',
        type: 'heart_rate',
      });

      expect(result).toHaveLength(2);
      expect(result[0]).toMatchObject({ value: 72, timestamp: t1 });
      expect(result[1]).toMatchObject({ value: 75, timestamp: t2 });
    });

    describe('MindfulnessSession', () => {
      const config = {
        recordType: 'MindfulnessSession',
        unit: 'min',
        type: 'mindfulness',
      };
      const session = (overrides: Record<string, unknown> = {}) => ({
        startTime: '2024-01-15T07:00:00.000Z',
        endTime: '2024-01-15T07:12:30.000Z',
        startZoneOffset: { totalSeconds: 3600 },
        mindfulnessSessionType: 1,
        title: 'Morning calm',
        notes: 'Body scan',
        metadata: { id: 'hc-mindful-1', dataOrigin: 'com.calm.android' },
        ...overrides,
      });

      test('sends a MindfulnessSession with duration, type, notes and source id', () => {
        const result = transformHealthRecords([session()], config);

        expect(result).toEqual([
          {
            type: 'MindfulnessSession',
            source: 'Health Connect',
            source_id: 'hc-mindful-1',
            timestamp: '2024-01-15T07:00:00.000Z',
            startTime: '2024-01-15T07:00:00.000Z',
            endTime: '2024-01-15T07:12:30.000Z',
            duration_seconds: 750,
            value: 12.5,
            session_type: 'meditation',
            notes: 'Morning calm\nBody scan',
            record_utc_offset_minutes: 60,
          },
        ]);
      });

      test.each([
        [0, 'other'],
        [1, 'meditation'],
        [2, 'breathwork'],
        [3, 'other'],
        [4, 'other'],
        [5, 'unguided'],
        [undefined, 'other'],
      ])('maps Health Connect type %p to %p', (hcType, expected) => {
        const [result] = transformHealthRecords(
          [session({ mindfulnessSessionType: hcType })],
          config
        ) as { session_type: string }[];
        expect(result.session_type).toBe(expected);
      });

      test('omits notes when the record has neither title nor notes', () => {
        const [result] = transformHealthRecords(
          [session({ title: undefined, notes: '  ' })],
          config
        ) as Record<string, unknown>[];
        expect(result).not.toHaveProperty('notes');
      });

      test('skips records without a stable id or with no duration', () => {
        expect(
          transformHealthRecords([session({ metadata: {} })], config)
        ).toEqual([]);
        expect(
          transformHealthRecords(
            [session({ endTime: '2024-01-15T07:00:00.000Z' })],
            config
          )
        ).toEqual([]);
      });

      test('skips sessions this app wrote itself', () => {
        setOwnPackageName('org.SparkyApps.SparkyFitnessMobile');
        try {
          expect(
            transformHealthRecords(
              [
                session({
                  metadata: {
                    id: 'own',
                    dataOrigin: 'org.SparkyApps.SparkyFitnessMobile',
                  },
                }),
              ],
              config
            )
          ).toEqual([]);
        } finally {
          setOwnPackageName(null);
        }
      });
    });

    test('transforms raw HeartRateVariabilityRmssd records via value transformer', () => {
      const records = [
        {
          time: atLocalTime('2024-01-15', '08:00'),
          heartRateVariabilityMillis: 48,
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'HeartRateVariabilityRmssd',
        unit: 'ms',
        type: 'HRV',
      });

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        date: '2024-01-15',
        value: 48,
        type: 'HRV',
      });
    });

    test('passes through ActiveCaloriesBurned aggregated records', () => {
      const records = [
        { date: '2024-01-15', value: 500, type: 'Active Calories' },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ActiveCaloriesBurned',
        unit: 'kcal',
        type: 'active_calories',
      });

      expect(result).toHaveLength(1);
      expect(result[0].type).toBe('Active Calories'); // Preserves original type
    });

    test('passes through TotalCaloriesBurned aggregated records', () => {
      const capturedAt = '2024-01-15T12:34:56.000Z';
      const records = [
        {
          date: '2024-01-15',
          value: 2000,
          type: 'total_calories',
          timestamp: capturedAt,
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'TotalCaloriesBurned',
        unit: 'kcal',
        type: 'total_calories',
      });

      expect(result).toHaveLength(1);
      expect(result[0].type).toBe('total_calories');
      expect(result[0].timestamp).toBe(capturedAt);
    });

    test('preserves the original type field from aggregated records', () => {
      const records = [{ date: '2024-01-15', value: 500, type: 'custom_type' }];
      const result = transformHealthRecords(records, {
        recordType: 'Steps',
        unit: 'count',
        type: 'step',
      });

      expect(result[0].type).toBe('custom_type');
    });
  });

  describe('Weight records', () => {
    test('extracts value from record.weight.inKilograms', () => {
      const records = [
        {
          time: atLocalTime('2024-01-15', '08:00'),
          weight: { inKilograms: 75.5 },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'Weight',
        unit: 'kg',
        type: 'weight',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].timestamp).toBe(records[0].time);
      expect(result[0].value).toBe(75.5);
      expect(result[0].date).toBe('2024-01-15');
      expect(result[0].type).toBe('weight');
    });

    test('skips records body write-back wrote, keeps other records from this app', () => {
      setOwnPackageName('com.sparky');
      const records = [
        {
          time: atLocalTime('2024-01-15', '12:00'),
          weight: { inKilograms: 80 },
          metadata: {
            dataOrigin: 'com.sparky',
            clientRecordId: 'sparky-body-weight-2024-01-15-1',
          },
        },
        // The dev seed tool writes from this app too; still imported.
        {
          time: atLocalTime('2024-01-15', '08:00'),
          weight: { inKilograms: 75.5 },
          metadata: { dataOrigin: 'com.sparky', clientRecordId: 'seed-1' },
        },
      ];
      try {
        const result = transformHealthRecords(records, {
          recordType: 'Weight',
          unit: 'kg',
          type: 'weight',
        }) as TransformedRecord[];
        expect(result.map((r) => r.value)).toEqual([75.5]);
      } finally {
        setOwnPackageName(null);
      }
    });

    test('skips record when weight data is missing', () => {
      const records = [
        { time: '2024-01-15T08:00:00Z', weight: null },
        { time: '2024-01-15T08:00:00Z' },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'Weight',
        unit: 'kg',
        type: 'weight',
      });

      expect(result).toHaveLength(0);
    });

    test('rounds value to 2 decimal places', () => {
      const records = [
        { time: '2024-01-15T08:00:00Z', weight: { inKilograms: 75.5678 } },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'Weight',
        unit: 'kg',
        type: 'weight',
      }) as TransformedRecord[];

      expect(result[0].value).toBe(75.57);
    });
  });

  describe('Height records', () => {
    test('extracts value from record.height.inMeters', () => {
      const records = [
        {
          time: atLocalTime('2024-01-15', '08:00'),
          height: { inMeters: 1.75 },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'Height',
        unit: 'm',
        type: 'height',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(1.75);
      expect(result[0].date).toBe('2024-01-15');
    });

    test('skips when height data is missing', () => {
      const records = [{ time: '2024-01-15T08:00:00Z' }];
      const result = transformHealthRecords(records, {
        recordType: 'Height',
        unit: 'm',
        type: 'height',
      });

      expect(result).toHaveLength(0);
    });
  });

  describe('Distance records', () => {
    test('extracts value from record.distance.inMeters', () => {
      const records = [
        {
          startTime: atLocalTime('2024-01-15', '08:00'),
          distance: { inMeters: 5000 },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'Distance',
        unit: 'm',
        type: 'distance',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(5000);
      expect(result[0].date).toBe('2024-01-15');
    });

    test('skips when distance data is missing', () => {
      const records = [{ startTime: '2024-01-15T08:00:00Z' }];
      const result = transformHealthRecords(records, {
        recordType: 'Distance',
        unit: 'm',
        type: 'distance',
      });

      expect(result).toHaveLength(0);
    });
  });

  describe('FloorsClimbed records', () => {
    test('extracts value from record.floors', () => {
      const records = [
        { startTime: atLocalTime('2024-01-15', '08:00'), floors: 10 },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'FloorsClimbed',
        unit: 'floors',
        type: 'floors',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(10);
      expect(result[0].date).toBe('2024-01-15');
    });

    test('skips when floors is not a number', () => {
      const records = [
        { startTime: '2024-01-15T08:00:00Z', floors: 'not a number' },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'FloorsClimbed',
        unit: 'floors',
        type: 'floors',
      });

      expect(result).toHaveLength(0);
    });
  });

  describe('BloodPressure records', () => {
    test('splits into separate systolic and diastolic records', () => {
      const records = [
        {
          time: atLocalTime('2024-01-15', '08:00'),
          systolic: { inMillimetersOfMercury: 120.5 },
          diastolic: { inMillimetersOfMercury: 80.3 },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'BloodPressure',
        unit: 'mmHg',
        type: 'blood_pressure',
      });

      expect(result).toHaveLength(2);
      expect(result[0]).toMatchObject({
        value: 120.5,
        type: 'blood_pressure_systolic',
        date: '2024-01-15',
      });
      expect(result[1]).toMatchObject({
        value: 80.3,
        type: 'blood_pressure_diastolic',
        date: '2024-01-15',
      });
    });

    test('creates only systolic when diastolic missing', () => {
      const records = [
        {
          time: '2024-01-15T08:00:00Z',
          systolic: { inMillimetersOfMercury: 120 },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'BloodPressure',
        unit: 'mmHg',
        type: 'blood_pressure',
      });

      expect(result).toHaveLength(1);
      expect(result[0].type).toBe('blood_pressure_systolic');
    });

    test('creates only diastolic when systolic missing', () => {
      const records = [
        {
          time: '2024-01-15T08:00:00Z',
          diastolic: { inMillimetersOfMercury: 80 },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'BloodPressure',
        unit: 'mmHg',
        type: 'blood_pressure',
      });

      expect(result).toHaveLength(1);
      expect(result[0].type).toBe('blood_pressure_diastolic');
    });

    test('skips when no time field present', () => {
      const records = [
        {
          systolic: { inMillimetersOfMercury: 120 },
          diastolic: { inMillimetersOfMercury: 80 },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'BloodPressure',
        unit: 'mmHg',
        type: 'blood_pressure',
      });

      expect(result).toHaveLength(0);
    });
  });

  describe('SleepSession records', () => {
    test('carries overnight HRV and resting heart rate onto the session', () => {
      const records = [
        {
          startTime: atLocalTime('2024-01-15', '22:00'),
          endTime: atLocalTime('2024-01-16', '06:00'),
          avg_overnight_hrv: 42,
          resting_heart_rate: 57,
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'SleepSession',
        unit: '',
        type: 'sleep',
      }) as AggregatedSleepSession[];

      expect(result[0]).toMatchObject({
        avg_overnight_hrv: 42,
        resting_heart_rate: 57,
      });
    });

    test('omits overnight HRV and resting heart rate keys when absent', () => {
      const records = [
        {
          startTime: atLocalTime('2024-01-15', '22:00'),
          endTime: atLocalTime('2024-01-16', '06:00'),
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'SleepSession',
        unit: '',
        type: 'sleep',
      }) as AggregatedSleepSession[];

      expect(result[0]).not.toHaveProperty('avg_overnight_hrv');
      expect(result[0]).not.toHaveProperty('resting_heart_rate');
    });

    test('creates rich sleep object with all required fields', () => {
      const records = [
        {
          startTime: atLocalTime('2024-01-15', '22:00'),
          endTime: atLocalTime('2024-01-16', '06:00'),
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'SleepSession',
        unit: '',
        type: 'sleep',
      }) as AggregatedSleepSession[];

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        type: 'SleepSession',
        source: 'Health Connect',
        entry_date: '2024-01-16',
        bedtime: atLocalTime('2024-01-15', '22:00'),
        wake_time: atLocalTime('2024-01-16', '06:00'),
        duration_in_seconds: 28800, // 8 hours
        time_asleep_in_seconds: 28800,
      });
    });

    test('calculates duration correctly', () => {
      const records = [
        {
          startTime: '2024-01-15T22:00:00Z',
          endTime: '2024-01-15T23:30:00Z', // 1.5 hours
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'SleepSession',
        unit: '',
        type: 'sleep',
      }) as AggregatedSleepSession[];

      expect(result[0].duration_in_seconds).toBe(5400); // 1.5 hours in seconds
    });

    test('skips when startTime or endTime is missing', () => {
      const records = [
        { startTime: '2024-01-15T22:00:00Z' },
        { endTime: '2024-01-16T06:00:00Z' },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'SleepSession',
        unit: '',
        type: 'sleep',
      });

      expect(result).toHaveLength(0);
    });

    test('skips when dates are invalid', () => {
      const records = [
        { startTime: 'invalid', endTime: '2024-01-16T06:00:00Z' },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'SleepSession',
        unit: '',
        type: 'sleep',
      });

      expect(result).toHaveLength(0);
    });

    test('skips when endTime is before startTime', () => {
      const records = [
        { startTime: '2024-01-16T06:00:00Z', endTime: '2024-01-15T22:00:00Z' },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'SleepSession',
        unit: '',
        type: 'sleep',
      });

      expect(result).toHaveLength(0);
    });

    test('processes sleep stages into duration breakdowns', () => {
      const records = [
        {
          startTime: '2024-01-15T22:00:00Z',
          endTime: '2024-01-16T06:00:00Z',
          stages: [
            {
              startTime: '2024-01-15T22:00:00Z',
              endTime: '2024-01-15T22:30:00Z',
              stage: 4,
            }, // LIGHT - 30min
            {
              startTime: '2024-01-15T22:30:00Z',
              endTime: '2024-01-15T23:30:00Z',
              stage: 5,
            }, // DEEP - 60min
            {
              startTime: '2024-01-15T23:30:00Z',
              endTime: '2024-01-16T00:00:00Z',
              stage: 6,
            }, // REM - 30min
            {
              startTime: '2024-01-16T00:00:00Z',
              endTime: '2024-01-16T00:15:00Z',
              stage: 1,
            }, // AWAKE - 15min
            {
              startTime: '2024-01-16T00:15:00Z',
              endTime: '2024-01-16T06:00:00Z',
              stage: 4,
            }, // LIGHT - 5h45m
          ],
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'SleepSession',
        unit: '',
        type: 'sleep',
      }) as AggregatedSleepSession[];

      expect(result).toHaveLength(1);
      expect(result[0].stage_events).toEqual([
        {
          stage_type: 'light',
          start_time: '2024-01-15T22:00:00.000Z',
          end_time: '2024-01-15T22:30:00.000Z',
          duration_in_seconds: 1800,
        },
        {
          stage_type: 'deep',
          start_time: '2024-01-15T22:30:00.000Z',
          end_time: '2024-01-15T23:30:00.000Z',
          duration_in_seconds: 3600,
        },
        {
          stage_type: 'rem',
          start_time: '2024-01-15T23:30:00.000Z',
          end_time: '2024-01-16T00:00:00.000Z',
          duration_in_seconds: 1800,
        },
        {
          stage_type: 'awake',
          start_time: '2024-01-16T00:00:00.000Z',
          end_time: '2024-01-16T00:15:00.000Z',
          duration_in_seconds: 900,
        },
        {
          stage_type: 'light',
          start_time: '2024-01-16T00:15:00.000Z',
          end_time: '2024-01-16T06:00:00.000Z',
          duration_in_seconds: 20700,
        },
      ]);
      expect(result[0].deep_sleep_seconds).toBe(3600); // 60min
      expect(result[0].light_sleep_seconds).toBe(22500); // 30min + 5h45m
      expect(result[0].rem_sleep_seconds).toBe(1800); // 30min
      expect(result[0].awake_sleep_seconds).toBe(900); // 15min
      expect(result[0].time_asleep_in_seconds).toBe(27900); // total minus awake
      expect(result[0].duration_in_seconds).toBe(28800); // full 8 hours
    });

    test('maps generic sleeping and out-of-bed stages into duration totals', () => {
      const records = [
        {
          startTime: '2024-01-15T22:00:00Z',
          endTime: '2024-01-16T01:00:00Z',
          stages: [
            {
              startTime: '2024-01-15T22:00:00Z',
              endTime: '2024-01-15T23:00:00Z',
              stage: 1,
            }, // AWAKE
            {
              startTime: '2024-01-15T23:00:00Z',
              endTime: '2024-01-16T00:00:00Z',
              stage: 2,
            }, // SLEEPING (generic)
            {
              startTime: '2024-01-16T00:00:00Z',
              endTime: '2024-01-16T01:00:00Z',
              stage: 3,
            }, // OUT_OF_BED
          ],
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'SleepSession',
        unit: '',
        type: 'sleep',
      }) as AggregatedSleepSession[];

      expect(result[0].stage_events).toEqual([
        {
          stage_type: 'awake',
          start_time: '2024-01-15T22:00:00.000Z',
          end_time: '2024-01-15T23:00:00.000Z',
          duration_in_seconds: 3600,
        },
        {
          stage_type: 'asleep',
          start_time: '2024-01-15T23:00:00.000Z',
          end_time: '2024-01-16T00:00:00.000Z',
          duration_in_seconds: 3600,
        },
        {
          stage_type: 'awake',
          start_time: '2024-01-16T00:00:00.000Z',
          end_time: '2024-01-16T01:00:00.000Z',
          duration_in_seconds: 3600,
        },
      ]);
      // SLEEPING is asleep, stage unspecified (#4126): time asleep, not light.
      expect(result[0].light_sleep_seconds).toBe(0);
      expect(result[0].awake_sleep_seconds).toBe(7200); // AWAKE + OUT_OF_BED
      expect(result[0].time_asleep_in_seconds).toBe(3600);
    });

    test('counts the full duration as time asleep, not light, when no stages present', () => {
      const records = [
        {
          startTime: '2024-01-15T22:00:00Z',
          endTime: '2024-01-16T06:00:00Z',
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'SleepSession',
        unit: '',
        type: 'sleep',
      }) as AggregatedSleepSession[];

      expect(result[0].stage_events).toHaveLength(0);
      expect(result[0].light_sleep_seconds).toBe(0);
      expect(result[0].deep_sleep_seconds).toBe(0);
      expect(result[0].rem_sleep_seconds).toBe(0);
      expect(result[0].awake_sleep_seconds).toBe(0);
      expect(result[0].time_asleep_in_seconds).toBe(28800);
    });

    test('skips stage entries with invalid timestamps', () => {
      const records = [
        {
          startTime: '2024-01-15T22:00:00Z',
          endTime: '2024-01-16T06:00:00Z',
          stages: [
            {
              startTime: '2024-01-15T22:00:00Z',
              endTime: '2024-01-15T23:00:00Z',
              stage: 5,
            }, // valid DEEP
            { startTime: 'invalid', endTime: '2024-01-16T01:00:00Z', stage: 4 }, // invalid
          ],
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'SleepSession',
        unit: '',
        type: 'sleep',
      }) as AggregatedSleepSession[];

      expect(result[0].stage_events).toEqual([
        {
          stage_type: 'deep',
          start_time: '2024-01-15T22:00:00.000Z',
          end_time: '2024-01-15T23:00:00.000Z',
          duration_in_seconds: 3600,
        },
      ]);
      expect(result[0].deep_sleep_seconds).toBe(3600);
      expect(result[0].time_asleep_in_seconds).toBe(3600);
    });

    test('falls back to full duration when all stages are unknown', () => {
      const records = [
        {
          startTime: '2024-01-15T22:00:00Z',
          endTime: '2024-01-16T06:00:00Z',
          stages: [
            {
              startTime: '2024-01-15T22:00:00Z',
              endTime: '2024-01-16T06:00:00Z',
              stage: 0,
            },
          ],
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'SleepSession',
        unit: '',
        type: 'sleep',
      }) as AggregatedSleepSession[];

      expect(result[0].stage_events).toHaveLength(0);
      expect(result[0].light_sleep_seconds).toBe(0);
      expect(result[0].deep_sleep_seconds).toBe(0);
      expect(result[0].rem_sleep_seconds).toBe(0);
      expect(result[0].awake_sleep_seconds).toBe(0);
      expect(result[0].time_asleep_in_seconds).toBe(28800);
    });
  });

  describe('ExerciseSession records', () => {
    test('skips a session exercise write-back wrote from the diary', () => {
      // #1750: matched by client record id, not this app's package, so dev
      // seed data written from the app is still imported.
      const result = transformHealthRecords(
        [
          {
            startTime: '2024-01-15T08:00:00Z',
            endTime: '2024-01-15T08:30:00Z',
            exerciseType: 79,
            metadata: {
              clientRecordId: 'sparky-exercise-individual-e1-session-1',
            },
          },
        ],
        { recordType: 'ExerciseSession', unit: '', type: 'exercise' }
      );
      expect(result).toHaveLength(0);
    });

    test('creates rich exercise object with mapped activity type', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          exerciseType: 56, // Running
          title: 'Morning Run',
          notes: 'Felt great!',
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        type: 'ExerciseSession',
        source: 'Health Connect',
        activityType: 'Running',
        title: 'Morning Run',
        duration: 3600,
        notes: 'Felt great!',
      });
    });

    test('maps known exercise type codes to names', () => {
      const exerciseTypes = [
        { code: 8, name: 'Biking' },
        { code: 56, name: 'Running' },
        { code: 79, name: 'Walking' },
        { code: 37, name: 'Hiking' },
        { code: 70, name: 'Strength Training' },
        { code: 83, name: 'Yoga' },
        { code: 54, name: 'Rowing Machine' },
        { code: 53, name: 'Rowing' },
      ];

      exerciseTypes.forEach(({ code, name }) => {
        const records = [
          {
            startTime: '2024-01-15T08:00:00Z',
            endTime: '2024-01-15T09:00:00Z',
            exerciseType: code,
          },
        ];
        const result = transformHealthRecords(records, {
          recordType: 'ExerciseSession',
          unit: '',
          type: 'exercise',
        }) as TransformedExerciseSession[];
        expect(result[0].activityType).toBe(name);
      });
    });

    test('falls back to "Exercise Type {code}" for unknown codes', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          exerciseType: 999,
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result[0].activityType).toBe('Exercise Type 999');
    });

    test('falls back to "Exercise Session" when no exerciseType field', () => {
      const records = [
        { startTime: '2024-01-15T08:00:00Z', endTime: '2024-01-15T09:00:00Z' },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result[0].activityType).toBe('Exercise Session');
    });

    // Health Connect has no bowling code, so bowling apps write
    // EXERCISE_TYPE_OTHER_WORKOUT (0) and name the sport in the title.
    test('uses the source title when the type is OTHER_WORKOUT', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          exerciseType: 0,
          title: 'Bowling',
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result[0].activityType).toBe('Bowling');
      expect(result[0].title).toBe('Bowling');
    });

    // 0 is falsy: the old truthiness check skipped EXERCISE_MAP entirely.
    test('maps OTHER_WORKOUT to "Other Workout" when the record has no title', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          exerciseType: 0,
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result[0].activityType).toBe('Other Workout');
    });

    test('uses the source title for codes newer than the map', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          exerciseType: 999,
          title: 'Padel',
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result[0].activityType).toBe('Padel');
    });

    test('uses the source title when the record has no exerciseType at all', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          title: 'Bowling',
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result[0].activityType).toBe('Bowling');
    });

    // The server creates one exercises row per distinct name, so a per-workout
    // nickname must never displace a recognized code.
    test('keeps the mapped name when a specific code carries a nickname title', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          exerciseType: 56,
          title: 'Morning Run',
        },
        {
          startTime: '2024-01-15T10:00:00Z',
          endTime: '2024-01-15T11:00:00Z',
          exerciseType: 9,
          title: 'Hometrainer',
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result[0].activityType).toBe('Running');
      expect(result[0].exercise_source_id).toBe('56');
      expect(result[1].activityType).toBe('Biking (Stationary)');
      expect(result[1].exercise_source_id).toBe('9');
    });

    test('ignores a blank title', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          exerciseType: 0,
          title: '   ',
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result[0].activityType).toBe('Other Workout');
    });

    test('uses activityType as title when no explicit title', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          exerciseType: 56,
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result[0].title).toBe('Running');
    });

    test('skips when startTime or endTime is missing', () => {
      const records = [
        { startTime: '2024-01-15T08:00:00Z', exerciseType: 8 },
        { endTime: '2024-01-15T09:00:00Z', exerciseType: 8 },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      });

      expect(result).toHaveLength(0);
    });

    test('skips when endTime is before startTime', () => {
      const records = [
        {
          startTime: '2024-01-15T09:00:00Z',
          endTime: '2024-01-15T08:00:00Z',
          exerciseType: 8,
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      });

      expect(result).toHaveLength(0);
    });

    test('extracts caloriesBurned from energy.inKilocalories', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          exerciseType: 8,
          energy: { inKilocalories: 350.5 },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result).toHaveLength(1);
      expect(result[0].caloriesBurned).toBe(350.5);
    });

    test('extracts caloriesBurned from energy.inCalories and converts to kcal', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          exerciseType: 8,
          energy: { inCalories: 250000 }, // 250 kcal
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result).toHaveLength(1);
      expect(result[0].caloriesBurned).toBe(250);
    });

    test('defaults caloriesBurned to 0 when energy is missing', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          exerciseType: 8,
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result).toHaveLength(1);
      expect(result[0].caloriesBurned).toBe(0);
    });

    test('defaults caloriesBurned to 0 when energy values are null', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          exerciseType: 8,
          energy: { inKilocalories: null, inCalories: null },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result).toHaveLength(1);
      expect(result[0].caloriesBurned).toBe(0);
    });

    test('defaults caloriesBurned to 0 when energy value is NaN', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          exerciseType: 8,
          energy: { inKilocalories: NaN },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result).toHaveLength(1);
      expect(result[0].caloriesBurned).toBe(0);
    });

    test('converts distance from distance.inMeters to kilometers', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          exerciseType: 8,
          distance: { inMeters: 5000.75 },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result).toHaveLength(1);
      expect(result[0].distance).toBe(5);
    });

    test('omits distance when distance is missing', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          exerciseType: 8,
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result).toHaveLength(1);
      expect(result[0].distance).toBeUndefined();
      expect('distance' in result[0]).toBe(false);
    });

    test('omits distance when distance.inMeters is null', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          exerciseType: 8,
          distance: { inMeters: null },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result).toHaveLength(1);
      expect(result[0].distance).toBeUndefined();
      expect('distance' in result[0]).toBe(false);
    });

    test('omits distance when distance.inMeters is NaN', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          exerciseType: 8,
          distance: { inMeters: NaN },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result).toHaveLength(1);
      expect(result[0].distance).toBeUndefined();
      expect('distance' in result[0]).toBe(false);
    });

    test('rounds caloriesBurned and distance to 2 decimal places', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          exerciseType: 8,
          energy: { inKilocalories: 350.5678 },
          distance: { inMeters: 5234.1234 },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result).toHaveLength(1);
      expect(result[0].caloriesBurned).toBe(350.57);
      expect(result[0].distance).toBe(5.23);
    });

    test('extracts both caloriesBurned and distance from complete wearable record', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          exerciseType: 56,
          title: 'Morning Run',
          energy: { inKilocalories: 450 },
          distance: { inMeters: 7500 },
          steps: 8123,
          notes: 'Great pace today',
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        type: 'ExerciseSession',
        activityType: 'Running',
        title: 'Morning Run',
        duration: 3600,
        caloriesBurned: 450,
        distance: 7.5,
        steps: 8123,
        notes: 'Great pace today',
      });
    });

    test('prefers inKilocalories over inCalories when both are present', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          exerciseType: 8,
          energy: { inKilocalories: 300, inCalories: 500000 },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result).toHaveLength(1);
      expect(result[0].caloriesBurned).toBe(300);
    });

    test('passes through negative energy and distance values', () => {
      // Documents current behavior: negative values are not rejected or clamped
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          exerciseType: 8,
          energy: { inKilocalories: -50 },
          distance: { inMeters: -100 },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result).toHaveLength(1);
      expect(result[0].caloriesBurned).toBe(-50);
      expect(result[0].distance).toBe(-0.1);
    });

    test('includes sets array with duration in seconds', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          exerciseType: 8,
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result[0].sets).toEqual([
        { set_number: 1, set_type: 'Working Set', duration_seconds: 3600 },
      ]);
    });

    test('rounds fractional duration to whole seconds in sets', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T08:01:30.500Z',
          exerciseType: 8,
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result[0].sets).toEqual([
        { set_number: 1, set_type: 'Working Set', duration_seconds: 91 },
      ]);
    });

    test('forwards incomplete_series onto the exercise payload and strips it from raw_data', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          exerciseType: 8,
          gps_points: [{ t: '2024-01-15T08:00:00Z', lat: 37.7, lon: -122.4 }],
          hr_samples: [{ t: '2024-01-15T08:00:00Z', bpm: 138 }],
          laps: [
            {
              lap_index: 1,
              start_time: '2024-01-15T08:00:00Z',
              end_time: '2024-01-15T09:00:00Z',
            },
          ],
          incomplete_series: ['power', 'speed'],
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result).toHaveLength(1);
      expect(result[0].incomplete_series).toEqual(['speed', 'power']);
      expect(result[0].gps_points).toHaveLength(1);
      expect(result[0].hr_samples).toHaveLength(1);
      expect(result[0].laps).toHaveLength(1);
      expect(result[0].raw_data).not.toHaveProperty('incomplete_series');
    });
  });

  describe('BasalMetabolicRate records (complex extraction)', () => {
    test('extracts from basalMetabolicRate.inKilocaloriesPerDay', () => {
      const records = [
        {
          time: '2024-01-15T08:00:00Z',
          basalMetabolicRate: { inKilocaloriesPerDay: 1800 },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'BasalMetabolicRate',
        unit: 'kcal',
        type: 'bmr',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(1800);
    });

    test('extracts from basalMetabolicRate.inCalories', () => {
      const records = [
        {
          time: '2024-01-15T08:00:00Z',
          basalMetabolicRate: { inCalories: 1700 },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'BasalMetabolicRate',
        unit: 'kcal',
        type: 'bmr',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(1700);
    });

    test('extracts from basalMetabolicRate.inKilocalories', () => {
      const records = [
        {
          time: '2024-01-15T08:00:00Z',
          basalMetabolicRate: { inKilocalories: 1600 },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'BasalMetabolicRate',
        unit: 'kcal',
        type: 'bmr',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(1600);
    });

    test('extracts from basalMetabolicRate as direct number', () => {
      const records = [
        { time: '2024-01-15T08:00:00Z', basalMetabolicRate: 1500 },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'BasalMetabolicRate',
        unit: 'kcal',
        type: 'bmr',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(1500);
    });

    test('extracts from record.bmr field', () => {
      const records = [{ time: '2024-01-15T08:00:00Z', bmr: 1400 }];
      const result = transformHealthRecords(records, {
        recordType: 'BasalMetabolicRate',
        unit: 'kcal',
        type: 'bmr',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(1400);
    });

    test('extracts from record.value field', () => {
      const records = [{ time: '2024-01-15T08:00:00Z', value: 1300 }];
      const result = transformHealthRecords(records, {
        recordType: 'BasalMetabolicRate',
        unit: 'kcal',
        type: 'bmr',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(1300);
    });

    test('validates BMR is within reasonable range (0-10000)', () => {
      const records = [
        {
          time: '2024-01-15T08:00:00Z',
          basalMetabolicRate: { inKilocaloriesPerDay: 0 },
        },
        {
          time: '2024-01-16T08:00:00Z',
          basalMetabolicRate: { inKilocaloriesPerDay: 15000 },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'BasalMetabolicRate',
        unit: 'kcal',
        type: 'bmr',
      });

      expect(result).toHaveLength(0); // Both invalid (0 is not > 0, 15000 is not < 10000)
    });

    test('tries multiple date fields (time, startTime, timestamp, date)', () => {
      // The date field uses a full timestamp: toLocalDateString reads a
      // date-only string as UTC midnight, which shifts in zones behind UTC.
      const testCases = [
        { time: atLocalTime('2024-01-15', '12:00'), basalMetabolicRate: 1500 },
        {
          startTime: atLocalTime('2024-01-16', '12:00'),
          basalMetabolicRate: 1500,
        },
        {
          timestamp: atLocalTime('2024-01-17', '12:00'),
          basalMetabolicRate: 1500,
        },
        { date: atLocalTime('2024-01-18', '12:00'), basalMetabolicRate: 1500 },
      ];

      testCases.forEach((record, index) => {
        const result = transformHealthRecords([record], {
          recordType: 'BasalMetabolicRate',
          unit: 'kcal',
          type: 'bmr',
        }) as TransformedRecord[];
        expect(result).toHaveLength(1);
        expect(result[0].date).toBe(`2024-01-${15 + index}`);
      });
    });
  });

  describe('BloodGlucose records', () => {
    test('extracts from level.inMillimolesPerLiter', () => {
      const records = [
        { time: '2024-01-15T08:00:00Z', level: { inMillimolesPerLiter: 5.5 } },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'BloodGlucose',
        unit: 'mmol/L',
        type: 'blood_glucose',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(5.5);
    });

    test('converts mg/dL to mmol/L (divides by 18.018)', () => {
      const records = [
        {
          time: '2024-01-15T08:00:00Z',
          level: { inMilligramsPerDeciliter: 100 },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'BloodGlucose',
        unit: 'mmol/L',
        type: 'blood_glucose',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBeCloseTo(5.55, 1); // 100 / 18.018 ≈ 5.55
    });

    test('extracts from bloodGlucose.inMillimolesPerLiter', () => {
      const records = [
        {
          time: '2024-01-15T08:00:00Z',
          bloodGlucose: { inMillimolesPerLiter: 6.0 },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'BloodGlucose',
        unit: 'mmol/L',
        type: 'blood_glucose',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(6.0);
    });

    test('extracts from numeric level field', () => {
      const records = [{ time: '2024-01-15T08:00:00Z', level: 5.0 }];
      const result = transformHealthRecords(records, {
        recordType: 'BloodGlucose',
        unit: 'mmol/L',
        type: 'blood_glucose',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(5.0);
    });
  });

  describe('Vo2Max records (multiple extraction strategies)', () => {
    test('extracts from record.vo2Max', () => {
      const records = [{ time: '2024-01-15T08:00:00Z', vo2Max: 45.5 }];
      const result = transformHealthRecords(records, {
        recordType: 'Vo2Max',
        unit: 'ml/kg/min',
        type: 'vo2max',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(45.5);
    });

    test('extracts from record.vo2', () => {
      const records = [{ time: '2024-01-15T08:00:00Z', vo2: 42.0 }];
      const result = transformHealthRecords(records, {
        recordType: 'Vo2Max',
        unit: 'ml/kg/min',
        type: 'vo2max',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(42.0);
    });

    test('extracts from record.value', () => {
      const records = [{ time: '2024-01-15T08:00:00Z', value: 40.0 }];
      const result = transformHealthRecords(records, {
        recordType: 'Vo2Max',
        unit: 'ml/kg/min',
        type: 'vo2max',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(40.0);
    });

    test('extracts from record.vo2MillilitersPerMinuteKilogram', () => {
      const records = [
        { time: '2024-01-15T08:00:00Z', vo2MillilitersPerMinuteKilogram: 38.0 },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'Vo2Max',
        unit: 'ml/kg/min',
        type: 'vo2max',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(38.0);
    });

    test('handles string values with comma decimal separator', () => {
      const records = [
        {
          time: '2024-01-15T08:00:00Z',
          vo2MillilitersPerMinuteKilogram: '49,51',
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'Vo2Max',
        unit: 'ml/kg/min',
        type: 'vo2max',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBeCloseTo(49.51);
    });

    test('handles string values with dot decimal separator', () => {
      const records = [{ time: '2024-01-15T08:00:00Z', vo2Max: '45.5' }];
      const result = transformHealthRecords(records, {
        recordType: 'Vo2Max',
        unit: 'ml/kg/min',
        type: 'vo2max',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBeCloseTo(45.5);
    });

    test('validates Vo2Max is within reasonable range (0-100)', () => {
      const records = [
        { time: '2024-01-15T08:00:00Z', vo2Max: 0 },
        { time: '2024-01-16T08:00:00Z', vo2Max: 150 },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'Vo2Max',
        unit: 'ml/kg/min',
        type: 'vo2max',
      });

      expect(result).toHaveLength(0); // Both invalid
    });
  });

  describe('OxygenSaturation records (multiple extraction strategies)', () => {
    test('extracts from percentage.inPercent', () => {
      const records = [
        { time: '2024-01-15T08:00:00Z', percentage: { inPercent: 98.5 } },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'OxygenSaturation',
        unit: '%',
        type: 'oxygen_saturation',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(98.5);
    });

    test('extracts from numeric percentage', () => {
      const records = [{ time: '2024-01-15T08:00:00Z', percentage: 97.0 }];
      const result = transformHealthRecords(records, {
        recordType: 'OxygenSaturation',
        unit: '%',
        type: 'oxygen_saturation',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(97.0);
    });

    test('extracts from record.value', () => {
      const records = [{ time: '2024-01-15T08:00:00Z', value: 96.0 }];
      const result = transformHealthRecords(records, {
        recordType: 'OxygenSaturation',
        unit: '%',
        type: 'oxygen_saturation',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(96.0);
    });

    test('extracts from record.oxygenSaturation', () => {
      const records = [
        { time: '2024-01-15T08:00:00Z', oxygenSaturation: 95.0 },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'OxygenSaturation',
        unit: '%',
        type: 'oxygen_saturation',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(95.0);
    });

    test('extracts from record.spo2', () => {
      const records = [{ time: '2024-01-15T08:00:00Z', spo2: 94.0 }];
      const result = transformHealthRecords(records, {
        recordType: 'OxygenSaturation',
        unit: '%',
        type: 'oxygen_saturation',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(94.0);
    });

    test('validates O2 saturation is within reasonable range (0-100)', () => {
      const records = [
        { time: '2024-01-15T08:00:00Z', percentage: { inPercent: 0 } },
        { time: '2024-01-16T08:00:00Z', percentage: { inPercent: 150 } },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'OxygenSaturation',
        unit: '%',
        type: 'oxygen_saturation',
      });

      expect(result).toHaveLength(0); // Both invalid
    });
  });

  describe('BodyFat records (multiple extraction strategies)', () => {
    test('extracts from percentage.inPercent', () => {
      const records = [
        { time: '2024-01-15T08:00:00Z', percentage: { inPercent: 15.5 } },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'BodyFat',
        unit: '%',
        type: 'body_fat',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(15.5);
    });

    test('extracts from numeric percentage', () => {
      const records = [{ time: '2024-01-15T08:00:00Z', percentage: 18.0 }];
      const result = transformHealthRecords(records, {
        recordType: 'BodyFat',
        unit: '%',
        type: 'body_fat',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(18.0);
    });

    test('extracts from record.value', () => {
      const records = [{ time: '2024-01-15T08:00:00Z', value: 20.0 }];
      const result = transformHealthRecords(records, {
        recordType: 'BodyFat',
        unit: '%',
        type: 'body_fat',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(20.0);
    });

    test('extracts from record.bodyFat', () => {
      const records = [{ time: '2024-01-15T08:00:00Z', bodyFat: 22.0 }];
      const result = transformHealthRecords(records, {
        recordType: 'BodyFat',
        unit: '%',
        type: 'body_fat',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(22.0);
    });

    test('extracts from bodyFatPercentage.inPercent', () => {
      const records = [
        {
          time: '2024-01-15T08:00:00Z',
          bodyFatPercentage: { inPercent: 25.0 },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'BodyFat',
        unit: '%',
        type: 'body_fat',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(25.0);
    });

    test('validates body fat is within reasonable range (0-100)', () => {
      const records = [
        { time: '2024-01-15T08:00:00Z', percentage: { inPercent: -5 } },
        { time: '2024-01-16T08:00:00Z', percentage: { inPercent: 150 } },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'BodyFat',
        unit: '%',
        type: 'body_fat',
      });

      expect(result).toHaveLength(0); // Both invalid
    });
  });

  describe('MenstruationPeriod records (period expansion)', () => {
    test('expands single record to multiple days', () => {
      // Use local dates to ensure consistent behavior across timezones
      const startDate = new Date(2024, 0, 15, 12, 0, 0); // Jan 15, noon local
      const endDate = new Date(2024, 0, 17, 12, 0, 0); // Jan 17, noon local

      const records = [
        {
          startTime: startDate.toISOString(),
          endTime: endDate.toISOString(),
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'MenstruationPeriod',
        unit: '',
        type: 'menstruation',
      }) as TransformedRecord[];

      expect(result).toHaveLength(3);
      expect(result[0].date).toBe(toLocalDateString(startDate));
      expect(result[1].date).toBe(
        toLocalDateString(new Date(2024, 0, 16, 12, 0, 0))
      );
      expect(result[2].date).toBe(toLocalDateString(endDate));
      expect(result.every((r) => r.value === 1)).toBe(true);
    });

    test('creates single record for same-day period', () => {
      // Use local dates
      const startDate = new Date(2024, 0, 15, 8, 0, 0); // Jan 15, 8am local
      const endDate = new Date(2024, 0, 15, 23, 59, 59); // Jan 15, 11:59pm local

      const records = [
        {
          startTime: startDate.toISOString(),
          endTime: endDate.toISOString(),
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'MenstruationPeriod',
        unit: '',
        type: 'menstruation',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].date).toBe(toLocalDateString(startDate));
    });

    test('emits both days when end time-of-day is earlier than start time-of-day', () => {
      // Day 1 20:00 → Day 2 08:00: regression test for premature loop termination
      // when comparing Date objects directly while stepping by 24h.
      const startDate = new Date(2024, 0, 15, 20, 0, 0);
      const endDate = new Date(2024, 0, 16, 8, 0, 0);

      const records = [
        {
          startTime: startDate.toISOString(),
          endTime: endDate.toISOString(),
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'MenstruationPeriod',
        unit: '',
        type: 'menstruation',
      }) as TransformedRecord[];

      expect(result).toHaveLength(2);
      expect(result[0].date).toBe(toLocalDateString(startDate));
      expect(result[1].date).toBe(toLocalDateString(endDate));
    });
  });

  describe('qualitative record types (skip processing)', () => {
    test('CervicalMucus returns empty array', () => {
      const records = [{ time: '2024-01-15T08:00:00Z', value: 3 }];
      const result = transformHealthRecords(records, {
        recordType: 'CervicalMucus',
        unit: '',
        type: 'cervical_mucus',
      });

      expect(result).toHaveLength(0);
    });

    test('MenstruationFlow returns empty array', () => {
      const records = [{ time: '2024-01-15T08:00:00Z', value: 2 }];
      const result = transformHealthRecords(records, {
        recordType: 'MenstruationFlow',
        unit: '',
        type: 'menstruation_flow',
      });

      expect(result).toHaveLength(0);
    });

    test('OvulationTest returns empty array', () => {
      const records = [{ time: '2024-01-15T08:00:00Z', value: 1 }];
      const result = transformHealthRecords(records, {
        recordType: 'OvulationTest',
        unit: '',
        type: 'ovulation_test',
      });

      expect(result).toHaveLength(0);
    });

    test('SexualActivity returns empty array', () => {
      const records = [{ time: '2024-01-15T08:00:00Z', value: 1 }];
      const result = transformHealthRecords(records, {
        recordType: 'SexualActivity',
        unit: '',
        type: 'sexual_activity',
      });

      expect(result).toHaveLength(0);
    });
  });

  describe('sampled records (CyclingPedalingCadence, StepsCadence)', () => {
    test('CyclingPedalingCadence creates record for each sample', () => {
      const records = [
        {
          startTime: atLocalTime('2024-01-15', '08:00'),
          samples: [
            { revolutionsPerMinute: 80 },
            { revolutionsPerMinute: 85 },
            { revolutionsPerMinute: 90 },
          ],
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'CyclingPedalingCadence',
        unit: 'rpm',
        type: 'cycling_cadence',
      }) as TransformedRecord[];

      expect(result).toHaveLength(3);
      expect(result[0].value).toBe(80);
      expect(result[1].value).toBe(85);
      expect(result[2].value).toBe(90);
      expect(result.every((r) => r.date === '2024-01-15')).toBe(true);
    });

    test('StepsCadence creates record for each sample', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          samples: [{ rate: 100 }, { rate: 110 }],
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'StepsCadence',
        unit: 'spm',
        type: 'steps_cadence',
      }) as TransformedRecord[];

      expect(result).toHaveLength(2);
      expect(result[0].value).toBe(100);
      expect(result[1].value).toBe(110);
    });
  });

  describe('other simple records', () => {
    test('Nutrition extracts energy as kcal into a food entry', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T08:00:00Z',
          energy: { inCalories: 500000 },
          mealType: 1,
          metadata: { id: 'hc-1' },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'Nutrition',
        unit: 'kcal',
        type: 'nutrition',
      }) as TransformedNutritionEntry[];

      expect(result).toHaveLength(1);
      expect(result[0].type).toBe('Nutrition');
      expect(result[0].calories).toBe(500); // 500000 calories / 1000 = 500 kcal
      expect(result[0].meal_type).toBe('breakfast');
    });

    test('Nutrition omits bridge-default zero nutrients and rounds float noise', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T08:00:00Z',
          name: 'Bio Volle Melk',
          mealType: 1,
          metadata: { id: 'hc-1' },
          energy: { inKilocalories: 94.5 },
          protein: { inGrams: 4.949999999999999 }, // float noise → 4.95
          totalFat: { inGrams: 5.25 },
          monounsaturatedFat: { inGrams: 0 }, // bridge default for "not provided"
          cholesterol: { inGrams: 0 },
          potassium: { inGrams: 0 },
          sodium: { inGrams: 0.00015 }, // 0.00015 g → 0.15 mg
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'Nutrition',
        unit: 'kcal',
        type: 'nutrition',
      }) as TransformedNutritionEntry[];

      expect(result[0].protein).toBe(4.95); // grams, rounded, no float noise
      expect(result[0].fat).toBe(5.25); // grams
      expect(result[0].sodium).toBe(0.15); // 0.00015 g converted to mg
      // Zeros HC didn't truly set are omitted, not written as 0:
      expect(result[0].monounsaturated_fat).toBeUndefined();
      expect(result[0].cholesterol).toBeUndefined();
      expect(result[0].potassium).toBeUndefined();
    });

    test('Nutrition converts each HC gram value to its Sparky column unit', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T08:00:00Z',
          name: 'Unit Test Food',
          mealType: 2,
          metadata: { id: 'hc-1' },
          protein: { inGrams: 12 }, // macro stays grams
          cholesterol: { inGrams: 0.02 }, // g → mg: 20
          sodium: { inGrams: 0.2 }, // g → mg: 200
          potassium: { inGrams: 0.35 }, // g → mg: 350
          calcium: { inGrams: 0.12 }, // g → mg: 120
          iron: { inGrams: 0.008 }, // g → mg: 8
          vitaminC: { inGrams: 0.06 }, // g → mg: 60
          vitaminA: { inGrams: 0.0009 }, // g → mcg: 900
          caffeine: { inGrams: 0.06 }, // g → mg: 60 (#1958)
          // No dedicated Sparky column → dropped (no canonical unit to store it in):
          magnesium: { inGrams: 0.4 },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'Nutrition',
        unit: 'kcal',
        type: 'nutrition',
      }) as TransformedNutritionEntry[];

      expect(result[0].protein).toBe(12); // grams
      expect(result[0].cholesterol).toBe(20); // mg
      expect(result[0].sodium).toBe(200); // mg
      expect(result[0].potassium).toBe(350); // mg
      expect(result[0].calcium).toBe(120); // mg
      expect(result[0].iron).toBe(8); // mg
      expect(result[0].vitamin_c).toBe(60); // mg
      expect(result[0].vitamin_a).toBe(900); // mcg
      expect(result[0].caffeine_mg).toBe(60); // mg
      // Nutrients without a dedicated column are not forwarded at all:
      expect(
        (result[0] as unknown as { custom_nutrients?: unknown })
          .custom_nutrients
      ).toBeUndefined();
    });

    test('Nutrition keys source_id off HC metadata.id (not clientRecordId)', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          name: 'Keyed Food',
          mealType: 1,
          metadata: { id: 'hc-uuid-123', clientRecordId: 'app-local-1' },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'Nutrition',
        unit: 'kcal',
        type: 'nutrition',
      }) as TransformedNutritionEntry[];

      expect(result[0].source_id).toBe('hc-uuid-123');
    });

    test('Nutrition skips records without an HC metadata.id (no dedupe key)', () => {
      const records = [
        { startTime: '2024-01-15T08:00:00Z', name: 'No Id Food', mealType: 1 },
        {
          startTime: '2024-01-15T09:00:00Z',
          name: 'Has Id',
          mealType: 1,
          metadata: { id: 'hc-1' },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'Nutrition',
        unit: 'kcal',
        type: 'nutrition',
      }) as TransformedNutritionEntry[];

      // Only the record with a stable id is emitted.
      expect(result).toHaveLength(1);
      expect(result[0].source_id).toBe('hc-1');
    });

    test('RestingHeartRate extracts beatsPerMinute', () => {
      const records = [{ time: '2024-01-15T08:00:00Z', beatsPerMinute: 62 }];
      const result = transformHealthRecords(records, {
        recordType: 'RestingHeartRate',
        unit: 'bpm',
        type: 'resting_hr',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(62);
    });

    test('RespiratoryRate extracts rate', () => {
      const records = [{ time: '2024-01-15T08:00:00Z', rate: 16 }];
      const result = transformHealthRecords(records, {
        recordType: 'RespiratoryRate',
        unit: 'brpm',
        type: 'respiratory_rate',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(16);
    });

    test('SleepSession forwards overnight SpO2 and respiratory rate biometrics', () => {
      const records = [
        {
          startTime: '2026-12-29T06:56:00Z',
          endTime: '2026-12-29T14:44:00Z',
          avg_overnight_hrv: 10.7,
          resting_heart_rate: 77,
          average_spo2_value: 97.8,
          lowest_spo2_value: 95.5,
          highest_spo2_value: 99.0,
          average_respiration_value: 15.2,
          lowest_respiration_value: 14.0,
          highest_respiration_value: 16.4,
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'SleepSession',
        unit: 'min',
        type: 'SleepSession',
      });

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        avg_overnight_hrv: 10.7,
        resting_heart_rate: 77,
        average_spo2_value: 97.8,
        lowest_spo2_value: 95.5,
        highest_spo2_value: 99.0,
        average_respiration_value: 15.2,
        lowest_respiration_value: 14.0,
        highest_respiration_value: 16.4,
      });
    });

    test('SkinTemperature transforms baseline + deltas, delta-only, and wake-day offset', () => {
      const records = [
        {
          startTime: '2026-12-28T23:00:00Z',
          endTime: '2026-12-29T07:00:00Z',
          endZoneOffset: { totalSeconds: -21600 },
          baseline: { inCelsius: 34.1 },
          measurementLocation: 3,
          deltas: [
            { time: '2026-12-29T01:00:00Z', delta: { inCelsius: 0.2 } },
            { time: '2026-12-29T04:00:00Z', delta: { inCelsius: 0.4 } },
          ],
        },
        {
          startTime: '2026-12-29T06:00:00Z',
          endTime: '2026-12-29T14:00:00Z',
          endZoneOffset: { totalSeconds: -21600 },
          measurementLocation: 1,
          deltas: [
            { time: '2026-12-29T10:00:00Z', delta: { inCelsius: -0.3 } },
          ],
        },
        {
          startTime: '2026-12-29T06:00:00Z',
          endTime: '2026-12-29T14:00:00Z',
          endZoneOffset: { totalSeconds: -21600 },
          measurementLocation: 2,
          baseline: { inCelsius: 32.5 },
          deltas: [],
        },
        {
          startTime: '2026-12-29T06:00:00Z',
          endTime: '2026-12-29T14:00:00Z',
          deltas: [],
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'SkinTemperature',
        unit: 'celsius',
        type: 'skin_temperature',
      });

      expect(result).toHaveLength(3);
      expect(result[0]).toMatchObject({
        type: 'skin_temperature',
        date: '2026-12-29',
        value: 34.4,
        deviation: 0.3,
        site: 'wrist',
        record_utc_offset_minutes: -360,
      });
      expect(result[1]).toMatchObject({
        type: 'skin_temperature',
        date: '2026-12-29',
        deviation: -0.3,
        site: 'finger',
      });
      expect(result[1]).not.toHaveProperty('value');
      expect(result[2]).toMatchObject({
        type: 'skin_temperature',
        date: '2026-12-29',
        value: 32.5,
        site: 'toe',
      });
    });

    test('Hydration converts volume.inLiters to integer ml and maps to water intake', () => {
      const records = [
        { startTime: '2024-01-15T08:00:00Z', volume: { inLiters: 0.5 } },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'Hydration',
        unit: 'ml',
        type: 'water',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(500);
      expect(result[0].type).toBe('water');
    });

    test('IntermenstrualBleeding returns value 1', () => {
      const records = [{ time: atLocalTime('2024-01-15', '08:00') }];
      const result = transformHealthRecords(records, {
        recordType: 'IntermenstrualBleeding',
        unit: '',
        type: 'intermenstrual_bleeding',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].value).toBe(1);
      expect(result[0].date).toBe('2024-01-15');
    });
  });

  describe('unhandled record types', () => {
    test('returns empty for completely unknown record type', () => {
      const records = [{ time: '2024-01-15T08:00:00Z', value: 123 }];
      const result = transformHealthRecords(records, {
        recordType: 'UnknownType',
        unit: '',
        type: 'unknown',
      });

      expect(result).toHaveLength(0);
    });
  });

  describe('value filtering', () => {
    test('skips records with null value', () => {
      const records = [
        { time: '2024-01-15T08:00:00Z', weight: { inKilograms: null } },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'Weight',
        unit: 'kg',
        type: 'weight',
      });

      expect(result).toHaveLength(0);
    });

    test('skips records with NaN value', () => {
      const records = [
        { time: '2024-01-15T08:00:00Z', weight: { inKilograms: NaN } },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'Weight',
        unit: 'kg',
        type: 'weight',
      });

      expect(result).toHaveLength(0);
    });

    test('skips records with missing date', () => {
      const records = [
        { weight: { inKilograms: 75 } }, // No time field
      ];
      const result = transformHealthRecords(records, {
        recordType: 'Weight',
        unit: 'kg',
        type: 'weight',
      });

      expect(result).toHaveLength(0);
    });
  });

  describe('error resilience', () => {
    test('continues processing when one record throws', () => {
      const badRecord = {
        time: atLocalTime('2024-01-15', '08:00'),
        weight: {
          inKilograms: {
            toFixed: () => {
              throw new Error('boom');
            },
          },
        },
      };
      const goodRecord = {
        time: atLocalTime('2024-01-16', '08:00'),
        weight: { inKilograms: 75 },
      };

      const result = transformHealthRecords([badRecord, goodRecord], {
        recordType: 'Weight',
        unit: 'kg',
        type: 'weight',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].date).toBe('2024-01-16');
    });
  });

  describe('timezone metadata', () => {
    test.each([
      ['Weight', { weight: { inKilograms: 80 } }],
      ['Height', { height: { inMeters: 1.7 } }],
      ['BodyFat', { percentage: 20 }],
      ['BodyWaterMass', { mass: { inKilograms: 40 } }],
      ['BoneMass', { mass: { inKilograms: 3 } }],
      ['LeanBodyMass', { mass: { inKilograms: 60 } }],
      ['BasalMetabolicRate', { basalMetabolicRate: 1600 }],
    ] as const)(
      'keeps the instant and original day of %s across midnight',
      (recordType, fields) => {
        const time = '2026-12-26T23:59:59.123Z';
        const [record] = transformHealthRecords(
          [{ ...fields, time, zoneOffset: { totalSeconds: 20700 } }],
          { recordType, unit: 'test', type: recordType }
        );
        expect(record).toMatchObject({
          timestamp: time,
          date: '2026-12-27',
          record_utc_offset_minutes: 345,
        });
      }
    );

    test('keeps each weight offset across a daylight saving transition, including zero', () => {
      const records = [
        { time: '2026-11-01T06:59:59Z', zoneOffset: { totalSeconds: -25200 } },
        { time: '2026-11-01T10:00:00Z', zoneOffset: { totalSeconds: -28800 } },
        { time: '2026-11-02T00:01:00Z', zoneOffset: { totalSeconds: 0 } },
      ];
      const result = transformHealthRecords(
        records.map((record) => ({ ...record, weight: { inKilograms: 80 } })),
        { recordType: 'Weight', unit: 'kg', type: 'weight' }
      ) as TransformedRecord[];
      expect(result.map((r) => [r.date, r.record_utc_offset_minutes])).toEqual([
        ['2026-10-31', -420],
        ['2026-11-01', -480],
        ['2026-11-02', 0],
      ]);
    });

    test('value transformer includes record_utc_offset_minutes when startZoneOffset present', () => {
      const records = [
        {
          time: '2024-01-15T08:00:00Z',
          weight: { inKilograms: 75.5 },
          startZoneOffset: { totalSeconds: 32400 }, // UTC+9 (540 min)
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'Weight',
        unit: 'kg',
        type: 'weight',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].record_utc_offset_minutes).toBe(540);
      expect(result[0].record_timezone).toBeUndefined();
    });

    test('value transformer omits timezone metadata when zone offset absent', () => {
      const records = [
        { time: '2024-01-15T08:00:00Z', weight: { inKilograms: 75.5 } },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'Weight',
        unit: 'kg',
        type: 'weight',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      expect(result[0].record_utc_offset_minutes).toBeUndefined();
      expect(result[0].record_timezone).toBeUndefined();
    });

    test('handles negative UTC offsets (west of Greenwich)', () => {
      const records = [
        {
          time: '2024-01-15T08:00:00Z',
          weight: { inKilograms: 80 },
          startZoneOffset: { totalSeconds: -18000 }, // UTC-5 (-300 min)
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'Weight',
        unit: 'kg',
        type: 'weight',
      }) as TransformedRecord[];

      expect(result[0].record_utc_offset_minutes).toBe(-300);
    });

    test('handles UTC+0 offset', () => {
      const records = [
        {
          time: '2024-01-15T08:00:00Z',
          weight: { inKilograms: 80 },
          startZoneOffset: { totalSeconds: 0 },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'Weight',
        unit: 'kg',
        type: 'weight',
      }) as TransformedRecord[];

      expect(result[0].record_utc_offset_minutes).toBe(0);
    });

    test('pre-aggregated records do not extract timezone from platform fields', () => {
      const records = [
        {
          date: '2024-01-15',
          value: 5000,
          type: 'step',
          startZoneOffset: { totalSeconds: 32400 },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'Steps',
        unit: 'count',
        type: 'step',
      }) as TransformedRecord[];

      expect(result).toHaveLength(1);
      // Pre-aggregated records bypass value transformers, platform zone offset fields are not extracted
      expect(result[0].record_utc_offset_minutes).toBeUndefined();
    });

    test('pre-aggregated records forward record_timezone when present', () => {
      const records = [
        {
          value: 5000,
          date: '2024-01-15',
          type: 'step',
          record_timezone: 'America/New_York',
        },
        {
          value: 2500,
          date: '2024-01-16',
          type: 'step',
          record_utc_offset_minutes: 540,
        },
        { value: 1000, date: '2024-01-17', type: 'step' },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'Steps',
        unit: 'count',
        type: 'step',
      }) as TransformedRecord[];

      expect(result).toHaveLength(3);
      expect(result[0].record_timezone).toBe('America/New_York');
      expect(result[0].record_utc_offset_minutes).toBeUndefined();
      expect(result[1].record_utc_offset_minutes).toBe(540);
      expect(result[1].record_timezone).toBeUndefined();
      expect(result[2].record_timezone).toBeUndefined();
      expect(result[2].record_utc_offset_minutes).toBeUndefined();
    });

    test('ExerciseSession includes record_utc_offset_minutes from startZoneOffset', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          exerciseType: 56,
          startZoneOffset: { totalSeconds: 32400 }, // UTC+9
          endZoneOffset: { totalSeconds: 32400 },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result).toHaveLength(1);
      expect(result[0].record_utc_offset_minutes).toBe(540);
      expect(result[0].record_timezone).toBeUndefined();
    });

    test('ExerciseSession omits timezone metadata when zone offset absent', () => {
      const records = [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T09:00:00Z',
          exerciseType: 56,
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result).toHaveLength(1);
      expect(result[0].record_utc_offset_minutes).toBeUndefined();
    });

    test('ExerciseSession travel scenario: workout in UTC+9, keeps original offset', () => {
      // User recorded a workout in Tokyo (UTC+9), later syncs from NYC (UTC-5)
      // The record should carry the original UTC+9 offset
      const records = [
        {
          startTime: '2024-01-15T23:00:00Z', // Jan 16 08:00 JST
          endTime: '2024-01-16T00:00:00Z', // Jan 16 09:00 JST
          exerciseType: 56,
          startZoneOffset: { totalSeconds: 32400 }, // UTC+9 (Tokyo)
          endZoneOffset: { totalSeconds: 32400 },
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'ExerciseSession',
        unit: '',
        type: 'exercise',
      }) as TransformedExerciseSession[];

      expect(result).toHaveLength(1);
      expect(result[0].record_utc_offset_minutes).toBe(540);
    });

    test('SleepSession includes record_utc_offset_minutes from endZoneOffset (wake-based)', () => {
      const records = [
        {
          startTime: '2024-01-15T22:00:00Z',
          endTime: '2024-01-16T06:00:00Z',
          startZoneOffset: { totalSeconds: 32400 }, // UTC+9
          endZoneOffset: { totalSeconds: -18000 }, // UTC-5
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'SleepSession',
        unit: '',
        type: 'sleep',
      }) as AggregatedSleepSession[];

      expect(result).toHaveLength(1);
      // Sleep uses endZoneOffset (wake-based) when available
      expect(result[0].record_utc_offset_minutes).toBe(-300);
    });

    test('SleepSession falls back to startZoneOffset when endZoneOffset absent', () => {
      const records = [
        {
          startTime: '2024-01-15T22:00:00Z',
          endTime: '2024-01-16T06:00:00Z',
          startZoneOffset: { totalSeconds: 32400 }, // UTC+9
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'SleepSession',
        unit: '',
        type: 'sleep',
      }) as AggregatedSleepSession[];

      expect(result).toHaveLength(1);
      expect(result[0].record_utc_offset_minutes).toBe(540);
    });

    test('SleepSession omits timezone metadata when zone offsets absent', () => {
      const records = [
        {
          startTime: '2024-01-15T22:00:00Z',
          endTime: '2024-01-16T06:00:00Z',
        },
      ];
      const result = transformHealthRecords(records, {
        recordType: 'SleepSession',
        unit: '',
        type: 'sleep',
      }) as AggregatedSleepSession[];

      expect(result).toHaveLength(1);
      expect(result[0].record_utc_offset_minutes).toBeUndefined();
    });
  });
});

describe('extractTimezoneMetadata', () => {
  test('extracts offset from startZoneOffset by default', () => {
    const rec = { startZoneOffset: { totalSeconds: 32400 } }; // UTC+9
    expect(extractTimezoneMetadata(rec)).toEqual({
      record_utc_offset_minutes: 540,
    });
  });

  test('extracts offset from endZoneOffset when preferEnd is true', () => {
    const rec = {
      startZoneOffset: { totalSeconds: 32400 },
      endZoneOffset: { totalSeconds: -18000 },
    };
    expect(extractTimezoneMetadata(rec, true)).toEqual({
      record_utc_offset_minutes: -300,
    });
  });

  test('falls back to endZoneOffset when startZoneOffset missing', () => {
    const rec = { endZoneOffset: { totalSeconds: 3600 } }; // UTC+1
    expect(extractTimezoneMetadata(rec)).toEqual({
      record_utc_offset_minutes: 60,
    });
  });

  test('falls back to startZoneOffset when preferEnd and endZoneOffset missing', () => {
    const rec = { startZoneOffset: { totalSeconds: 3600 } };
    expect(extractTimezoneMetadata(rec, true)).toEqual({
      record_utc_offset_minutes: 60,
    });
  });

  test('returns empty object when no zone offset fields present', () => {
    expect(extractTimezoneMetadata({})).toEqual({});
  });

  test('rounds non-integer offset minutes', () => {
    // Some zones have 30/45-minute offsets (e.g., India UTC+5:30 = 19800s)
    const rec = { startZoneOffset: { totalSeconds: 19800 } };
    expect(extractTimezoneMetadata(rec)).toEqual({
      record_utc_offset_minutes: 330,
    });
  });
});

describe('own-app exclusion (writeback feedback-loop guard)', () => {
  const OWN = 'com.sparky.app';
  afterEach(() => setOwnPackageName(null)); // don't leak into other tests

  test('Nutrition: records written by our own app are dropped, others pass', () => {
    setOwnPackageName(OWN);
    const records = [
      {
        startTime: '2024-01-15T08:00:00Z',
        name: 'Ours',
        mealType: 1,
        metadata: { id: 'a', dataOrigin: OWN },
      },
      {
        startTime: '2024-01-15T09:00:00Z',
        name: 'Theirs',
        mealType: 1,
        metadata: { id: 'b', dataOrigin: 'com.other.app' },
      },
    ];
    const result = transformHealthRecords(records, {
      recordType: 'Nutrition',
      unit: 'kcal',
      type: 'nutrition',
    }) as TransformedNutritionEntry[];
    expect(result).toHaveLength(1);
    expect(result[0].food_name).toBe('Theirs');
  });

  test('Hydration: records written by our own app are dropped, others pass', () => {
    setOwnPackageName(OWN);
    const records = [
      {
        startTime: '2024-01-15T08:00:00Z',
        volume: { inLiters: 0.5 },
        metadata: { dataOrigin: OWN },
      },
      {
        startTime: '2024-01-15T09:00:00Z',
        volume: { inLiters: 0.3 },
        metadata: { dataOrigin: 'com.other.app' },
      },
    ];
    const result = transformHealthRecords(records, {
      recordType: 'Hydration',
      unit: 'ml',
      type: 'water',
    }) as TransformedRecord[];
    expect(result).toHaveLength(1);
    expect(result[0].value).toBe(300);
  });

  test('with no own package set, nothing is excluded', () => {
    const records = [
      {
        startTime: '2024-01-15T08:00:00Z',
        name: 'X',
        mealType: 1,
        metadata: { id: 'a', dataOrigin: OWN },
      },
    ];
    const result = transformHealthRecords(records, {
      recordType: 'Nutrition',
      unit: 'kcal',
      type: 'nutrition',
    }) as TransformedNutritionEntry[];
    expect(result).toHaveLength(1);
  });
});

describe('Speed and Power standalone records', () => {
  test('transforms native multi-sample Speed records with per-sample day bucketing and timezone offset', () => {
    const records = [
      {
        startTime: '2024-01-15T23:55:00',
        endTime: '2024-01-16T00:10:00',
        startZoneOffset: { totalSeconds: 3600 },
        samples: [
          {
            time: '2024-01-15T23:58:00',
            speed: { inMetersPerSecond: 3.456 },
          },
          {
            time: '2024-01-16T00:02:00',
            speed: { inMetersPerSecond: 0 },
          },
          {
            time: '2024-01-16T00:05:00',
            speed: { inMetersPerSecond: Number.NaN },
          },
        ],
      },
    ];

    const result = transformHealthRecords(records, {
      recordType: 'Speed',
      unit: 'm/s',
      type: 'speed',
    }) as TransformedRecord[];

    expect(result).toEqual([
      {
        value: 3.46,
        type: 'speed',
        date: '2024-01-15',
        unit: 'm/s',
        source: 'Health Connect',
        timestamp: '2024-01-15T23:58:00',
        record_utc_offset_minutes: 60,
      },
      {
        value: 0,
        type: 'speed',
        date: '2024-01-16',
        unit: 'm/s',
        source: 'Health Connect',
        timestamp: '2024-01-16T00:02:00',
        record_utc_offset_minutes: 60,
      },
    ]);
  });

  test('transforms native multi-sample Power records and skips empty samples arrays', () => {
    const t1 = atLocalTime('2024-01-15', '10:00');
    const t2 = atLocalTime('2024-01-15', '10:01');
    const records = [
      {
        startTime: t1,
        endTime: t2,
        samples: [
          { time: t1, power: { inWatts: 215.789 } },
          { time: t2, power: { inWatts: 240 } },
        ],
      },
      {
        startTime: t1,
        endTime: t2,
        samples: [],
      },
    ];

    const result = transformHealthRecords(records, {
      recordType: 'Power',
      unit: 'watts',
      type: 'power',
    }) as TransformedRecord[];

    expect(result).toEqual([
      {
        value: 215.79,
        type: 'power',
        date: '2024-01-15',
        unit: 'watts',
        source: 'Health Connect',
        timestamp: t1,
      },
      {
        value: 240,
        type: 'power',
        date: '2024-01-15',
        unit: 'watts',
        source: 'Health Connect',
        timestamp: t2,
      },
    ]);
  });

  test('preserves backward compatibility for flat Speed and Power fixtures', () => {
    const startTime = atLocalTime('2024-01-15', '08:00');
    const speedResult = transformHealthRecords(
      [{ startTime, speed: { inMetersPerSecond: 4.125 } }],
      { recordType: 'Speed', unit: 'm/s', type: 'speed' }
    ) as TransformedRecord[];
    const powerResult = transformHealthRecords(
      [{ startTime, power: { inWatts: 185.4 } }],
      { recordType: 'Power', unit: 'watts', type: 'power' }
    ) as TransformedRecord[];

    expect(speedResult).toEqual([
      {
        value: 4.13,
        type: 'speed',
        date: '2024-01-15',
        unit: 'm/s',
        source: 'Health Connect',
      },
    ]);
    expect(powerResult).toEqual([
      {
        value: 185.4,
        type: 'power',
        date: '2024-01-15',
        unit: 'watts',
        source: 'Health Connect',
      },
    ]);
  });
});
