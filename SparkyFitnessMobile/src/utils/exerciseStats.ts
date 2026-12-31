import {
  daysBetween,
  figureKeyForMuscle,
  isDayString,
  muscleKey,
  muscleRecoveryList,
  type MuscleRecoveryListRow,
  type MuscleRecoveryResponse,
} from '@workspace/shared';

export interface MuscleSetRow {
  /** Figure region key when drawn, otherwise the lower-cased stored name. */
  key: string;
  /** Muscle name to localize (schema name when drawn, stored name otherwise). */
  name: string;
  sets: number;
  onFigure: boolean;
}

/**
 * One row per muscle, largest first. Stored names that tint the same figure
 * region ("Abs" and "Abdominals") are combined, matching what the figure shows.
 */
export function muscleSetRows(
  setsByMuscle: Record<string, number>
): MuscleSetRow[] {
  const rows = new Map<string, MuscleSetRow>();
  for (const [name, sets] of Object.entries(setsByMuscle)) {
    if (!(sets > 0)) continue;
    const figureKey = figureKeyForMuscle(name);
    const key = figureKey ?? muscleKey(name);
    const row = rows.get(key);
    if (row) {
      row.sets += sets;
    } else {
      rows.set(key, {
        key,
        name: figureKey ?? name,
        sets,
        onFigure: figureKey !== null,
      });
    }
  }
  return [...rows.values()].sort(
    (a, b) => b.sets - a.sets || a.name.localeCompare(b.name)
  );
}

export interface MuscleRecoveryRow extends MuscleRecoveryListRow {
  /** Whole calendar days since `lastDate`, or null for an unparseable date. */
  daysAgo: number | null;
}

/** The shared recovery list with how many days ago each muscle was trained. */
export function muscleRecoveryRows(
  lastTrained: Record<string, string>,
  recovery: MuscleRecoveryResponse | undefined,
  today: string
): MuscleRecoveryRow[] {
  return muscleRecoveryList(lastTrained, recovery).map((row) => ({
    ...row,
    daysAgo:
      isDayString(row.lastDate) && isDayString(today)
        ? daysBetween(row.lastDate, today)
        : null,
  }));
}

/** Stored muscle → number maps as rows, largest first. */
export function rankedMuscleValues(
  values: Record<string, number>
): { name: string; value: number }[] {
  return Object.entries(values)
    .filter(([, value]) => value > 0)
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
}
