import {
  createRepCounter,
  type RepCounter,
  type RepCounterOptions,
  type RepCounterSnapshot,
} from '../repCounter.ts';
import type { PoseFrame } from '../types.ts';
import { createFormEngine } from './formEngine.ts';
import type { FormCheckId, FormEngineOptions, FormSnapshot } from './types.ts';

type FormEngine = ReturnType<typeof createFormEngine>;

export interface FormHeightPoint {
  timeMs: number;
  height: number;
}

export type FormReplayEvent =
  | { type: 'cue'; rep: number; id: FormCheckId }
  | { type: 'rep'; count: number };

export interface FormReplayConfig {
  key: string;
  frames: readonly PoseFrame[];
  counterOptions: RepCounterOptions;
  engineOptions?: FormEngineOptions | null;
}

export interface FormReplayStepResult {
  advanced: boolean;
  reset: boolean;
  count: number;
  cSnap: RepCounterSnapshot | null;
  form: FormSnapshot | null;
  points: FormHeightPoint[];
  newEvents: FormReplayEvent[];
}

export interface FormReplay {
  stepTo(targetMs: number, nextConfig?: FormReplayConfig): FormReplayStepResult;
  reset(nextConfig?: FormReplayConfig): void;
}

/**
 * Shared incremental replay stepper for web and mobile form review.
 * Resets automatically when the replay key changes or playback seeks backward.
 */
export function createFormReplay(initialConfig: FormReplayConfig): FormReplay {
  let config = initialConfig;
  let counter: RepCounter;
  let engine: FormEngine | null = null;
  let idx = 0;
  let lastTimeMs = -Infinity;
  let points: FormHeightPoint[] = [];
  let cSnap: RepCounterSnapshot | null = null;
  let fSnap: FormSnapshot | null = null;
  let lastCueKey: string | null = null;
  let lastCount = 0;

  const reset = (nextConfig?: FormReplayConfig) => {
    if (nextConfig) {
      config = nextConfig;
    }
    counter = createRepCounter(config.counterOptions);
    counter.start({ ready: true });
    engine = config.engineOptions
      ? createFormEngine(config.engineOptions)
      : null;
    idx = 0;
    lastTimeMs = -Infinity;
    points = [];
    cSnap = null;
    fSnap = null;
    lastCueKey = null;
    lastCount = 0;
  };

  reset(initialConfig);

  const stepTo = (
    targetMs: number,
    nextConfig?: FormReplayConfig
  ): FormReplayStepResult => {
    let didReset = false;
    if (
      (nextConfig && nextConfig.key !== config.key) ||
      targetMs < lastTimeMs
    ) {
      reset(nextConfig);
      didReset = true;
    } else if (nextConfig) {
      config = nextConfig;
    }

    lastTimeMs = targetMs;
    let advanced = false;
    const newEvents: FormReplayEvent[] = [];

    while (idx < config.frames.length) {
      const f = config.frames[idx]!;
      if (f.timeMs > targetMs) break;
      idx += 1;
      advanced = true;
      cSnap = counter.update(f);
      if (engine) {
        try {
          const nextForm = engine.update(f, cSnap);
          fSnap = nextForm;
          points.push({ timeMs: f.timeMs, height: nextForm.height });
        } catch {
          // Ignore playback simulation errors.
        }
      }
      if (fSnap?.latestCue) {
        const cueKey = `${fSnap.latestCue.rep}:${fSnap.latestCue.id}`;
        if (cueKey !== lastCueKey) {
          lastCueKey = cueKey;
          newEvents.push({
            type: 'cue',
            rep: fSnap.latestCue.rep,
            id: fSnap.latestCue.id,
          });
        }
      }
      if (cSnap && cSnap.count > lastCount) {
        lastCount = cSnap.count;
        newEvents.push({ type: 'rep', count: cSnap.count });
      }
    }

    return {
      advanced,
      reset: didReset,
      count: cSnap?.count ?? 0,
      cSnap,
      form: fSnap,
      points: [...points],
      newEvents,
    };
  };

  return { stepTo, reset };
}
