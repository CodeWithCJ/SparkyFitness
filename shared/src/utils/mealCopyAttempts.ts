import {
  mealCopyRequestSchema,
  mealCopyResponseSchema,
  type MealCopyRequest,
  type MealCopyResponse,
} from '../schemas/api/MealCopy.api.zod.ts';
import { addDays } from './timezone.ts';

type Selection<R> = R extends MealCopyRequest
  ? Omit<R, 'expectedOwnerId' | 'client_id'>
  : never;
export type MealCopySelection = Selection<MealCopyRequest>;
export type MealCopyChoice = 'cancel' | 'retry' | 'new';
export type MealCopyOutcome = {
  request: MealCopyRequest;
  summary: MealCopyResponse;
};

export function yesterdaySelection(
  targetDate: string,
  mealIds?: string[],
  useCurrentTime = false
): MealCopySelection {
  const sourceDate = addDays(targetDate, -1);
  if (mealIds?.length === 1) {
    return {
      kind: 'meal',
      sourceDate,
      sourceMealTypeId: mealIds[0]!,
      targetMealTypeId: mealIds[0]!,
      targetDates: [targetDate],
      useCurrentTime,
    };
  }
  return { kind: 'day', sourceDate, targetDate, mealTypeIds: mealIds };
}

export function mealCopyDates(copy: MealCopySelection) {
  return copy.kind === 'meal' ? copy.targetDates : [copy.targetDate];
}

// A day copy preserves the meal slot. Breakfast -> lunch does not overlap
// breakfast -> breakfast, even on the same date. Time is not an identity.
function overlaps(a: MealCopyRequest, b: MealCopyRequest): boolean {
  if (a.expectedOwnerId !== b.expectedOwnerId || a.sourceDate !== b.sourceDate)
    return false;
  if (a.kind === 'entries') {
    if (!mealCopyDates(b).includes(a.targetDate)) return false;
    // The source slots of individual rows are unknown to the client.
    if (b.kind === 'day')
      return !b.mealTypeIds || b.mealTypeIds.includes(a.targetMealTypeId);
    if (a.targetMealTypeId !== b.targetMealTypeId) return false;
    return (
      b.kind === 'meal' ||
      a.foodEntryIds.some((id) => b.foodEntryIds.includes(id)) ||
      a.loggedMealIds.some((id) => b.loggedMealIds.includes(id))
    );
  }
  if (b.kind === 'entries') return overlaps(b, a);
  if (a.kind === 'day') {
    if (b.kind === 'meal') return overlaps(b, a);
    return (
      a.targetDate === b.targetDate &&
      (!a.mealTypeIds ||
        !b.mealTypeIds ||
        a.mealTypeIds.some((id) => b.mealTypeIds!.includes(id)))
    );
  }
  if (b.kind === 'day') {
    return (
      a.sourceMealTypeId === a.targetMealTypeId &&
      a.targetDates.includes(b.targetDate) &&
      (!b.mealTypeIds || b.mealTypeIds.includes(a.sourceMealTypeId))
    );
  }
  return (
    a.sourceMealTypeId === b.sourceMealTypeId &&
    a.targetMealTypeId === b.targetMealTypeId &&
    a.targetDates.some((day) => b.targetDates.includes(day))
  );
}

export function describeMealCopy(
  copy: MealCopyRequest,
  labels: Map<string, string>,
  allMeals: string,
  selectedEntries?: string
) {
  const label = (id: string) => labels.get(id) ?? id;
  const source =
    copy.kind === 'entries'
      ? [selectedEntries, copy.foodEntryIds.length + copy.loggedMealIds.length]
          .filter(Boolean)
          .join(' · ')
      : copy.kind === 'meal'
        ? label(copy.sourceMealTypeId)
        : (copy.mealTypeIds?.map(label).join(', ') ?? allMeals);
  const destination =
    copy.kind === 'day' ? source : label(copy.targetMealTypeId);
  return `${copy.sourceDate} · ${source} → ${mealCopyDates(copy).join(', ')} · ${destination}`;
}

// Only the old Express missing-route response is a reason to recommend
// a server update. Proxy errors and login pages remain ordinary failures.
export async function supportsMealCopies(
  probe: () => Promise<unknown>,
  missingRoute: (error: unknown) => string | undefined,
  requireEntries = false
) {
  try {
    const result = await probe();
    if (
      result &&
      typeof result === 'object' &&
      'atomic' in result &&
      result.atomic === true
    )
      return (
        !requireEntries || ('entries' in result && result.entries === true)
      );
    throw new Error('Invalid meal copy capability response');
  } catch (error) {
    if (
      missingRoute(error)?.includes(
        '<pre>Cannot GET /api/v2/meal-copies/capabilities</pre>'
      )
    )
      return false;
    throw error;
  }
}

export class MealCopyUpgradeRequired extends Error {}
export class UnconfirmedMealCopy extends Error {}

interface CopyAction {
  selection: MealCopySelection;
  ownerId: string;
  newId: () => string;
  isCurrent: () => boolean | Promise<boolean>;
  supportsAtomic: () => Promise<boolean>;
  choose: (original: MealCopyRequest) => Promise<MealCopyChoice>;
  submit: (request: MealCopyRequest) => Promise<unknown>;
  status: (error: unknown) => number | undefined;
  refresh: (request: MealCopyRequest) => void;
}

// In memory for the lifetime of a query client, including sheet remounts.
// One entry per uncertain batch, never one per meal or destination.
const sessions = new WeakMap<
  object,
  Map<string, { active: Set<MealCopyRequest>; pending: Set<MealCopyRequest> }>
>();

export async function runMealCopy(
  session: object,
  account: string,
  action: CopyAction
): Promise<MealCopyOutcome | null> {
  // Parsing makes an independent snapshot before the first await.
  const next = mealCopyRequestSchema.parse({
    ...action.selection,
    expectedOwnerId: action.ownerId,
    client_id: action.newId(),
  });
  if (next.kind === 'entries') {
    Object.freeze(next.foodEntryIds.sort());
    Object.freeze(next.loggedMealIds.sort());
  } else {
    const members = next.kind === 'meal' ? next.targetDates : next.mealTypeIds;
    if (members) Object.freeze(members.sort());
  }
  Object.freeze(next);

  let accounts = sessions.get(session);
  if (!accounts) sessions.set(session, (accounts = new Map()));
  const key = JSON.stringify([account, action.ownerId]);
  let state = accounts.get(key);
  if (!state) {
    state = { active: new Set(), pending: new Set() };
    accounts.set(key, state);
  }

  // A deliberate new serving can itself lose its reply. Offer that
  // operation first without discarding the earlier, wider selection.
  const original = [...state.pending]
    .reverse()
    .find((item) => overlaps(item, next));
  // Reserve both possible selections across the dialog and the network.
  // This also prevents a second retry from racing a successful response.
  if (
    [...state.active].some(
      (item) => overlaps(item, next) || (original && overlaps(item, original))
    )
  )
    return null;
  state.active.add(next);
  if (original) state.active.add(original);
  let sent: MealCopyRequest | undefined;
  try {
    const choice = original ? await action.choose(original) : 'new';
    if (choice === 'cancel') return null;
    const request = choice === 'retry' && original ? original : next;
    // A pending request already passed the probe. Keep retries pinned to
    // the original atomic operation even if the probe is now unavailable.
    // A previous whole-meal copy never established individual-row support.
    const needsProbe =
      !original || (request.kind === 'entries' && original.kind !== 'entries');
    if (needsProbe && !(await action.supportsAtomic()))
      throw new MealCopyUpgradeRequired('Atomic meal copies unavailable');
    if (!(await action.isCurrent())) return null;
    sent = request;
    try {
      const summary = mealCopyResponseSchema.parse(
        await action.submit(request)
      );
      state.pending.delete(request);
      return { request, summary };
    } catch (error) {
      // A rejected retry says nothing about whether the first POST committed.
      if (
        request !== original &&
        [400, 401, 403, 409, 422].includes(action.status(error) ?? 0)
      )
        throw error;
      state.pending.add(request);
      throw new UnconfirmedMealCopy('Unknown meal copy outcome', {
        cause: error,
      });
    }
  } finally {
    state.active.delete(next);
    if (original) state.active.delete(original);
    if (!state.active.size && !state.pending.size) accounts.delete(key);
    if (sent) action.refresh(sent);
  }
}
