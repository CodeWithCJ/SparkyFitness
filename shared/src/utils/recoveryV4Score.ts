export interface RecoveryV4Input {
  /** Signed z-scores: higher values for either metric favour recovery. */
  hrvZ: number;
  rhrZ: number;
  sleepLoss: number | null;
  vitalLoss: number;
  feelingDelta: number;
}

/** Match Python's arithmetic order and rounding. The heart core is not bounded. */
export function recoveryHeartCore(hrvZ: number, rhrZ: number): number {
  return Math.floor(50 + (25 * (6 * hrvZ + 4 * rhrZ)) / 10 + 0.5);
}

/** Port of the PR author's original Recovery V4 1.4 Python model. The port is contributed under this repository's license. */
export function recoveryV4Score({
  hrvZ,
  rhrZ,
  sleepLoss,
  vitalLoss,
  feelingDelta,
}: RecoveryV4Input): number | null {
  const sleepPenalty = sleepLoss ?? 0;
  if (
    ![hrvZ, rhrZ, sleepPenalty, vitalLoss, feelingDelta].every(Number.isFinite)
  ) {
    return null;
  }

  const core = recoveryHeartCore(hrvZ, rhrZ);
  const score = core - vitalLoss - sleepPenalty + feelingDelta;
  if (!Number.isFinite(score)) return null;

  return Math.floor(Math.min(100, Math.max(0, score)) + 0.5);
}

/** A night awaiting its first sync should stay pending. */
export function morningNeedsSevenNightFallback(
  row:
    | {
        status?: string;
        source?: string | null;
        missing?: readonly string[];
        morning?: { state: string };
      }
    | undefined,
  morningScore: number | null | undefined
): boolean {
  return (
    morningScore == null &&
    (row?.morning?.state === 'historical' ||
      row?.status === 'learning' ||
      (row?.source != null &&
        (row.missing?.some((metric) => metric === 'hrv' || metric === 'rhr') ??
          false)))
  );
}
