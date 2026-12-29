import { describe, expect, it } from 'vitest';
import {
  addDays,
  buildSeasonPlan,
  dayOfWeek,
  levelAfterPrograms,
  seasonStatus,
  spreadRunDays,
  type SeasonBlockState,
  type SeasonPlanInput,
} from '@workspace/shared';

// A Sunday, 40 weeks after Monday 2026-01-05.
const TODAY = '2026-01-05';
const RACE = '2026-10-11';
const plan = (overrides: Partial<SeasonPlanInput> = {}) =>
  buildSeasonPlan({
    distance: 'half',
    level: 'some',
    raceDay: RACE,
    today: TODAY,
    runDays: [2, 4, 0],
    ...overrides,
  });
const names = (overrides?: Partial<SeasonPlanInput>) =>
  plan(overrides).blocks.map((b) => b.programId ?? 'race');

describe('buildSeasonPlan', () => {
  it('runs from base training to the race without a gap', () => {
    const season = plan();
    expect(season.problem).toBeNull();
    expect(names()).toEqual(['zone2Base', 'fiveToTenK', 'race']);
    season.blocks.forEach((block, i) => {
      expect(addDays(block.startDay, block.weeks * 7 - 1)).toBe(block.endDay);
      // Every week ends on the race's weekday, so the long run lands on it.
      expect(dayOfWeek(block.endDay)).toBe(0);
      expect(block.runDays).toContain(0);
      const after = season.blocks[i + 1];
      if (after) expect(addDays(block.endDay, 1)).toBe(after.startDay);
    });
    expect(season.blocks.at(-1)!.endDay).toBe(RACE);
    expect(season.blocks[0]!.startDay >= TODAY).toBe(true);
  });

  it('only puts a program after what it builds on', () => {
    expect(
      names({ distance: 'marathon', level: 'new', raceDay: addDays(RACE, 91) })
    ).toEqual(['beginner5k', 'zone2Base', 'fiveToTenK', 'tenKToHalf', 'race']);
    expect(names({ distance: 'half', level: 'regular' })).toEqual([
      'zone2Base',
      'race',
    ]);
    expect(names({ distance: '5k', level: 'new' })).toEqual([
      'beginner5k',
      'zone2Base',
      'race',
    ]);
  });

  it('leaves out what there is no time for', () => {
    const weeks = (n: number) => ({ raceDay: addDays(TODAY, n * 7 - 1) });
    // Alone it needs 12 weeks from here, but 10 after a 10K program (8 weeks).
    expect(names(weeks(12))).toEqual(['race']);
    expect(names(weeks(17))).toEqual(['race']);
    expect(names(weeks(18))).toEqual(['fiveToTenK', 'race']);
    expect(plan(weeks(18)).blocks[0]!.startDay).toBe(TODAY);
  });

  it('says how much time is missing', () => {
    const short = plan({ raceDay: addDays(TODAY, 12 * 7 - 2) });
    expect(short).toMatchObject({
      blocks: [],
      problem: 'tooShort',
      weeksLeft: 11,
      minWeeks: 12,
      earliestRaceDay: addDays(TODAY, 12 * 7 - 1),
    });
    expect(plan({ raceDay: short.earliestRaceDay }).problem).toBeNull();
    expect(plan({ raceDay: '2025-12-01' }).problem).toBe('tooShort');
    expect(plan({ runDays: [0] }).problem).toBe('tooFewDays');
    // The race weekday counts as a day to run.
    expect(plan({ runDays: [2] }).problem).toBeNull();
  });

  it('starts later rather than stretching a far-off race', () => {
    const far = plan({ distance: '5k', level: 'regular' });
    expect(far.blocks.at(-1)!.weeks).toBe(12);
    expect(far.blocks[0]!.startDay).toBe(addDays(RACE, 1 - 22 * 7));
  });

  it('fits a program to the days there are', () => {
    const on = (runDays: number[]) => plan({ runDays }).blocks[0]!;
    expect(on([1, 2, 4, 0])).toMatchObject({
      programId: 'zone2Base4',
      runDays: [0, 1, 2, 4],
    });
    // Three runs a week keep a day between them on three days: 24 in 8 weeks;
    // on two days they take 12.
    const twoDays = plan({ runDays: [3, 0] }).blocks;
    expect(twoDays.find((b) => b.programId === 'fiveToTenK')?.weeks).toBe(12);
    for (const block of plan({ runDays: [0, 1, 2, 3, 4, 5, 6] }).blocks) {
      if (block.kind === 'program') {
        expect(block.runDays.length).toBeLessThanOrEqual(4);
      }
    }
  });
});

it('spreads the run days around the race weekday', () => {
  expect(spreadRunDays([1, 2, 3, 4, 5, 6, 0], 0, 3)).toEqual([0, 2, 4]);
  expect(spreadRunDays([5, 6], 6, 3)).toEqual([5, 6]);
  expect(spreadRunDays([1, 3], 6, 2)).toEqual([3, 6]);
});

it('knows where the programs done take a person', () => {
  expect(levelAfterPrograms('new', ['beginner5k', 'fiveToTenK'])).toBe(
    'regular'
  );
  expect(levelAfterPrograms('regular', ['tenKToHalf4'])).toBe('experienced');
  // Skipping the first one leaves them where they were.
  expect(levelAfterPrograms('new', ['fiveToTenK'])).toBe('new');
  expect(levelAfterPrograms('some', ['custom:x'])).toBe('some');
});

describe('seasonStatus', () => {
  const blocks = (
    ...statuses: SeasonBlockState['status'][]
  ): SeasonBlockState[] =>
    statuses.map((status, i) => ({
      status,
      start_date: `2026-0${i + 1}-01`,
      end_date: `2026-0${i + 1}-28`,
      started_program_id: status === 'started' ? `p${i}` : null,
    }));
  const at = (
    list: SeasonBlockState[],
    today: string,
    program: Parameters<typeof seasonStatus>[1] = null
  ) => {
    const { current, next, ready, over } = seasonStatus(list, program, today);
    return [
      current ? list.indexOf(current) : null,
      next ? list.indexOf(next) : null,
      ready,
      over,
    ];
  };

  it('offers a block on its first day', () => {
    const list = blocks('waiting', 'waiting');
    expect(at(list, '2025-12-31')).toEqual([null, 0, false, false]);
    expect(at(list, '2026-01-01')).toEqual([null, 0, true, false]);
  });
  it('offers the next one as soon as the program is finished', () => {
    const list = blocks('started', 'waiting');
    const program = { program_id: 'p0', next_index: 9, total: 10 };
    expect(at(list, '2026-01-20', program)).toEqual([0, 1, false, false]);
    expect(at(list, '2026-01-20', { ...program, next_index: 10 })).toEqual([
      0,
      1,
      true,
      false,
    ]);
    // Another program that is finished says nothing about this block.
    expect(
      at(list, '2026-01-20', { program_id: 'x', next_index: 10, total: 10 })
    ).toEqual([0, 1, false, false]);
  });
  it('passes over skipped blocks and ends after race day', () => {
    expect(at(blocks('started', 'skipped', 'waiting'), '2026-03-01')).toEqual([
      0,
      2,
      true,
      false,
    ]);
    expect(at(blocks('started', 'waiting'), '2026-02-28')).toEqual([
      0,
      1,
      true,
      false,
    ]);
    expect(at(blocks('started', 'waiting'), '2026-03-01')).toEqual([
      0,
      null,
      false,
      true,
    ]);
  });
});
