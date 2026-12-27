import { describe, expect, it } from 'vitest';
import {
  GYM_EQUIPMENT,
  type GymGear,
  gymExerciseFit,
  gymStartingSet,
  sortByGymFit,
} from '@workspace/shared';

const home = gymStartingSet('home_dumbbells');
const nothing = gymStartingSet('bodyweight');
const fullGym = gymStartingSet('full_gym');

const fit = (name: string, equipment: string[], gym: GymGear = home) =>
  gymExerciseFit({ name, equipment }, gym);

describe('gymExerciseFit', () => {
  it('marks a bench press, not a floor press, at home without a bench', () => {
    expect(fit('Dumbbell Bench Press', ['dumbbell'])).toEqual({
      status: 'missing',
      missingEquipment: [],
      missingFeatures: ['bench'],
    });
    expect(fit('Dumbbell Floor Press', ['dumbbell']).status).toBe('fits');
  });

  it('allows only bodyweight work at a gym with nothing ticked', () => {
    expect(fit('Push-Up', ['body only'], nothing).status).toBe('fits');
    expect(fit('Dumbbell Curl', ['dumbbell'], nothing).status).toBe('missing');
  });

  it('calls an exercise with no equipment recorded unknown', () => {
    expect(fit('Mystery Move', [], nothing).status).toBe('unknown');
    expect(
      gymExerciseFit({ name: 'Mystery Move', equipment: null }, nothing).status
    ).toBe('unknown');
  });

  it('needs a rack for a barbell squat and a bar for pull-ups', () => {
    const barbellOnly = { equipment: ['barbell'], features: [] };
    expect(
      fit('Barbell Squat', ['barbell'], barbellOnly).missingFeatures
    ).toEqual(['rack']);
    expect(fit('Zercher Squat', ['barbell'], barbellOnly).status).toBe('fits');
    expect(fit('Pull-Up', ['body only'], nothing).missingFeatures).toEqual([
      'pull_up_bar',
    ]);
  });

  it('asks no bench of a fixed machine', () => {
    expect(
      fit('Machine Bench Press', ['machine'], fullGym).missingFeatures
    ).toEqual([]);
    expect(
      fit('Smith Machine Bench Press', ['machine'], {
        equipment: ['machine'],
        features: [],
      }).missingFeatures
    ).toEqual(['bench']);
  });

  it('counts a full gym as having everything', () => {
    for (const item of GYM_EQUIPMENT) {
      expect(fit('Any Lift', [item], fullGym).status).toBe('fits');
    }
  });
});

describe('sortByGymFit', () => {
  it('lists unknown after what fits, and keeps what does not fit', () => {
    const items = [
      { name: 'Barbell Row', equipment: ['barbell'] },
      { name: 'Mystery Move', equipment: [] },
      { name: 'Dumbbell Row', equipment: ['dumbbell'] },
    ];
    expect(
      sortByGymFit(items, home, (item) => item).map((item) => item.name)
    ).toEqual(['Dumbbell Row', 'Mystery Move', 'Barbell Row']);
  });
});
