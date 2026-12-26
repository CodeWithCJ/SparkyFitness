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

/** Recovery V4 1.4 with the upstream Python model's prepared components. */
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
