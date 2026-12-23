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
  // Legacy endpoints cannot reliably report how many meals were empty.
  summary: MealCopyResponse | null;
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
  return copy.kind === 'day' ? [copy.targetDate] : copy.targetDates;
}

// A day copy preserves the meal slot. Breakfast -> lunch does not overlap
// breakfast -> breakfast, even on the same date. Time is not an identity.
function overlaps(a: MealCopyRequest, b: MealCopyRequest): boolean {
  if (a.expectedOwnerId !== b.expectedOwnerId || a.sourceDate !== b.sourceDate)
    return false;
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
  allMeals: string
) {
  const label = (id: string) => labels.get(id) ?? id;
  const source =
    copy.kind === 'meal'
      ? label(copy.sourceMealTypeId)
      : (copy.mealTypeIds?.map(label).join(', ') ?? allMeals);
  const destination =
    copy.kind === 'meal' ? label(copy.targetMealTypeId) : source;
  return `${copy.sourceDate} · ${source} → ${mealCopyDates(copy).join(', ')} · ${destination}`;
}

// Only the old Express missing-route response to this read-only probe means
// unsupported. A proxy 404, login page or failed write is not permission to
// send a second, non-idempotent request.
export async function supportsMealCopies(
  probe: () => Promise<unknown>,
  missingRoute: (error: unknown) => string | undefined
) {
  try {
    const result = await probe();
    if (
      result &&
      typeof result === 'object' &&
      'atomic' in result &&
      result.atomic === true
    )
      return true;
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

export class UnconfirmedMealCopy extends Error {}

interface CopyAction {
  selection: MealCopySelection;
  ownerId: string;
  newId: () => string;
  isCurrent: () => boolean | Promise<boolean>;
  supportsAtomic: () => Promise<boolean>;
  confirmLegacy: () => Promise<boolean>;
  legacy: () => Promise<unknown>;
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
  const members = next.kind === 'meal' ? next.targetDates : next.mealTypeIds;
  if (members) Object.freeze(members.sort());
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
    // Even "start new" after a lost reply requires the atomic endpoint.
    if (!original && !(await action.supportsAtomic())) {
      if (!(await action.confirmLegacy()) || !(await action.isCurrent()))
        return null;
      sent = next;
      await action.legacy();
      return { request: next, summary: null };
    }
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
