import { describe, expect, it } from 'vitest';
import {
  achievementDayMarks,
  achievementLevelForXp,
  achievementMarkId,
  achievementRecords,
  achievementRules,
  achievementWorkouts,
  addDays,
  awardEventProgress,
  evaluateAchievementBadges,
  nextAchievementStreak,
  NO_ACHIEVEMENT_STREAK,
  planAchievementWeek,
  scoreAchievementDay,
  scoreAchievementQuests,
  xpForLevel,
  type AchievementDayFacts,
  type AchievementDayInput,
  type AchievementDayTargets,
  type AchievementEntry,
  type AchievementSet,
  type AchievementStreak,
  type ChallengeEntry,
} from '@workspace/shared';
import type { MemberEntryRow } from '../models/challengeRepository.js';
import { achievementEntriesByDay } from '../services/achievementService.js';

const rules = achievementRules();
const DAY = '2027-01-04'; // a Monday

const targets: AchievementDayTargets = {
  stepGoal: null,
  proteinGoal: 150,
  waterGoalMl: 1920,
  sleepNeedHours: 7,
};
const nothing: AchievementDayInput = {
  workouts: [],
  records: [],
  steps: 0,
  foodLogged: false,
  proteinG: 0,
  waterMl: 0,
  sleepSeconds: 0,
  routine: false,
  mood: false,
  mindfulness: false,
};
const workout = (minutes: number) => ({
  id: 'w',
  minutes,
  workingSets: 0,
  distanceM: 0,
  sport: 'running' as const,
});
const score = (input: Partial<AchievementDayInput>) =>
  scoreAchievementDay({ ...nothing, ...input }, targets, rules);

let nextId = 0;
function row(
  entry: Partial<ChallengeEntry>,
  extra: Partial<Omit<AchievementEntry, 'entry'>> = {}
): AchievementEntry {
  nextId += 1;
  return {
    entry: {
      id: `e${nextId}`,
      date: DAY,
      durationMin: 30,
      name: 'Running',
      category: 'Cardio',
      source: 'Manual',
      ...entry,
    },
    sessionId: null,
    sets: [],
    ...extra,
  };
}
const set = (over: Partial<AchievementSet> = {}): AchievementSet => ({
  setType: 'Working Set',
  completed: false,
  started: false,
  recorded: true,
  ...over,
});
const lift = (
  entry: Partial<ChallengeEntry>,
  extra: Partial<Omit<AchievementEntry, 'entry'>> = {}
) => row({ name: 'Bench Press', category: 'Strength', ...entry }, extra);

describe('day score', () => {
  it('scores nothing, and lists nothing, for an empty day', () => {
    const day = score({});
    expect(day.xp).toBe(0);
    expect(day.parts).toEqual([]);
    expect(day.facts.active).toBe(false);
  });

  it('pays a minute of training one XP, up to 60', () => {
    expect(score({ workouts: [workout(32.7)] }).xp).toBe(32);
    expect(score({ workouts: [workout(50), workout(50)] }).xp).toBe(60);
  });

  it('pays steps at half and at the full goal, against 8,000 without a goal', () => {
    expect(score({ steps: 3999 }).xp).toBe(0);
    expect(score({ steps: 4000 }).xp).toBe(5);
    expect(score({ steps: 8000 })).toMatchObject({
      xp: 10,
      facts: { active: true, stepGoalMet: true },
    });
    const own = scoreAchievementDay(
      { ...nothing, steps: 8000 },
      { ...targets, stepGoal: 12_000 },
      rules
    );
    expect(own).toMatchObject({ xp: 5, facts: { active: false } });
  });

  it('pays goals only when reached, and never without a goal', () => {
    expect(score({ proteinG: 149 }).xp).toBe(0);
    expect(score({ proteinG: 150, waterMl: 1920 }).xp).toBe(15);
    expect(
      scoreAchievementDay(
        { ...nothing, proteinG: 200, waterMl: 5000 },
        { ...targets, proteinGoal: null, waterGoalMl: null },
        rules
      ).xp
    ).toBe(0);
    expect(score({ sleepSeconds: 7 * 3600 - 1 }).xp).toBe(0);
    expect(score({ sleepSeconds: 7 * 3600 }).xp).toBe(10);
  });

  it('scores a tiny goal as the smallest one allowed', () => {
    const tiny: AchievementDayTargets = {
      ...targets,
      stepGoal: 1,
      proteinGoal: 1,
      waterGoalMl: 1,
    };
    const rulesOf = (input: Partial<AchievementDayInput>) =>
      scoreAchievementDay({ ...nothing, ...input }, tiny, rules);
    const low = rulesOf({ steps: 100, proteinG: 39, waterMl: 999 });
    expect(low.parts).toEqual([]);
    expect(low.facts.active).toBe(false);
    const met = rulesOf({ steps: 3000, proteinG: 40, waterMl: 1000 });
    expect(met.parts.map((p) => [p.rule, p.target])).toEqual([
      ['steps', 3000],
      ['protein', 40],
      ['water', 1000],
    ]);
  });

  it('stops at 150 a day and says so', () => {
    const record = {
      kind: 'lift' as const,
      key: 'k',
      name: 'Bench',
      value: 100,
      previous: 90,
    };
    const day = score({
      workouts: [workout(90)],
      records: [record, record, record],
      steps: 9000,
      foodLogged: true,
      proteinG: 160,
      waterMl: 2000,
      sleepSeconds: 8 * 3600,
      routine: true,
      mood: true,
      mindfulness: true,
    });
    expect(day.xp).toBe(150);
    expect(day.capped).toBe(true);
    // Two records at most
    expect(day.parts.find((p) => p.rule === 'record')).toMatchObject({
      xp: 50,
      value: 2,
    });
  });
});

describe('workouts of a day', () => {
  it('takes a six-exercise session as one workout', () => {
    const rows = Array.from({ length: 6 }, () =>
      lift({ durationMin: 6 }, { sessionId: 's1', sets: [set(), set()] })
    );
    expect(achievementWorkouts(rows, rules)).toEqual([
      expect.objectContaining({ minutes: 36, workingSets: 12 }),
    ]);
  });

  it('needs 10 minutes or 3 completed working sets', () => {
    expect(achievementWorkouts([row({ durationMin: 9 })], rules)).toEqual([]);
    expect(achievementWorkouts([row({ durationMin: 10 })], rules)).toHaveLength(
      1
    );
    const sets = (n: number) => Array.from({ length: n }, () => set());
    expect(
      achievementWorkouts([lift({ durationMin: 0 }, { sets: sets(2) })], rules)
    ).toEqual([]);
    expect(
      achievementWorkouts([lift({ durationMin: 0 }, { sets: sets(3) })], rules)
    ).toEqual([expect.objectContaining({ minutes: 9 })]);
  });

  it('counts only checked-off sets of a tracked session, and never warm-ups', () => {
    const done = set({ completed: true });
    const rows = [
      lift(
        { durationMin: 0 },
        {
          sets: [
            done,
            done,
            done,
            set(),
            set({ setType: 'Warm-up', completed: true }),
          ],
        }
      ),
    ];
    expect(achievementWorkouts(rows, rules)[0]).toMatchObject({
      workingSets: 3,
      minutes: 9,
    });
  });

  it('counts a workout synced from two places once', () => {
    expect(
      achievementWorkouts(
        [
          row({ source: 'garmin', durationMin: 30, avgHr: 140 }),
          row({ source: 'strava', durationMin: 31 }),
        ],
        rules
      )
    ).toHaveLength(1);
    // Lifting: the watch's clock and the sets' minutes rarely agree.
    expect(
      achievementWorkouts(
        [
          lift({ source: 'sparky', durationMin: 20, time: '18:02' }),
          lift({ source: 'garmin', durationMin: 55, time: '18:00' }),
        ],
        rules
      )
    ).toEqual([expect.objectContaining({ minutes: 55 })]);
  });

  it('keeps two workouts at different times apart', () => {
    expect(
      achievementWorkouts(
        [
          lift({ source: 'sparky', durationMin: 20, time: '07:00' }),
          lift({ source: 'garmin', durationMin: 55, time: '18:00' }),
        ],
        rules
      )
    ).toHaveLength(2);
  });
});

describe('records', () => {
  const marksOf = (...rows: AchievementEntry[]) =>
    achievementDayMarks(rows, rules);
  const before = (value: number, attempts: number, kind = 'distance') =>
    new Map([[`${kind}|run`, { value, attempts }]]);

  it('needs two earlier attempts and a better result', () => {
    const marks = marksOf(row({ distanceM: 6000, durationMin: 30 }));
    expect(achievementRecords(marks, new Map(), rules)).toEqual([]);
    expect(achievementRecords(marks, before(5000, 1), rules)).toEqual([]);
    expect(achievementRecords(marks, before(6000, 5), rules)).toEqual([]);
    expect(achievementRecords(marks, before(5000, 2), rules)).toEqual([
      expect.objectContaining({ kind: 'distance', previous: 5000 }),
    ]);
  });

  it('takes a faster pace only over 1.6 km', () => {
    const slow = before(6, 3, 'pace');
    const pace = (distanceM: number) =>
      achievementRecords(
        marksOf(row({ distanceM, durationMin: distanceM / 200 })),
        slow,
        rules
      );
    expect(pace(5000)).toEqual([
      expect.objectContaining({ kind: 'pace', value: 5 }),
    ]);
    expect(pace(1000)).toEqual([]);
  });

  it('keeps one best per lift per day', () => {
    const marks = marksOf(
      lift({ exerciseKey: 'x', bestE1rm: 100 }),
      lift({ exerciseKey: 'x', bestE1rm: 110 })
    );
    expect(marks).toEqual([
      expect.objectContaining({ value: 110, attempts: 2 }),
    ]);
    expect(achievementMarkId(marks[0]!)).toBe('lift|k:x');
  });
});

describe('levels', () => {
  it('starts each level at 60 x (n - 1)^2', () => {
    expect([1, 2, 10, 50].map(xpForLevel)).toEqual([0, 60, 4860, 144_060]);
    for (let n = 2; n <= 50; n++) {
      expect(achievementLevelForXp(xpForLevel(n)).level).toBe(n);
      expect(achievementLevelForXp(xpForLevel(n) - 1).level).toBe(n - 1);
    }
  });

  it('adds a star for every 6,000 XP after 50', () => {
    expect(achievementLevelForXp(144_060)).toMatchObject({
      rank: 'lightning',
      stars: 0,
      nextXp: 150_060,
    });
    expect(achievementLevelForXp(156_061)).toMatchObject({
      level: 50,
      stars: 2,
    });
  });
});

const fact = (
  over: Partial<AchievementDayFacts> = {}
): AchievementDayFacts => ({
  active: false,
  workouts: 0,
  minutes: 0,
  distanceM: 0,
  steps: 0,
  logged: false,
  sleptEnough: false,
  stepGoalMet: false,
  waterMet: false,
  wellbeing: false,
  records: 0,
  sports: [],
  ...over,
});
/** `per` for each of the `n` days before DAY. */
const past = (n: number, per: Partial<AchievementDayFacts>) =>
  new Map(
    Array.from({ length: n }, (_, i) => [addDays(DAY, -i - 1), fact(per)])
  );

describe('weekly quests', () => {
  const plan = (
    facts: Map<string, AchievementDayFacts>,
    previous: Parameters<typeof planAchievementWeek>[0]['previous'] = [],
    startDay = '2026-01-01'
  ) =>
    planAchievementWeek({ weekStart: DAY, startDay, facts, previous, rules });

  it('has none in the part week a person starts in', () => {
    expect(plan(new Map(), [], addDays(DAY, 1))).toEqual([]);
    expect(plan(new Map(), [], DAY)).toHaveLength(3);
  });

  it('aims a little above the last four weeks, within safe limits', () => {
    const minutes = (per: number) =>
      plan(past(28, { minutes: per })).find((q) => q.kind === 'minutes')!
        .target;
    expect(minutes(20)).toBe(155); // 140 a week, plus 8%
    expect(minutes(1)).toBe(30);
    expect(minutes(120)).toBe(300);
  });

  it('eases off after a miss and does not rise until met', () => {
    const facts = past(28, { minutes: 20 });
    const last = (completedOn: string | null) => [
      [
        {
          kind: 'minutes' as const,
          target: 150,
          xp: 30,
          progress: 0,
          completedOn,
        },
      ],
    ];
    const target = (done: string | null) =>
      plan(facts, last(done)).find((q) => q.kind === 'minutes')!.target;
    expect(target(null)).toBe(135);
    expect(target('2026-12-30')).toBe(155);
  });

  it('gives the XP to the day the target was reached', () => {
    const facts = new Map(
      [0, 1, 3, 5].map((i) => [addDays(DAY, i), fact({ active: true })])
    );
    const [quest] = scoreAchievementQuests(
      DAY,
      [{ kind: 'active_days', target: 4, xp: 50 }],
      facts
    );
    expect(quest).toMatchObject({
      progress: 4,
      completedOn: addDays(DAY, 5),
    });
  });
});

describe('weekly streak', () => {
  const closed = { open: false, partial: false };
  const run = (
    weeks: number[],
    from: AchievementStreak = NO_ACHIEVEMENT_STREAK
  ) =>
    weeks.reduce(
      (s, days) => nextAchievementStreak(s, days, closed, rules),
      from
    );

  it('earns a rest-week pass per 8 active weeks, two at most', () => {
    expect(run(Array(7).fill(4))).toMatchObject({ weeks: 7, passes: 0 });
    expect(run(Array(8).fill(4))).toMatchObject({ weeks: 8, passes: 1 });
    expect(run(Array(40).fill(4))).toMatchObject({ weeks: 40, passes: 2 });
  });

  it('spends a pass on a quiet week, then ends', () => {
    const eight = run(Array(8).fill(4));
    expect(run([2], eight)).toMatchObject({ weeks: 8, passes: 0 });
    expect(run([2, 2], eight)).toMatchObject({ weeks: 0 });
  });

  it('is never broken by an open week or the part week at the start', () => {
    const three = run([4, 4, 4]);
    for (const at of [
      { open: true, partial: false },
      { open: false, partial: true },
    ])
      expect(nextAchievementStreak(three, 0, at, rules)).toMatchObject({
        weeks: 3,
      });
  });
});

describe('badges', () => {
  const badges = (facts: Map<string, AchievementDayFacts>) =>
    evaluateAchievementBadges({
      facts,
      quests: [],
      challengesFinished: [],
      rules,
    });

  it('dates each tier by the day it was reached', () => {
    const { earned, progress } = badges(past(30, { logged: true }));
    expect(progress.days_logged).toBe(30);
    expect(earned).toEqual([
      { badge: 'days_logged', tier: 1, earnedOn: addDays(DAY, -28) },
      { badge: 'days_logged', tier: 2, earnedOn: addDays(DAY, -1) },
    ]);
  });

  it('gives a comeback after 14 days away, not 13', () => {
    const gap = (away: number) =>
      badges(
        new Map([
          [DAY, fact({ active: true })],
          [addDays(DAY, away + 1), fact({ active: true })],
        ])
      ).earned.some((b) => b.badge === 'comeback');
    expect(gap(13)).toBe(false);
    expect(gap(14)).toBe(true);
  });

  it('counts a week once it has four active days', () => {
    const { progress } = badges(past(14, { active: true }));
    expect(progress.active_weeks).toBe(2);
  });
});

describe('review regressions', () => {
  it('reaches a distance target that adds up exactly', () => {
    const facts = new Map(
      [1400, 1400, 1400, 800].map((distanceM, i) => [
        addDays(DAY, i),
        { ...score({}).facts, distanceM },
      ])
    );
    expect(
      awardEventProgress(
        { starts: DAY, ends: addDays(DAY, 6), goal: 'distance_km', target: 5 },
        facts
      )
    ).toEqual({ progress: 5, completedOn: addDays(DAY, 3) });
  });

  it('does not count a live workout nobody has touched', () => {
    const untouched = [0, 1, 2].map(() => set({ recorded: false }));
    expect(
      achievementWorkouts(
        [lift({ durationMin: 0, source: 'sparky' }, { sets: untouched })],
        rules
      )
    ).toEqual([]);
  });

  it('tells a live workout not yet ended from one typed into the diary', () => {
    const typed = (source: string, finishedAt: string | null) =>
      achievementEntriesByDay([
        {
          id: 'e1',
          entry_date: DAY,
          exercise_name: 'Bench Press',
          category: 'Strength',
          source,
          session_id: 's1',
          duration_minutes: 0,
          sets: [1, 2, 3].map(() => ({
            weight: 60,
            reps: 5,
            set_type: null,
            completed_at: null,
            started_at: null,
          })),
          session: {
            source,
            finished_at: finishedAt,
            edited: true,
            has_plan_assignment: false,
            sets: [],
          },
        } as unknown as MemberEntryRow,
      ]).get(DAY)!;
    const workouts = (source: string, finishedAt: string | null) =>
      achievementWorkouts(typed(source, finishedAt), rules);

    expect(workouts('sparky', null)).toEqual([]);
    expect(workouts('sparky', `${DAY}T10:00:00Z`)).toHaveLength(1);
    expect(workouts('manual', null)).toHaveLength(1);
  });

  it('never chains two workouts of one source through a third', () => {
    const at = (source: string, time: string, durationMin: number) =>
      lift({ source, time, durationMin });
    expect(
      achievementWorkouts(
        [
          at('sparky', '18:00', 20),
          at('garmin', '18:12', 30),
          at('sparky', '18:24', 40),
        ],
        rules
      )
    ).toHaveLength(2);
  });
});
