import { describe, expect, it } from 'vitest';
import garminMeasurementMapping, {
  parseGarminBloodPressure,
  parseGarminHealthMeasurements,
} from '../integrations/garminconnect/garminMeasurementMapping.js';

describe('Garmin daily calorie measurement mapping', () => {
  it('routes active calories through the deduplicated Active Calories path', () => {
    expect(garminMeasurementMapping.active_calories).toEqual({
      targetType: 'custom',
      name: 'Active Calories',
      dataType: 'numeric',
      measurementType: 'kcal',
      frequency: 'Daily',
    });
  });

  it('stores Garmin resting calories as check-in BMR', () => {
    expect(garminMeasurementMapping.bmr_calories).toEqual({
      targetType: 'check_in',
      field: 'bmr',
      dataType: 'numeric',
      measurementType: 'kcal',
    });
  });

  it('stores Garmin total calories as a reportable daily measurement', () => {
    expect(garminMeasurementMapping.total_calories).toEqual({
      targetType: 'custom',
      name: 'total_calories',
      dataType: 'numeric',
      measurementType: 'kcal',
      frequency: 'Daily',
    });
  });
});

describe('parseGarminHealthMeasurements', () => {
  it('ignores zero values for water, weight, and body_fat_percentage', () => {
    const rawData = {
      hydration: [{ date: '2026-09-14', hydration: 0 }],
      body_composition: [
        {
          date: '2026-09-14',
          weight: 0,
          body_fat_percentage: 0,
          muscle_mass: 45.2,
        },
      ],
    };

    const parsed = parseGarminHealthMeasurements(rawData);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toEqual({
      type: 'muscle_mass_kg',
      value: 45.2,
      date: '2026-09-14',
      source: 'garmin',
      dataType: 'numeric',
      measurementType: 'kg',
    });
  });

  it('parses positive hydration values correctly', () => {
    const rawData = {
      hydration: [{ date: '2026-09-14', hydration: 750 }],
    };

    const parsed = parseGarminHealthMeasurements(rawData);
    expect(parsed).toEqual([
      {
        type: 'water',
        value: 750,
        date: '2026-09-14',
        source: 'garmin',
        dataType: 'numeric',
        measurementType: 'ml',
      },
    ]);
  });
});

describe('parseGarminBloodPressure', () => {
  it.each([
    ['120/80, 62 bpm', { systolic: 120, diastolic: 80, pulse: 62 }],
    ['120/80, 62.4 bpm', { systolic: 120, diastolic: 80, pulse: 62.4 }],
    ['123/81', { systolic: 123, diastolic: 81, pulse: null }],
    ['123/81, None bpm', { systolic: 123, diastolic: 81, pulse: null }],
  ])('reads %s (#4700)', (value, expected) => {
    expect(parseGarminBloodPressure(value)).toEqual(expected);
  });

  it('refuses anything else', () => {
    expect(parseGarminBloodPressure('n/a')).toBeNull();
    expect(parseGarminBloodPressure(120)).toBeNull();
  });
});

describe('Garmin blood pressure (#3844)', () => {
  it('stores each reading as numeric systolic and diastolic values', () => {
    expect(
      parseGarminHealthMeasurements({
        blood_pressure: [
          {
            date: '2026-08-01',
            value: '120/80, 62 bpm',
            timestamp: '2026-08-01 14:30:00.0',
          },
        ],
      })
    ).toEqual([
      {
        type: 'blood_pressure_systolic',
        value: 120,
        date: '2026-08-01',
        source: 'garmin',
        dataType: 'numeric',
        measurementType: 'mmHg',
      },
      {
        type: 'blood_pressure_diastolic',
        value: 80,
        date: '2026-08-01',
        source: 'garmin',
        dataType: 'numeric',
        measurementType: 'mmHg',
      },
    ]);
  });

  it('skips a reading it cannot read', () => {
    expect(
      parseGarminHealthMeasurements({
        blood_pressure: [{ date: '2026-08-01', value: 'n/a' }],
      })
    ).toEqual([]);
  });
});

describe('Garmin recovery time unit', () => {
  it('labels Recovery Time in minutes, the unit Garmin reports', () => {
    expect(garminMeasurementMapping.recovery_time?.measurementType).toBe(
      'minutes'
    );
  });
});
