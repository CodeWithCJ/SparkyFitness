import { withTransaction, type TransactionClient } from '../db/clientScope.js';
import type { DiaryWriteHooks } from '../models/diaryWriteHooks.js';
import {
  findOlderLoggerEntries,
  linkPlannerLine,
  lockPlannerLine,
  type PlannerRow,
} from '../models/mealPlannerRepository.js';

/** A planner request that cannot be done, with the code the API answers. */
export class MealPlannerError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

export const plannerLineNotFound = () =>
  new MealPlannerError(404, 'ENTRY_NOT_FOUND', 'Planned line not found.');
export const plannerLineAlreadyLogged = () =>
  new MealPlannerError(409, 'ALREADY_LOGGED', 'Already logged.');

/** What the diary entry is written from: a change to any of it is a new plan. */
const LOGGED_VERSION = [
  'plan_date',
  'meal_type_id',
  'meal_id',
  'food_id',
  'variant_id',
  'quantity',
  'unit',
] as const satisfies readonly (keyof PlannerRow)[];

/**
 * Locks the line until the transaction ends and checks it is unlogged and
 * still what `expected` was read as. Both loggers go through this, so a second
 * request waits here and then finds the line logged.
 */
async function lockUnloggedLine(
  client: TransactionClient,
  userId: string,
  expected: PlannerRow
): Promise<void> {
  const line = await lockPlannerLine(client, userId, expected.id);
  if (!line) throw plannerLineNotFound();
  if (line.logged_food_entry_id || line.logged_food_entry_meal_id) {
    throw plannerLineAlreadyLogged();
  }
  if (LOGGED_VERSION.some((field) => line[field] !== expected[field])) {
    throw new MealPlannerError(
      409,
      'PLAN_CHANGED',
      'The line was changed while it was being logged.'
    );
  }
}

/**
 * Hooks that make a diary write log `line`: the entry and the planner link
 * commit together or not at all.
 */
export function plannerLogHooks(
  userId: string,
  line: PlannerRow
): Required<DiaryWriteHooks> {
  return {
    beforeInsert: (client) => lockUnloggedLine(client, userId, line),
    afterInsert: (client, entryId) =>
      linkPlannerLine(
        client,
        userId,
        line.id,
        line.kind === 'meal'
          ? { foodEntryMealId: entryId }
          : { foodEntryId: entryId }
      ),
  };
}

/** A food a line puts in the diary. */
export interface PlannedLeaf {
  food_id: string;
  variant_id: string;
  quantity: number;
  unit: string;
}

const sameAmount = (a: number, b: number) =>
  Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/**
 * Recognises a line the older meal logger wrote before it stored the planner
 * link: every one of `leaves` (the whole recipe for a meal, as that logger
 * wrote it) is in the diary for the line's date and meal type. The line is
 * then linked to the first of them. True when it was.
 */
export function adoptOlderLoggerEntry(
  userId: string,
  actorId: string,
  line: PlannerRow,
  leaves: readonly PlannedLeaf[]
): Promise<boolean> {
  if (leaves.length === 0) return Promise.resolve(false);
  return withTransaction(
    { targetUserId: userId, actorUserId: actorId },
    async (client) => {
      await lockUnloggedLine(client, userId, line);
      const entries = await findOlderLoggerEntries(client, userId, line.id);
      let first: string | undefined;
      for (const leaf of leaves) {
        const index = entries.findIndex(
          (entry) =>
            entry.food_id === leaf.food_id &&
            entry.variant_id === leaf.variant_id &&
            entry.unit === leaf.unit &&
            sameAmount(entry.quantity, leaf.quantity)
        );
        const match = entries[index];
        if (!match) return false;
        entries.splice(index, 1);
        first ??= match.id;
      }
      await linkPlannerLine(client, userId, line.id, { foodEntryId: first });
      return true;
    }
  );
}
