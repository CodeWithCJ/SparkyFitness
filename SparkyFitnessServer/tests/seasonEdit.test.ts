import { describe, expect, it } from 'vitest';
import {
  addDays,
  arrangeSeason,
  buildSeasonPlan,
  editSeason,
  seasonEditFrom,
  seasonGap,
  seasonProgramChoices,
  seasonStartRange,
  seasonStatus,
  seasonToEdit,
  type SeasonBlock,
  type SeasonEdit,
  type SeasonFrame,
} from '@workspace/shared';

// A half marathon almost a year away, on a Saturday.
const frame: SeasonFrame = {
  distance: 'half',
  level: 'some',
  raceDay: '2027-12-04',
  from: '2026-12-24',
};
const season = buildSeasonPlan({
  ...frame,
  today: frame.from,
  runDays: [1, 3, 5],
}).blocks;
const edit = (change: SeasonEdit, blocks = season) =>
  editSeason(blocks, frame, change);
const ids = (blocks: SeasonBlock[] | null) =>
  blocks?.map((b) => b.programId ?? 'race');

/** In order, without overlap, inside the frame, the race plan to race day. */
const expectSound = (blocks: SeasonBlock[] | null) => {
  expect(blocks).not.toBeNull();
  blocks!.forEach((block, i) => {
    const before = blocks![i - 1];
    expect(block.startDay >= frame.from).toBe(true);
    if (before) expect(block.startDay > before.endDay).toBe(true);
  });
  expect(blocks!.at(-1)).toMatchObject({
    kind: 'race',
    endDay: frame.raceDay,
  });
};

describe('editing a season', () => {
  it('shows the free weeks before the first block and fills them', () => {
    expect(ids(season)).toEqual(['zone2Base4', 'fiveToTenK', 'race']);
    expect(season[0]!.startDay).toBe('2027-03-28');
    expect(seasonGap(season, frame, 0)).toEqual({
      from: frame.from,
      weeks: 13,
    });
    expect(seasonGap(season, frame, 1).weeks).toBe(0);

    const filled = edit({ type: 'add', index: 0, programId: 'zone2Base' });
    expectSound(filled);
    // Within a week from now, its weeks ending where the next block begins.
    expect(filled![0]).toMatchObject({
      startDay: '2026-12-27',
      weeks: 10,
      runDays: [1, 3, 6],
    });
    expect(filled!.slice(1)).toEqual(season);
    expect(seasonGap(filled!, frame, 1).weeks).toBe(3);
  });

  it('changes to the version with fewer runs and keeps the first day', () => {
    const three = edit({ type: 'program', index: 0, programId: 'zone2Base' });
    expect(three![0]).toMatchObject({
      programId: 'zone2Base',
      startDay: season[0]!.startDay,
      weeks: 10,
      runDays: [1, 3, 6],
    });
    expect(three!.slice(1)).toEqual(season.slice(1));
  });

  it('moves the blocks in the way and no others', () => {
    const later = edit({ type: 'start', index: 0, day: '2027-04-11' });
    expectSound(later);
    expect(later!.map((b) => b.startDay)).toEqual([
      '2027-04-11',
      '2027-06-20',
      '2027-08-15',
    ]);
    // The race plan gives up the two weeks.
    expect(later![2]!.weeks).toBe(season[2]!.weeks - 2);

    const sooner = edit({ type: 'start', index: 0, day: '2027-01-03' });
    expect(sooner!.slice(1)).toEqual(season.slice(1));
    // Moving a later one sooner takes the ones before it along.
    const second = edit({ type: 'start', index: 1, day: '2027-05-16' });
    expectSound(second);
    expect(second![0]!.startDay).toBe('2027-03-07');
    expect(second![2]).toEqual(season[2]);
  });

  it('honours every day it offers, and only those', () => {
    season.forEach((_, index) => {
      const { first, last } = seasonStartRange(season, frame, index);
      for (const day of [first, last]) {
        const moved = edit({ type: 'start', index, day });
        expectSound(moved);
        expect(moved![index]!.startDay).toBe(day);
      }
      expect(
        edit({ type: 'start', index, day: addDays(last, 1) })?.[index]!.startDay
      ).not.toBe(addDays(last, 1));
    });
  });

  it('gives the race plan more time when a program before it goes', () => {
    const near = { ...frame, from: '2027-08-01' };
    const blocks = buildSeasonPlan({
      ...near,
      today: near.from,
      runDays: [1, 3],
    }).blocks;
    expect(ids(blocks)).toEqual(['fiveToTenK', 'race']);
    expect(blocks[1]!.weeks).toBe(10);
    const alone = editSeason(blocks, near, { type: 'remove', index: 0 });
    expect(alone).toHaveLength(1);
    expect(alone![0]!.weeks).toBe(12);
  });

  it('refuses what does not fit, and does not offer it', () => {
    const near = { ...frame, from: '2027-08-01' };
    const blocks = buildSeasonPlan({
      ...near,
      today: near.from,
      runDays: [1, 3],
    }).blocks;
    expect(
      editSeason(blocks, near, {
        type: 'add',
        index: 0,
        programId: 'zone2Base',
      })
    ).toBeNull();
    expect(seasonProgramChoices(blocks, near, 'add', 0)).toEqual([]);
    expect(edit({ type: 'runDays', index: 0, days: [1] })).toBeNull();
    const choices = seasonProgramChoices(season, frame, 'program', 0);
    expect(choices.map((c) => c.program.id)).toContain('zone2Base');
    for (const { program } of choices) {
      expectSound(edit({ type: 'program', index: 0, programId: program.id }));
    }
  });

  it('takes longer on fewer days and keeps lifting days with the block', () => {
    const two = edit({ type: 'runDays', index: 0, days: [2, 6] });
    expectSound(two);
    expect(two![0]!.weeks).toBe(20);
    const lifting = edit({ type: 'liftingDays', index: 1, days: [2] });
    expect(lifting!.map((b) => b.liftingDays)).toEqual([
      undefined,
      [2],
      undefined,
    ]);
  });

  it('is left as it is when nothing changes', () => {
    expect(arrangeSeason(season, frame)).toEqual(season);
  });
});

it('edits a stored season after the block being followed', () => {
  const stored = {
    race_date: frame.raceDay,
    race_distance: frame.distance,
    level: 'new' as const,
    blocks: season.map((b, i) => ({
      kind: b.kind,
      program_id: i === 0 ? 'beginner5k' : b.programId,
      status: i === 0 ? ('started' as const) : ('waiting' as const),
      start_date: b.startDay,
      end_date: b.endDay,
      started_program_id: i === 0 ? 'beginner5k' : null,
      run_days: b.runDays,
      lifting_days: [2],
    })),
  };
  const from = (today: string, next_index = 1) =>
    seasonEditFrom(
      seasonStatus(
        stored.blocks,
        { program_id: 'beginner5k', next_index, total: 20 },
        today
      ),
      today
    );
  expect(from('2027-04-01')).toBe('2027-06-06');
  expect(from('2027-04-01', 20)).toBe('2027-04-01');
  expect(from('2027-07-01')).toBe('2027-07-01');
  const { drafts, frame: rest } = seasonToEdit(stored, '2027-06-06');
  expect(drafts.map((d) => d.programId)).toEqual(['fiveToTenK', null]);
  // The program under way counts towards where they are.
  expect(rest.level).toBe('some');
  expect(arrangeSeason(drafts, rest)!.map((b) => b.startDay)).toEqual(
    season.slice(1).map((b) => b.startDay)
  );
});
