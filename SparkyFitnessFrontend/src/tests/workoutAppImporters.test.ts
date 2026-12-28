import { parseWorkoutAppCsv } from '@workspace/shared';

describe('parseWorkoutAppCsv', () => {
  it('auto-detects and parses Hevy CSV including localized dates', () => {
    const hevyCsv = [
      'title,start_time,end_time,description,exercise_title,superset_id,exercise_notes,set_index,set_type,weight_kg,reps,distance_km,duration_seconds,rpe',
      '"Morning Session","01 Aug 2024, 18:23","01 Aug 2024, 19:30","Solid pace","Bench Press (Barbell)",,"",0,"warmup",40,8,,,',
      '"Morning Session","01 Aug 2024, 18:23","01 Aug 2024, 19:30","Solid pace","Bench Press (Barbell)",,"Pause at chest",1,"normal",100,5,,,8',
    ].join('\n');

    const res = parseWorkoutAppCsv(hevyCsv, {
      targetWeightUnit: 'kg',
      targetDistanceUnit: 'km',
    });
    expect(res.detectedApp).toBe('hevy');
    expect(res.entries).toHaveLength(1);
    const first = res.entries[0]!;
    expect(first.entry_date).toBe('2024-08-01');
    expect(first.preset_name).toBe('Morning Session');
    expect(first.entry_notes).toBe('Solid pace');
    expect(first.sets).toHaveLength(2);
    expect(first.sets[0]?.set_type).toBe('warmup');
    expect(first.sets[1]?.weight).toBe(100);
  });

  it('auto-detects and parses Strong CSV with Rest Timer skipping and set types', () => {
    const strongCsv = [
      'Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE',
      '2024-03-04 18:00:00,"Push, heavy",1h 5m,Bench Press (Barbell),W,95,5,0,0,,,',
      '2024-03-04 18:00:00,"Push, heavy",1h 5m,Bench Press (Barbell),1,185,5,0,0,"Controlled",,8',
      '2024-03-04 18:00:00,"Push, heavy",1h 5m,Bench Press (Barbell),Rest Timer,0,0,0,90,,,',
    ].join('\n');

    const res = parseWorkoutAppCsv(strongCsv, {
      targetWeightUnit: 'kg',
      targetDistanceUnit: 'km',
      fallbackWeightUnit: 'lbs',
    });
    expect(res.detectedApp).toBe('strong');
    expect(res.entries).toHaveLength(1);
    const first = res.entries[0]!;
    expect(first.sets).toHaveLength(2);
    expect(first.sets[0]?.set_type).toBe('warmup');
    expect(first.sets[1]?.notes).toBe('Controlled');
  });

  it('auto-detects and parses FitNotes Android and iOS CSVs', () => {
    const androidCsv = [
      'Date,Exercise,Category,Weight,Weight Unit,Reps,Distance,Distance Unit,Time,Comment',
      '2025-09-24,Squat,Legs,220,lbs,5,,,,',
    ].join('\n');
    const iosCsv = [
      'Date,Exercise,Category,Weight (kg),Weight (lbs),Reps,Distance,Distance Unit,Time,Notes,Kind',
      '2025-05-05,Squat,Legs,,225,5,,,,,Working',
      '2025-05-05,Squat,Legs,,135,8,,,,,Warm-up',
    ].join('\n');

    const resAndroid = parseWorkoutAppCsv(androidCsv, {
      targetWeightUnit: 'kg',
      targetDistanceUnit: 'km',
    });
    expect(resAndroid.detectedApp).toBe('fitnotes_android');
    expect(resAndroid.entries[0]?.sets[0]?.weight).toBeCloseTo(99.79, 1);

    const resIos = parseWorkoutAppCsv(iosCsv, {
      targetWeightUnit: 'kg',
      targetDistanceUnit: 'km',
    });
    expect(resIos.detectedApp).toBe('fitnotes_ios');
    expect(resIos.entries[0]?.sets).toHaveLength(2);
    expect(resIos.entries[0]?.sets[1]?.set_type).toBe('warmup');
  });

  it('auto-detects and parses StrongLifts 5x5 CSV with LB columns and slash dates', () => {
    const slCsv = [
      'Date (yyyy/mm/dd),Workout,Workout Name,Program Name,Body Weight (LB),Exercise,Set 1 (Reps),Set 1 (LB),Set 2 (Reps),Set 2 (LB)',
      '2023/11/27,1,"Workout A","Stronglifts 5×5",188,"Squat",5,180,5,180',
    ].join('\n');

    const res = parseWorkoutAppCsv(slCsv, {
      targetWeightUnit: 'lbs',
      targetDistanceUnit: 'miles',
    });
    expect(res.detectedApp).toBe('stronglifts');
    expect(res.entries[0]?.entry_date).toBe('2023-11-27');
    expect(res.entries[0]?.preset_name).toBe('Workout A');
    expect(res.entries[0]?.sets).toHaveLength(2);
    expect(res.entries[0]?.sets[0]?.weight).toBe(180);
  });

  it('auto-detects and parses Liftosaur CSV and skips uncompleted sets', () => {
    const liftosaurCsv = [
      'Workout DateTime,Program,Day Name,Exercise,Is Warmup Set?,Required Reps,Completed Reps,Completed Weight Value,Completed Weight Unit,Completed Set Time Seconds,Notes',
      '2026-03-10T17:00:00.000Z,Linear,Day A,Deadlift,0,5,5,140,kg,,Smooth lockout',
      '2026-03-10T17:00:00.000Z,Linear,Day A,Deadlift,0,5,,140,kg,,',
    ].join('\n');

    const res = parseWorkoutAppCsv(liftosaurCsv, {
      targetWeightUnit: 'kg',
      targetDistanceUnit: 'km',
    });
    expect(res.detectedApp).toBe('liftosaur');
    expect(res.entries[0]?.preset_name).toBe('Linear · Day A');
    expect(res.entries[0]?.sets).toHaveLength(1);
  });
});
