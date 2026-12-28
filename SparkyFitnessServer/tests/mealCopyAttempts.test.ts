import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  runMealCopy,
  supportsMealCopies,
  MealCopyUpgradeRequired,
  UnconfirmedMealCopy,
  yesterdaySelection,
  type MealCopySelection,
} from '@workspace/shared';

const ownerId = randomUUID();
const breakfast = randomUUID();
const customBreakfast = randomUUID();
const lunch = randomUUID();
const sourceDate = '2027-01-31';
const targetDate = '2027-02-01';
const meal = {
  kind: 'meal',
  sourceDate,
  sourceMealTypeId: breakfast,
  targetMealTypeId: breakfast,
  targetDates: [targetDate, '2027-02-02'],
  useCurrentTime: false,
} as const;
const summary = { copied: 2, skippedEmpty: 0, replayed: false };
function fixture() {
  const session = {};
  const submit = vi
    .fn<Parameters<typeof runMealCopy>[2]['submit']>()
    .mockResolvedValue(summary);
  const choose = vi
    .fn<Parameters<typeof runMealCopy>[2]['choose']>()
    .mockResolvedValue('retry');
  const action = {
    ownerId,
    newId: randomUUID,
    isCurrent: () => true,
    supportsAtomic: vi.fn(async () => true),
    choose,
    submit,
    status: (e: unknown) => Number(e),
    refresh: vi.fn(),
  };
  const run = (
    selection: MealCopySelection = {
      ...meal,
      targetDates: [...meal.targetDates],
    },
    account = 'server:user'
  ) => runMealCopy(session, account, { ...action, selection });
  const lose = async (selection?: MealCopySelection) => {
    submit.mockRejectedValueOnce(new Error('lost'));
    await expect(run(selection)).rejects.toThrow(UnconfirmedMealCopy);
    return submit.mock.calls[0]![0];
  };
  return { action, run, submit, choose, lose };
}

describe('atomic copy retries', () => {
  it('allows separate batches and keeps the original IDs when a selection overlaps a lost copy', async () => {
    const { run, lose, choose, submit } = fixture();
    const selection = {
      kind: 'entries' as const,
      sourceDate,
      targetDate,
      targetMealTypeId: breakfast,
      foodEntryIds: [randomUUID()],
      loggedMealIds: [randomUUID()],
      useCurrentTime: true,
    };
    const original = await lose(selection);
    selection.foodEntryIds.length = 0;
    await run({
      ...selection,
      foodEntryIds: [randomUUID()],
      loggedMealIds: [],
    });
    expect(choose).not.toHaveBeenCalled();
    await run(selection);
    expect(choose).toHaveBeenCalledWith(original);
    expect(submit).toHaveBeenLastCalledWith(original);
  });

  it('requires row support when replacing an uncertain whole meal with selected entries', async () => {
    const { run, lose, action, choose, submit } = fixture();
    await lose();
    choose.mockResolvedValueOnce('new');
    action.supportsAtomic.mockResolvedValueOnce(false);
    await expect(
      run({
        kind: 'entries',
        sourceDate,
        targetDate,
        targetMealTypeId: breakfast,
        foodEntryIds: [randomUUID()],
        loggedMealIds: [],
        useCurrentTime: true,
      })
    ).rejects.toThrow(MealCopyUpgradeRequired);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('checks the entries capability separately from whole meals', async () => {
    const previous = async () => ({ atomic: true });
    expect(await supportsMealCopies(previous, String)).toBe(true);
    expect(await supportsMealCopies(previous, String, true)).toBe(false);
    expect(
      await supportsMealCopies(
        async () => ({ atomic: true, entries: true }),
        String,
        true
      )
    ).toBe(true);
  });

  it('remembers the complete selection across tools, changes of time, and rejected retries', async () => {
    const { run, submit, choose, lose, action } = fixture();
    const dates = [...meal.targetDates].reverse();
    const first = await lose({ ...meal, targetDates: dates });
    dates.pop();
    const subset = yesterdaySelection(targetDate, [breakfast], true);
    choose.mockResolvedValueOnce('cancel');
    expect(await run(subset)).toBeNull();
    expect(submit).toHaveBeenCalledTimes(1);
    for (const status of [403, 409]) {
      submit.mockRejectedValueOnce(status);
      await expect(run(subset)).rejects.toThrow(UnconfirmedMealCopy);
    }
    submit.mockResolvedValueOnce({ ...summary, replayed: true });
    const result = await run(subset);
    expect(result?.summary.replayed).toBe(true);
    expect(result?.request).toBe(first);
    expect(first).toMatchObject({ ...meal, expectedOwnerId: ownerId });
    expect(action.refresh).toHaveBeenLastCalledWith(first);
    expect(action.supportsAtomic).toHaveBeenCalledTimes(1);
    await run(subset);
    expect(submit.mock.calls.at(-1)![0].client_id).not.toBe(first.client_id);
    expect(choose).toHaveBeenCalledTimes(4);
  });
  it('distinguishes same names, slots, servers, actors, profiles and unrelated lunches', async () => {
    const { run, action, lose, choose } = fixture();
    await lose();
    for (const id of [customBreakfast, lunch])
      await run(yesterdaySelection(targetDate, [id]));
    await run({ ...meal, targetDates: [targetDate], targetMealTypeId: lunch });
    await run(undefined, 'different:user');
    await run(undefined, 'server:other');
    action.ownerId = randomUUID();
    await run();
    expect(choose).not.toHaveBeenCalled();
    action.ownerId = ownerId;
    await run(yesterdaySelection(targetDate));
    expect(choose).toHaveBeenCalledOnce();
  });
  it('recognizes selected meals in any order and keeps the current selection on explicit new copy', async () => {
    const { run, choose, lose } = fixture();
    const first = await lose(
      yesterdaySelection(targetDate, [breakfast, lunch])
    );
    choose.mockResolvedValueOnce('cancel');
    await run(yesterdaySelection(targetDate, [lunch, breakfast]));
    choose.mockResolvedValueOnce('new');
    const next = await run(yesterdaySelection(targetDate, [breakfast], true));
    expect(next?.request).toMatchObject({
      kind: 'meal',
      useCurrentTime: true,
      targetDates: [targetDate],
    });
    expect(next?.request.client_id).not.toBe(first.client_id);
    expect(choose).toHaveBeenCalledTimes(2);
  });
  it('can recover a second lost reply after explicitly starting a new serving', async () => {
    const { run, choose, lose, submit } = fixture();
    const original = await lose();
    choose.mockResolvedValueOnce('new');
    submit.mockRejectedValueOnce(new Error('lost again'));
    const subset = yesterdaySelection(targetDate, [breakfast], true);
    await expect(run(subset)).rejects.toThrow(UnconfirmedMealCopy);
    const second = submit.mock.calls[1]![0];
    expect(second.client_id).not.toBe(original.client_id);
    expect((await run(subset))?.request).toBe(second);
    expect((await run())?.request).toBe(original);
  });

  it('reserves original dates across a pending prompt so late competing failures cannot replace a success', async () => {
    const { run, choose, lose, submit } = fixture();
    await lose();
    let resolve!: (value: 'retry') => void;
    const prompt = new Promise<'retry'>((done) => {
      resolve = done;
    });
    choose.mockReturnValueOnce(prompt);
    const retry = run(yesterdaySelection(targetDate, [breakfast]));
    expect(await run({ ...meal, targetDates: ['2027-02-02'] })).toBeNull();
    resolve('retry');
    await retry;
    await run();
    expect(submit).toHaveBeenCalledTimes(3);
    expect(choose).toHaveBeenCalledOnce();
  });
  it('does not post stale selections, retry definite rejections or treat malformed responses as success', async () => {
    const { run, action, submit, choose } = fixture();
    action.isCurrent = () => false;
    await run();
    expect(submit).not.toHaveBeenCalled();
    action.isCurrent = () => true;
    submit
      .mockRejectedValueOnce(400)
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ copied: 0, skippedEmpty: 2, replayed: true });
    await expect(run()).rejects.toBe(400);
    await expect(run()).rejects.toThrow(UnconfirmedMealCopy);
    expect(choose).not.toHaveBeenCalled();
    expect((await run())?.summary).toEqual({
      copied: 0,
      skippedEmpty: 2,
      replayed: true,
    });
    expect(choose).toHaveBeenCalledOnce();
  });
  it('only recommends an upgrade for a confirmed missing route and sends no write', async () => {
    const { run, action, submit } = fixture();
    for (const bad of [null, {}, 'login']) {
      await expect(
        supportsMealCopies(
          async () => bad,
          () => undefined
        )
      ).rejects.toThrow();
    }
    for (const failure of [404, 500, new Error('timeout')]) {
      action.supportsAtomic.mockRejectedValueOnce(failure);
      await expect(run()).rejects.toBe(failure);
    }
    const unsupported = await supportsMealCopies(
      async () => {
        throw 404;
      },
      () => '<pre>Cannot GET /api/v2/meal-copies/capabilities</pre>'
    );
    action.supportsAtomic.mockResolvedValueOnce(unsupported);
    await expect(run()).rejects.toThrow(MealCopyUpgradeRequired);
    expect(submit).not.toHaveBeenCalled();
    expect(action.refresh).not.toHaveBeenCalled();
    await expect(run()).resolves.toMatchObject({ summary });
    expect(action.choose).not.toHaveBeenCalled();
    expect(submit).toHaveBeenCalledOnce();
  });
});
