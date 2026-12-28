export interface LiveDailyMacroSnapshot {
  consumed: number;
  goal: number;
}

export interface LiveDailyBaseline {
  eaten: number;
  remaining: number;
  goal: number;
  protein: LiveDailyMacroSnapshot;
  carbs: LiveDailyMacroSnapshot;
  fat: LiveDailyMacroSnapshot;
  fiber: LiveDailyMacroSnapshot;
}

export interface LiveNutritionDelta {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
}

export interface ProjectedMacroTotals {
  consumed: number;
  goal: number;
  remaining: number;
}

export interface ProjectedDailyTotals {
  calories: {
    eaten: number;
    budget: number;
    remaining: number;
    hasGoal: boolean;
    progress: number;
  };
  protein: ProjectedMacroTotals;
  carbs: ProjectedMacroTotals;
  fat: ProjectedMacroTotals;
  fiber: ProjectedMacroTotals;
}

function finiteOrZero(value: number | undefined | null): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/**
 * Computes the net nutrition delta when adding (`previous` omitted) or editing
 * (`previous` provided for the same diary day) a food or meal entry.
 */
export function computeFoodNutritionDelta(
  next: Partial<LiveNutritionDelta>,
  previous?: Partial<LiveNutritionDelta> | null
): LiveNutritionDelta {
  return {
    calories: finiteOrZero(next.calories) - finiteOrZero(previous?.calories),
    protein: finiteOrZero(next.protein) - finiteOrZero(previous?.protein),
    carbs: finiteOrZero(next.carbs) - finiteOrZero(previous?.carbs),
    fat: finiteOrZero(next.fat) - finiteOrZero(previous?.fat),
    fiber: finiteOrZero(next.fiber) - finiteOrZero(previous?.fiber),
  };
}

function projectMacro(
  snapshot: LiveDailyMacroSnapshot,
  delta: number
): ProjectedMacroTotals {
  const consumed = Math.max(0, finiteOrZero(snapshot.consumed) + delta);
  const goal = Math.max(0, finiteOrZero(snapshot.goal));
  const remaining = goal > 0 ? goal - consumed : 0;
  return { consumed, goal, remaining };
}

/**
 * Projects live daily calorie and macro totals from a day's baseline summary
 * and the current unsaved food/meal delta.
 */
export function computeProjectedDailyTotals(
  baseline: LiveDailyBaseline,
  delta: Partial<LiveNutritionDelta>
): ProjectedDailyTotals {
  const calDelta = finiteOrZero(delta.calories);
  const baseEaten = finiteOrZero(baseline.eaten);
  const baseRemaining = finiteOrZero(baseline.remaining);
  const hasGoal = finiteOrZero(baseline.goal) > 0;

  const eaten = Math.max(0, baseEaten + calDelta);
  const remaining = baseRemaining - calDelta;
  const budget = hasGoal ? Math.max(0, baseEaten + baseRemaining) : 0;
  const progress = budget > 0 ? eaten / budget : 0;

  return {
    calories: {
      eaten,
      budget,
      remaining,
      hasGoal,
      progress,
    },
    protein: projectMacro(baseline.protein, finiteOrZero(delta.protein)),
    carbs: projectMacro(baseline.carbs, finiteOrZero(delta.carbs)),
    fat: projectMacro(baseline.fat, finiteOrZero(delta.fat)),
    fiber: projectMacro(baseline.fiber, finiteOrZero(delta.fiber)),
  };
}
