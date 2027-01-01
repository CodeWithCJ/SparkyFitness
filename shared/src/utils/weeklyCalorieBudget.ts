import {
  WEEKLY_CALORIE_BUDGET_DEFAULT_SHIFT_PERCENT,
  WEEKLY_CALORIE_BUDGET_MAX_SHIFT_PERCENT,
  WEEKLY_CALORIE_BUDGET_MIN_SHIFT_PERCENT,
} from '../constants/calorieConstants.ts';
import type { WeeklyCalorieBudgetDay } from '../schemas/api/DailySummary.api.zod.ts';
import { addDays, compareDays } from './timezone.ts';
import { weekStartOf } from './trainingConsistency.ts';

/**
 * Weekly calorie budget. Pure, so the server applies it to each day's goal and
 * the tests pin the maths without a database.
 *
 * The week's budget is the sum of that week's daily targets. A day's target
 * becomes its own target plus its share of the carryover of the completed days
 * before it in the same week (what they allowed minus what was eaten). The
 * carryover is shared over the days left, today included, in proportion to each
 * day's own target: evenly in a week of equal days, and with calorie cycling so
 * that every day moves by the same percentage and the high and low days keep
 * their pattern. The change is capped at `maxShiftPercent` of the day's own
 * target and never takes the day below the safety floor; what one day cannot
 * take, the other days left do, as far as their own limits allow.
 *
 * Only completed days count: a day before `today` and before the day being
 * worked out, on which the budget was switched on, with food logged. A day
 * with nothing logged is treated as on target, so a forgotten log never
 * raises the rest of the week. Days before the budget was switched on are not
 * part of the week's budget at all, so turning it on midweek starts clean.
 * Carryover never crosses into the next week.
 */

/** One earlier day of the week, as the budget sees it. */
export interface WeeklyBudgetLedgerDay {
  /** YYYY-MM-DD. */
  date: string;
  /** The budget was switched on that day. */
  budgeted: boolean;
  /**
   * What the day allowed: its own target before the weekly budget moved it,
   * plus any exercise calories its adjustment mode credited (so a workout is
   * counted once, on its own day).
   */
  allowance: number;
  /** Calories logged that day, or null when nothing was logged. */
  eaten: number | null;
  /**
   * Calories actually taken in that day, supplements included, when eaten
   * leaves a supplement-only day out. Only used for what the week has used.
   */
  intake?: number | null;
  /**
   * What the budget moved that day by. A day still open between today and the
   * day being worked out is taken as eaten to its moved target, so looking
   * ahead does not hand out the same calories twice.
   */
  shift?: number;
  /**
   * The week that funded `shift`. A shift from another week (the first day of
   * the week was changed) is not carried into this one.
   */
  shiftWeekStart?: string;
}

export interface WeeklyBudgetDayInput {
  /** The day being worked out, YYYY-MM-DD. */
  date: string;
  /** Today in the person's timezone, YYYY-MM-DD. Days from today on are open. */
  today: string;
  /** 0 = Sunday ... 6 = Saturday. */
  firstDayOfWeek: number;
  /** The day's target before the weekly budget (after cycling and plans). */
  baseTarget: number;
  /**
   * The planned targets of the days after this one to the end of the week, as
   * calorie cycling sets them. Left out, every day left is like this one.
   */
  laterTargets?: readonly number[];
  /** The day's safety floor, or null when the floor is switched off. */
  floor: number | null;
  /** Largest change either way, % of `baseTarget`. */
  maxShiftPercent: number;
  /** Earlier days; any outside this day's week or not completed are ignored. */
  ledger: readonly WeeklyBudgetLedgerDay[];
}

/** A stored or requested cap as a usable whole percentage. */
export function normalizeWeeklyBudgetShiftPercent(value: unknown): number {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) {
    return WEEKLY_CALORIE_BUDGET_DEFAULT_SHIFT_PERCENT;
  }
  return Math.min(
    WEEKLY_CALORIE_BUDGET_MAX_SHIFT_PERCENT,
    Math.max(WEEKLY_CALORIE_BUDGET_MIN_SHIFT_PERCENT, number)
  );
}

/** The first and last day of the week holding `day`. */
export function weeklyBudgetWeek(
  day: string,
  firstDayOfWeek: number
): { weekStart: string; weekEnd: string } {
  const start = Number.isInteger(firstDayOfWeek)
    ? ((firstDayOfWeek % 7) + 7) % 7
    : 0;
  const weekStart = weekStartOf(day, start);
  return { weekStart, weekEnd: addDays(weekStart, 6) };
}

function daysBetween(from: string, to: string): number {
  let count = 0;
  for (let day = from; compareDays(day, to) < 0; day = addDays(day, 1)) {
    count += 1;
    if (count > 7) break;
  }
  return count;
}

interface DayLimits {
  target: number;
  /** Most the day can come down, zero or negative. */
  lowest: number;
  /** Most the day can go up. */
  highest: number;
}

/** How far a day may move: the cap, and never below the safety floor. */
function dayLimits(
  target: number,
  floor: number | null,
  maxShiftPercent: number
): DayLimits {
  const cap = Math.max(0, Math.round((target * maxShiftPercent) / 100));
  // A day already under the floor is never lowered.
  const lowestTarget = Math.max(0, Math.min(floor ?? 0, target));
  return {
    target,
    lowest: Math.max(-cap, lowestTarget - target),
    highest: cap,
  };
}

/**
 * The first day's share of the carryover, in proportion to the days' targets.
 * A day at its limit stays there and the others take the rest.
 */
function firstDayShare(carryover: number, days: readonly DayLimits[]): number {
  let left = carryover;
  let open = [...days];
  while (open.length > 0) {
    const total = open.reduce((sum, day) => sum + day.target, 0);
    if (total <= 0) return 0;
    const share = (day: DayLimits) => (left * day.target) / total;
    const limitOf = (day: DayLimits) =>
      carryover < 0 ? day.lowest : day.highest;
    const full = open.filter(
      (day) => Math.abs(share(day)) > Math.abs(limitOf(day))
    );
    const first = days[0];
    if (!first) return 0;
    if (full.includes(first)) return limitOf(first);
    if (full.length === 0) return share(first);
    left -= full.reduce((sum, day) => sum + limitOf(day), 0);
    open = open.filter((day) => !full.includes(day));
  }
  return 0;
}

export function weeklyBudgetDayTarget(
  input: WeeklyBudgetDayInput
): WeeklyCalorieBudgetDay {
  const { weekStart, weekEnd } = weeklyBudgetWeek(
    input.date,
    input.firstDayOfWeek
  );
  const daysLeft = daysBetween(input.date, weekEnd) + 1;
  const baseTarget = Math.round(input.baseTarget);
  const maxShiftPercent = normalizeWeeklyBudgetShiftPercent(
    input.maxShiftPercent
  );
  const floor =
    input.floor !== null && Number.isFinite(input.floor)
      ? Math.round(input.floor)
      : null;

  const laterTargets = Array.from({ length: daysLeft - 1 }, (_, index) => {
    const target = Math.round(input.laterTargets?.[index] ?? baseTarget);
    return Number.isFinite(target) ? Math.max(0, target) : baseTarget;
  });
  const plannedLeft =
    baseTarget + laterTargets.reduce((sum, target) => sum + target, 0);
  const today = dayLimits(baseTarget, floor, maxShiftPercent);
  const maxShift = today.highest;

  let allowanceSoFar = 0;
  let eatenSoFar = 0;
  let countedDays = 0;
  let unloggedDays = 0;
  let openShift = 0;
  let openAllowance = 0;
  let openEaten = 0;
  const seen = new Set<string>();
  for (const day of input.ledger) {
    if (seen.has(day.date)) continue;
    const completed =
      compareDays(day.date, input.date) < 0 &&
      compareDays(day.date, input.today) < 0;
    const inWeek = compareDays(day.date, weekStart) >= 0;
    if (!inWeek || !day.budgeted || compareDays(day.date, input.date) >= 0) {
      continue;
    }
    seen.add(day.date);
    const heldShift =
      day.shiftWeekStart === undefined || day.shiftWeekStart === weekStart
        ? (day.shift ?? 0)
        : 0;
    if (!completed) {
      openShift += heldShift;
      openAllowance += Math.round(day.allowance) || 0;
      // Eaten on a day before the one shown that is still open (today, when a
      // later day is shown).
      const intake = day.intake ?? day.eaten;
      if (intake !== null && Number.isFinite(intake) && intake > 0) {
        openEaten += intake;
      }
      continue;
    }
    if (
      day.eaten === null ||
      !Number.isFinite(day.eaten) ||
      day.eaten <= 0 ||
      !Number.isFinite(day.allowance)
    ) {
      // Taken as eaten to its moved target, like a day still open: what it was
      // moved by stays spent, so a forgotten log never raises the rest.
      unloggedDays += 1;
      openShift += heldShift;
      openAllowance += Math.round(day.allowance) || 0;
      // Taken as eaten to its moved target, so the week's remainder stays
      // whole.
      openEaten += (Math.round(day.allowance) || 0) + heldShift;
      continue;
    }
    countedDays += 1;
    allowanceSoFar += day.allowance;
    eatenSoFar += day.eaten;
  }
  allowanceSoFar = Math.round(allowanceSoFar);
  eatenSoFar = Math.round(eatenSoFar);
  openEaten = Math.round(openEaten);
  const carryover = allowanceSoFar - eatenSoFar;
  const toShare = carryover - openShift;

  // `+ 0` turns a negative zero into zero.
  const uncappedShift =
    baseTarget > 0 ? Math.round((toShare * baseTarget) / plannedLeft) + 0 : 0;
  const laterLimits = laterTargets.map((target) =>
    dayLimits(target, floor, maxShiftPercent)
  );
  const allLimits = [today, ...laterLimits];
  const shift = Math.round(firstDayShare(toShare, allLimits)) + 0;
  let limitedBy: WeeklyCalorieBudgetDay['limitedBy'] = 'none';
  if (shift !== uncappedShift) {
    // The even share was not what the day got, so a limit bound: the day's own,
    // or another day's that handed its part over. A lowering that stopped
    // short of the cap was held by a safety floor.
    const floorBound = (limits: DayLimits) => limits.lowest > -limits.highest;
    const ownLimit = toShare < 0 ? today.lowest : today.highest;
    const byFloor =
      toShare < 0 &&
      (shift === ownLimit ? floorBound(today) : laterLimits.some(floorBound));
    limitedBy = byFloor ? 'floor' : 'cap';
  }
  const target = baseTarget + shift;

  return {
    weekStart,
    weekEnd,
    daysLeft,
    baseTarget,
    target,
    shift,
    uncappedShift,
    limitedBy,
    maxShift,
    maxShiftPercent,
    floor,
    carryover,
    allowanceSoFar,
    eatenSoFar,
    countedDays,
    unloggedDays,
    openEaten,
    weekBudget: allowanceSoFar + openAllowance + plannedLeft,
    followsCycling: laterTargets.some((later) => later !== baseTarget),
  };
}
