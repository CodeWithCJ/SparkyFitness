import { describe, expect, it } from 'vitest';
import {
  countedActivitySteps,
  defaultLinkResolution,
  defaultLinkSupplies,
  defaultLinkSuppliesSeenFrom,
  linkSuppliesOfSide,
  mergeLinkedSessions,
  type ExerciseSessionResponse,
  type LinkSideDetails,
} from '@workspace/shared';

const nothing: LinkSideDetails = {
  exercise_count: 1,
  set_count: 0,
  duration_minutes: 0,
  distance: null,
  steps: null,
  avg_heart_rate: null,
  has_route: false,
};

describe('defaultLinkSupplies', () => {
  it('takes exercises from the logged side and the rest from the watch', () => {
    const choice = defaultLinkSupplies(
      { ...nothing, set_count: 3, duration_minutes: 30 },
      { ...nothing, duration_minutes: 42, avg_heart_rate: 140 }
    );

    expect(choice).toEqual({
      exercises: 'logged',
      route: 'synced',
      heart_rate: 'synced',
    });
    expect(linkSuppliesOfSide(choice, 'logged')).toEqual(['exercises']);
    expect(linkSuppliesOfSide(choice, 'synced')).toEqual([
      'route',
      'heart_rate',
    ]);
  });

  it('takes each group from the only side that has it', () => {
    expect(
      defaultLinkSupplies(
        { ...nothing, distance: 5, duration_minutes: 30, avg_heart_rate: 130 },
        { ...nothing, set_count: 4, duration_minutes: 30 }
      )
    ).toEqual({
      exercises: 'synced',
      route: 'logged',
      heart_rate: 'logged',
    });
  });
});

// Only the fields the merge reads; the rest of a session does not affect it.
function session(fields: Record<string, unknown>): ExerciseSessionResponse {
  return {
    type: 'individual',
    entry_date: '2026-10-23',
    distance: null,
    steps: null,
    avg_heart_rate: null,
    calories_applied: null,
    link_supplies: null,
    calorie_link_role: null,
    notes: null,
    ...fields,
  } as unknown as ExerciseSessionResponse;
}

const logged = session({
  id: 'logged',
  source: 'manual',
  name: 'Bench Press',
  duration_minutes: 30,
  calories_burned: 200,
  calories_applied: 0,
  calorie_link_id: 'link',
});
const watch = session({
  id: 'watch',
  source: 'garmin',
  name: 'Strength',
  duration_minutes: 42,
  calories_burned: 310,
  avg_heart_rate: 140,
  distance: 1.2,
  notes: 'from watch',
  calorie_link_id: 'link',
});

describe('mergeLinkedSessions', () => {
  it('shows a linked pair once, with each side supplying its part', () => {
    const [workout, ...rest] = mergeLinkedSessions([watch, logged]);

    expect(rest).toEqual([]);
    expect(workout!.session).toMatchObject({
      id: 'logged',
      name: 'Bench Press',
      duration_minutes: 42,
      avg_heart_rate: 140,
      distance: 1.2,
      notes: 'from watch',
      calories_applied: 310,
    });
    expect(workout!.linked?.sources.map((s) => s.id)).toEqual([
      'logged',
      'watch',
    ]);
  });

  it("keeps the logged side's time when the link says so", () => {
    const [workout] = mergeLinkedSessions([
      { ...logged, link_supplies: ['exercises', 'route'] },
      { ...watch, link_supplies: ['heart_rate'] },
    ] as ExerciseSessionResponse[]);

    expect(workout!.session).toMatchObject({
      duration_minutes: 30,
      avg_heart_rate: 140,
      // Only the watch has a distance, so it is still shown.
      distance: 1.2,
    });
  });

  it('times a logged entry from its sets when it has no duration', () => {
    const [workout] = mergeLinkedSessions([
      {
        ...logged,
        duration_minutes: 0,
        sets: [{ duration: 600, rest_time: 60 }],
        link_supplies: ['exercises', 'route'],
      },
      { ...watch, link_supplies: ['heart_rate'] },
    ] as unknown as ExerciseSessionResponse[]);

    expect(workout!.session).toMatchObject({ duration_minutes: 11 });
  });

  it('keeps a duration and steps only the other copy recorded', () => {
    const app = session({
      id: 'logged',
      source: 'manual',
      name: 'Walk',
      duration_minutes: 25,
      steps: 3000,
      calorie_link_id: 'link',
      link_supplies: ['exercises'],
    });
    const tracker = session({
      id: 'watch',
      source: 'garmin',
      name: 'Walk',
      duration_minutes: 0,
      avg_heart_rate: 120,
      calorie_link_id: 'link',
      link_supplies: ['route', 'heart_rate'],
    });

    expect(mergeLinkedSessions([app, tracker])[0]!.session).toMatchObject({
      duration_minutes: 25,
      steps: 3000,
      avg_heart_rate: 120,
    });
  });

  it('takes heart rate and its source from the side that has them', () => {
    const [workout] = mergeLinkedSessions([
      { ...logged, link_supplies: ['exercises', 'heart_rate'] },
      { ...watch, hr_source: 'watch', link_supplies: ['route'] },
    ] as unknown as ExerciseSessionResponse[]);

    expect(workout!.session).toMatchObject({
      avg_heart_rate: 140,
      hr_source: 'watch',
    });
    expect(workout!.linked?.stats.hr_sources).toEqual(['watch']);
  });

  it('keeps the only maximum when the average comes from the other copy', () => {
    const [workout] = mergeLinkedSessions([
      { ...logged, avg_heart_rate: 130, link_supplies: ['exercises'] },
      {
        ...watch,
        avg_heart_rate: null,
        max_heart_rate: 180,
        link_supplies: ['route', 'heart_rate'],
      },
    ] as unknown as ExerciseSessionResponse[]);

    expect(workout!.session).toMatchObject({
      avg_heart_rate: 130,
      max_heart_rate: 180,
    });
  });

  it('leaves a copy whose partner is not in the list as it is', () => {
    expect(mergeLinkedSessions([logged])).toEqual([
      { session: logged, linked: null },
    ]);
  });
});

describe('countedActivitySteps', () => {
  const walk = (id: string, steps: number, link: string | null) =>
    session({
      id,
      source: 'Garmin',
      calorie_link_id: link,
      calorie_link_role: id === 'a' ? 'primary' : 'secondary',
      calories_burned: 100,
      duration_minutes: 30,
      steps,
    });

  it('counts the steps of a linked pair once', () => {
    expect(
      countedActivitySteps([walk('a', 4000, 'l'), walk('b', 4200, 'l')])
    ).toBe(4200);
  });

  it('adds the steps of two workouts that are not linked', () => {
    expect(
      countedActivitySteps([walk('a', 4000, null), walk('b', 4200, null)])
    ).toBe(8200);
  });
});

describe('defaultLinkResolution', () => {
  it('counts the watch, unless it recorded no calories', () => {
    expect(defaultLinkResolution(false, 300, 250)).toBe('synced');
    expect(defaultLinkResolution(false, 300, 0)).toBe('sparkyfitness');
    expect(defaultLinkResolution(true, 250, 300)).toBe('sparkyfitness');
    expect(defaultLinkResolution(true, 0, 300)).toBe('synced');
  });
});

describe('defaultLinkSuppliesSeenFrom', () => {
  const watch = { ...nothing, duration_minutes: 42, avg_heart_rate: 140 };
  const mine = { ...nothing, set_count: 3, duration_minutes: 30 };

  it('gives the same choice from either side of the pair', () => {
    expect(defaultLinkSuppliesSeenFrom(mine, watch, false)).toEqual({
      exercises: 'this',
      route: 'other',
      heart_rate: 'other',
    });
    expect(defaultLinkSuppliesSeenFrom(watch, mine, true)).toEqual({
      exercises: 'other',
      route: 'this',
      heart_rate: 'this',
    });
  });
});
