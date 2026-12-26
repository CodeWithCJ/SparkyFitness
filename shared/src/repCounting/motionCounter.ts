/**
 * The reference watch counter. The Swift (Apple Watch) and Kotlin (Wear OS)
 * copies follow it line for line and run the same fixtures in
 * `shared/fixtures/repCounting/motion`, so change all three together.
 */
export interface MotionSample {
  timeMs: number;
  /** Acceleration without gravity, in g. */
  ax: number;
  ay: number;
  az: number;
  /** Turning speed, in radians a second. */
  rx: number;
  ry: number;
  rz: number;
}

export interface MotionEstimate {
  reps: number;
  /** Usual time for one rep, or 0 when none was found. */
  periodMs: number;
  /** False: show the planned reps instead. */
  certain: boolean;
}

export const MOTION_STEP_MS = 40;
const SMOOTH_STEPS = 6;
const TREND_STEPS = 150;
const MIN_LAG = 20;
const MAX_LAG = 200;
const MIN_REPS = 3;
const MIN_CORRELATION = 0.45;
/** Below these a channel is only noise. */
const MIN_ACCEL_SPREAD = 0.04;
const MIN_TURN_SPREAD = 0.15;
/** A wrist still this long separates getting ready from the set. */
const STILL_GAP_MS = 4000;
const STILL_ACCEL = 0.08;
const STILL_TURN = 0.5;

const NONE: MotionEstimate = { reps: 0, periodMs: 0, certain: false };
const CHANNELS = ['ax', 'ay', 'az', 'rx', 'ry', 'rz'] as const;

/** One value every 40 ms: the average of what arrived in that slot. */
function resample(
  samples: readonly MotionSample[],
  channel: (typeof CHANNELS)[number]
): number[] {
  const start = samples[0]!.timeMs;
  const out: number[] = [];
  let sum = 0;
  let n = 0;
  let slot = 0;
  for (const sample of samples) {
    const at = Math.floor((sample.timeMs - start) / MOTION_STEP_MS);
    while (at > slot) {
      out.push(n > 0 ? sum / n : (out.at(-1) ?? 0));
      sum = 0;
      n = 0;
      slot += 1;
    }
    sum += sample[channel];
    n += 1;
  }
  if (n > 0) out.push(sum / n);
  return out;
}

function movingAverage(values: readonly number[], width: number): number[] {
  const half = width >> 1;
  const out: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const from = Math.max(0, i - half);
    const to = Math.min(values.length - 1, i + half);
    let sum = 0;
    for (let j = from; j <= to; j++) sum += values[j]!;
    out.push(sum / (to - from + 1));
  }
  return out;
}

/** Removes jitter, then slow drift. */
function clean(values: readonly number[]): number[] {
  const smooth = movingAverage(values, SMOOTH_STEPS);
  const trend = movingAverage(smooth, TREND_STEPS);
  return smooth.map((value, i) => value - trend[i]!);
}

const spread = (values: readonly number[]) =>
  Math.sqrt(values.reduce((sum, v) => sum + v * v, 0) / values.length);

function correlation(values: readonly number[], lag: number): number {
  let dot = 0;
  let a = 0;
  let b = 0;
  for (let i = 0; i + lag < values.length; i++) {
    dot += values[i]! * values[i + lag]!;
    a += values[i]! * values[i]!;
    b += values[i + lag]! * values[i + lag]!;
  }
  return a > 0 && b > 0 ? dot / Math.sqrt(a * b) : 0;
}

/** The repeat length: the first strong peak, so two reps are not read as one. */
function repeatLag(values: readonly number[]): { lag: number; score: number } {
  const top = Math.min(MAX_LAG, Math.floor(values.length / 2));
  const scores: number[] = [];
  for (let lag = 0; lag <= top + 1; lag++) {
    scores.push(lag < MIN_LAG - 1 ? 0 : correlation(values, lag));
  }
  const peaks: number[] = [];
  for (let lag = MIN_LAG; lag <= top; lag++) {
    if (scores[lag]! >= scores[lag - 1]! && scores[lag]! > scores[lag + 1]!) {
      peaks.push(lag);
    }
  }
  if (peaks.length === 0) return { lag: 0, score: 0 };
  const best = Math.max(...peaks.map((lag) => scores[lag]!));
  const lag = peaks.find((p) => scores[p]! >= best * 0.85) as number;
  return { lag, score: scores[lag]! };
}

/** Peaks at least most of a rep apart and clearly above the middle. */
function countPeaks(values: readonly number[], lag: number): number {
  const floor = spread(values) * 0.5;
  const apart = Math.floor(lag * 0.6);
  const peaks: number[] = [];
  for (let i = 1; i + 1 < values.length; i++) {
    const value = values[i]!;
    if (value < floor || value < values[i - 1]! || value <= values[i + 1]!) {
      continue;
    }
    const last = peaks.at(-1);
    if (last === undefined || i - last >= apart) peaks.push(i);
    else if (value > values[last]!) peaks[peaks.length - 1] = i;
  }
  return peaks.length;
}

/** The part of the set where the wrist is really moving. */
function activeSpan(values: readonly number[]): [number, number] {
  const level = movingAverage(
    values.map((v) => Math.abs(v)),
    TREND_STEPS / 2
  );
  const floor = Math.max(...level) * 0.3;
  let from = 0;
  let to = level.length - 1;
  while (from < to && level[from]! < floor) from += 1;
  while (to > from && level[to]! < floor) to -= 1;
  return [from, to + 1];
}

/** Stretches of movement, split wherever the wrist was still for a while. */
function movingBlocks(samples: readonly MotionSample[]): [number, number][] {
  const blocks: [number, number][] = [];
  let first = 0;
  let last = -1;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]!;
    if (
      Math.sqrt(s.ax * s.ax + s.ay * s.ay + s.az * s.az) < STILL_ACCEL &&
      Math.sqrt(s.rx * s.rx + s.ry * s.ry + s.rz * s.rz) < STILL_TURN
    ) {
      continue;
    }
    if (last >= 0 && s.timeMs - samples[last]!.timeMs >= STILL_GAP_MS) {
      blocks.push([first, last + 1]);
      first = i;
    }
    last = i;
  }
  blocks.push([first, samples.length]);
  return blocks;
}

/**
 * Reps in the latest steady stretch since the set began, so a later jolt or
 * the walk before it is not added to the set.
 */
export function estimateReps(samples: readonly MotionSample[]): MotionEstimate {
  const blocks = movingBlocks(samples);
  let latest = NONE;
  for (let i = blocks.length - 1; i >= 0; i--) {
    const found = estimateBlock(samples.slice(...blocks[i]!));
    if (found.certain) return found;
    if (i === blocks.length - 1) latest = found;
  }
  return latest;
}

function estimateBlock(samples: readonly MotionSample[]): MotionEstimate {
  if (samples.length < 2) return NONE;
  let best: { values: number[]; lag: number; score: number } | null = null;
  for (const channel of CHANNELS) {
    const cleaned = clean(resample(samples, channel));
    if (cleaned.length < MIN_LAG * MIN_REPS) return NONE;
    const [from, to] = activeSpan(cleaned);
    const values = cleaned.slice(from, to);
    const floor = channel.startsWith('a') ? MIN_ACCEL_SPREAD : MIN_TURN_SPREAD;
    if (values.length < MIN_LAG * MIN_REPS || spread(values) < floor) continue;
    const { lag, score } = repeatLag(values);
    if (lag > 0 && (best === null || score > best.score + 1e-9)) {
      best = { values, lag, score };
    }
  }
  if (best === null || best.score < MIN_CORRELATION) return NONE;
  const reps = countPeaks(best.values, best.lag);
  if (reps < MIN_REPS) return NONE;
  return {
    reps,
    periodMs: best.lag * MOTION_STEP_MS,
    certain: Math.abs(reps - best.values.length / best.lag) <= 1.25,
  };
}
