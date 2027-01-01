/**
 * Time off from training against a real database: the rows and their rules,
 * the way back easing the run program once, who can see what, and the reads
 * that change because of it (calendar, consistency, coaching, deload).
 *
 * Runs only against a database whose name marks it as a test database, like
 * the other integration tests.
 */
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, todayInZone } from '@workspace/shared';
import { endPool } from '../db/poolManager.js';
import {
  getRunProgram,
  upsertRunProgram,
} from '../models/runProgramRepository.js';
import {
  listTrainingBreaks,
  TrainingBreakOverlapError,
} from '../models/trainingBreakRepository.js';
import { getWorkoutCoachingSignals } from '../services/adaptiveWorkoutService.js';
import reportService from '../services/reportService.js';
import {
  endTrainingBreak,
  getRunProgramWithTimeOff,
  getTimeOffState,
  getTrainingBreaks,
  returnToTraining,
  startTrainingBreak,
  stillOffTraining,
  TrainingBreakDatesError,
  updateTrainingBreak,
} from '../services/trainingBreakService.js';
import { getTrainingCalendar } from '../services/trainingCalendarService.js';
import { hasTestDatabase, ownerClient } from './helpers/singleClientPool.js';

describe.runIf(hasTestDatabase())('time off from training', () => {
  let db: pg.Client;
  const owner = randomUUID();
  const helper = randomUUID();
  const today = todayInZone('UTC');
  const ago = (days: number) => addDays(today, -days);

  beforeAll(async () => {
    db = ownerClient();
    await db.connect();
    for (const id of [owner, helper]) {
      await db.query(
        `INSERT INTO "user" (id, name, email, email_verified)
         VALUES ($1, 'Test', $2, true)`,
        [id, `${id}@example.com`]
      );
    }
    await db.query(
      `INSERT INTO user_preferences (user_id, timezone) VALUES ($1, 'UTC')
       ON CONFLICT (user_id) DO UPDATE SET timezone = 'UTC'`,
      [owner]
    );
    await db.query(
      `INSERT INTO family_access (owner_user_id, family_user_id, family_email, access_permissions, is_active, status)
       VALUES ($1, $2, $3, '{"can_view_reports": true}', true, 'active')`,
      [owner, helper, `${helper}@example.com`]
    );
  });
  beforeEach(async () => {
    await db.query('DELETE FROM training_breaks WHERE user_id = $1', [owner]);
    await db.query('DELETE FROM run_programs WHERE user_id = $1', [owner]);
    await upsertRunProgram(
      owner,
      { program_id: 'beginner5k', enabled: true },
      owner
    );
  });
  afterAll(async () => {
    await db.query('DELETE FROM "user" WHERE id = ANY($1)', [[owner, helper]]);
    await db.end();
    await endPool();
  });

  const start = (
    reason: 'sick' | 'away' | 'break',
    from: string,
    to: string | null
  ) => startTrainingBreak(owner, { reason, start_date: from, end_date: to });

  it('changes nothing for someone who never took time off', async () => {
    const { status, breaks } = await getTrainingBreaks(owner);
    expect(breaks).toEqual([]);
    expect(status).toMatchObject({ phase: 'none', quiet: false });
    expect(await getRunProgramWithTimeOff(owner, owner)).toMatchObject({
      pauses: [],
      time_off_quiet: false,
      time_off_handled_on: null,
    });
    const signals = await getWorkoutCoachingSignals(owner, owner, [], null);
    expect(signals).not.toHaveProperty('return_ease');
  });

  it('refuses overlaps, also when both arrive at once, and dates out of range', async () => {
    const both = await Promise.allSettled([
      start('away', ago(2), today),
      start('break', ago(1), null),
    ]);
    const refused = both.filter((item) => item.status === 'rejected');
    expect(refused).toHaveLength(1);
    expect(refused[0]?.reason).toBeInstanceOf(TrainingBreakOverlapError);
    await expect(start('away', ago(15), ago(14))).rejects.toBeInstanceOf(
      TrainingBreakDatesError
    );
  });

  it('is off and quiet, then carries on after a short time away', async () => {
    const { breaks, status } = await start('away', ago(2), null);
    expect(status).toMatchObject({ phase: 'off', quiet: true });
    const back = await endTrainingBreak(owner, breaks[0]!.id);
    expect(back!.breaks[0]!.end_date).toBe(ago(1));
    expect(back!.status).toMatchObject({ phase: 'none', quiet: false });
  });

  it('forgets time off ended on the day it started', async () => {
    const { breaks } = await start('break', today, null);
    expect((await endTrainingBreak(owner, breaks[0]!.id))!.breaks).toEqual([]);
  });

  it('asks a sick person first, and "not yet" keeps them off', async () => {
    const { breaks } = await start('sick', ago(6), today);
    const id = breaks[0]!.id;
    await db.query('UPDATE training_breaks SET end_date = $2 WHERE id = $1', [
      id,
      ago(1),
    ]);
    expect((await getTrainingBreaks(owner)).status.phase).toBe('askBetter');
    const still = await stillOffTraining(owner, id);
    expect(still!.breaks[0]).toMatchObject({
      end_date: null,
      checked_on: today,
    });
    expect(still!.status).toMatchObject({ phase: 'off', check_due: false });
    expect((await endTrainingBreak(owner, id))!.status.phase).toBe('choose');
  });

  it('takes sick days marked afterwards as over, without moving their end', async () => {
    const { breaks, status } = await start('sick', ago(12), ago(6));
    expect(breaks[0]).toMatchObject({ end_date: ago(6), cleared_on: today });
    expect(status.phase).not.toBe('askBetter');
  });

  it('eases the next two runs once after a week of being sick', async () => {
    const before = await getRunProgram(owner, owner);
    const { breaks } = await start('sick', ago(7), ago(1));
    const id = breaks[0]!.id;
    const first = await returnToTraining(owner, id, 'ease');
    expect(first!.status).toMatchObject({ phase: 'returning', quiet: true });
    expect(first!.breaks[0]).toMatchObject({
      return_choice: 'ease',
      return_program_id: 'beginner5k',
      return_run_target: before!.next_index + 2,
    });
    const eased = await getRunProgram(owner, owner);
    expect(eased!.next_index).toBe(before!.next_index);
    expect(eased!.workouts[0]).not.toEqual(before!.workouts[0]);
    expect(eased!.workouts[2]).toEqual(before!.workouts[2]);
    await returnToTraining(owner, id, 'ease');
    expect((await getRunProgram(owner, owner))!.workouts).toEqual(
      eased!.workouts
    );
    // Half the sets for the first week back.
    expect((await getTimeOffState(owner)).liftEase).toMatchObject({
      kind: 'halfSets',
    });
    const own = await getWorkoutCoachingSignals(owner, owner, [], null);
    expect(own.return_ease).toMatchObject({ kind: 'halfSets' });
  });

  it('leaves the program alone when the person carries on as planned', async () => {
    const before = await getRunProgram(owner, owner);
    const { breaks } = await start('away', ago(7), ago(1));
    const after = await returnToTraining(owner, breaks[0]!.id, 'skip');
    expect(after!.status).toMatchObject({ quiet: false, handled_on: today });
    expect((await getRunProgram(owner, owner))!.workouts).toEqual(
      before!.workouts
    );
  });

  it('asks about the way back again after its dates change', async () => {
    const { breaks } = await start('away', ago(7), ago(1));
    const id = breaks[0]!.id;
    await returnToTraining(owner, id, 'skip');
    const changed = await updateTrainingBreak(owner, id, {
      start_date: ago(8),
    });
    expect(changed!.status.phase).toBe('choose');
  });

  it('shows a helper the days off, never the reason', async () => {
    await start('sick', ago(3), today);
    expect(await listTrainingBreaks(owner, ago(30), helper)).toEqual([]);
    const calendar = await getTrainingCalendar(
      helper,
      owner,
      ago(7),
      addDays(today, 7)
    );
    expect(calendar.timeOff).toEqual([{ start: ago(3), end: today }]);
    expect(JSON.stringify(calendar)).not.toContain('sick');
    const consistency = await reportService.getTrainingConsistency(
      helper,
      owner
    );
    expect(JSON.stringify(consistency)).not.toContain('sick');
    // Nor lighter lifting, which would give the way back away.
    const signals = await getWorkoutCoachingSignals(owner, helper, [], null);
    expect(signals).not.toHaveProperty('return_ease');
  });
});
