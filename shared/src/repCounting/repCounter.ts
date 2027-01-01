import {
  isPersonJump,
  isSamePlace,
  readBodyAnchor,
  type BodyAnchor,
} from './framing.ts';
import { createPoseSignal } from './poseSignal.ts';
import {
  MAX_REP_MS,
  createRepTracker,
  type MovementRange,
  type TrackedMovement,
} from './repTracker.ts';
import type { RepExerciseDefaults } from './exerciseDefaults.ts';
import {
  hasPerson,
  type BodySide,
  type PoseFrame,
  type SideRule,
} from './types.ts';

export type RepCounterState = 'checking' | 'counting' | 'paused' | 'done';

export type PauseReason =
  | 'no_person'
  | 'joint_hidden'
  | 'person_changed'
  | 'moving'
  /** Back in view, but not standing still yet. */
  | 'settling'
  | 'by_user';

export type UnsureReason =
  | 'few_reps'
  | 'was_paused'
  | 'started_early'
  | 'uneven_reps'
  | 'short_reps'
  | 'slow_rep'
  | 'too_fast'
  /** Arms or legs take turns, but one was out of sight for part of the set. */
  | 'side_hidden'
  | 'wrong_movement';

export interface CountedRep {
  startMs: number;
  endMs: number;
  sides: BodySide[];
  swing: number;
}

export interface RepCounterSnapshot {
  state: RepCounterState;
  pauseReason: PauseReason | null;
  /** Full reps. Never rises while paused and never falls. */
  count: number;
  /** Movements that began but did not go far enough. */
  shortReps: number;
  /** False when the app should ask the person to check the number. */
  certain: boolean;
  unsureReasons: UnsureReason[];
  reps: CountedRep[];
}

export interface RepCounterOptions extends Pick<
  RepExerciseDefaults,
  'joint' | 'sideRule' | 'startsAt' | 'startsBent' | 'minSwing'
> {
  /** Picture width over height. */
  aspectRatio?: number;
  minVisibility?: number;
  /** The person's own range from a saved guide. */
  range?: MovementRange;
  /** Start as soon as the joint is seen; for uploaded video, not live. */
  autoStart?: boolean;
  /**
   * Uploaded, edited video only: accept the person after a sudden jump once
   * they are steady. Live, a jump waits for the same person or `relock()`.
   */
  acceptJumps?: boolean;
}

/** A joint hidden for less than this changes nothing. */
const HIDDEN_GRACE_MS = 500;
/** Someone who stayed put keeps a half-done rep through a loss this long. */
const KEEP_PROGRESS_MS = 3000;
const STEADY_MS = 800;
const QUICK_RESUME_MS = 200;
/** Sideways travel, in body lengths, that is walking rather than exercising. */
const STEADY_TRAVEL = 0.35;
const WALKING_TRAVEL = 1.4;
const REP_TRAVEL = 1;
const MIN_CERTAIN_REPS = 3;
const MAX_SIDE_LOSS_MS = 2000;
/** Set time with no rep after which the exercise is probably another one. */
const NO_MOVEMENT_MS = 20_000;

export function createRepCounter(options: RepCounterOptions) {
  const signal = createPoseSignal(options);
  const sideRule: SideRule = options.sideRule;
  const newTracker = () => createRepTracker(options);
  const whole = newTracker();
  const perSide = { left: newTracker(), right: newTracker() };
  const hiddenSince: Record<BodySide, number | null> = {
    left: null,
    right: null,
  };

  let state: RepCounterState = 'checking';
  let pauseReason: PauseReason | null = null;
  let lossReason: PauseReason | null = null;
  let startRequested = options.autoStart ?? false;
  let countingSinceMs: number | null = null;
  let lastMs = -Infinity;
  let lostSinceMs: number | null = null;
  let steadySinceMs: number | null = null;
  let count = 0;
  let shortReps = 0;
  const reps: CountedRep[] = [];
  const unsure = new Set<UnsureReason>();
  let longestSideLossMs = 0;
  /** Where the body was, for as long as a rep can last. */
  let places: BodyAnchor[] = [];
  let lastPlace: BodyAnchor | null = null;
  /** The followed person's place when counting stopped. */
  let lockedPlace: BodyAnchor | null = null;

  const placesSince = (ms: number) => places.filter((p) => p.timeMs >= ms);

  const travel = (recent: readonly BodyAnchor[]) => {
    if (recent.length === 0) return { sideways: 0, sizeChange: 1 };
    const xs = recent.map((p) => p.x);
    const sizes = recent.map((p) => p.size);
    const size = Math.max(...sizes);
    return {
      sideways: (Math.max(...xs) - Math.min(...xs)) / size,
      sizeChange: size / Math.min(...sizes),
    };
  };

  const dropProgress = () => {
    whole.dropProgress();
    perSide.left.dropProgress();
    perSide.right.dropProgress();
  };

  const pause = (reason: PauseReason) => {
    if (state === 'counting') lockedPlace = lastPlace;
    state = 'paused';
    pauseReason = reason;
    lossReason = reason;
    steadySinceMs = null;
    unsure.add('was_paused');
  };

  const resume = (keepProgress: boolean) => {
    state = 'counting';
    pauseReason = null;
    lossReason = null;
    lostSinceMs = null;
    steadySinceMs = null;
    lockedPlace = null;
    if (!keepProgress) {
      dropProgress();
      // Places from before the pause must not be compared with later ones.
      places = places.slice(-1);
    }
  };

  const updateCount = () => {
    let total = reps.length;
    if (sideRule === 'pair') {
      const single = (side: BodySide) =>
        reps.filter((r) => r.sides.length === 1 && r.sides[0] === side).length;
      // Two reps of the same arm are not a pair.
      total =
        reps.filter((r) => r.sides.length > 1).length +
        Math.min(single('left'), single('right'));
    }
    count = Math.max(count, total);
  };

  /** True when this side only finished the rep the other side just finished. */
  const joinsLastRep = (movement: TrackedMovement, side: BodySide): boolean => {
    const last = reps.at(-1);
    if (last === undefined || last.sides.includes(side)) return false;
    const overlap =
      Math.min(last.endMs, movement.endMs) -
      Math.max(last.startMs, movement.startMs);
    const shorter = Math.min(
      last.endMs - last.startMs,
      movement.endMs - movement.startMs
    );
    if (overlap < shorter * 0.5) return false;
    last.sides.push(side);
    last.startMs = Math.min(last.startMs, movement.startMs);
    last.swing = Math.max(last.swing, movement.swing);
    return true;
  };

  const accept = (movement: TrackedMovement, sides: BodySide[]) => {
    const { sideways } = travel(
      [
        placesSince(movement.startMs).at(0),
        placesSince(movement.startMs).at(-1),
      ].filter((p) => p !== undefined)
    );
    // A rep ends where it began; a step does not.
    if (sideways > REP_TRAVEL) return;
    if (movement.kind === 'tooFast') {
      unsure.add('too_fast');
      return;
    }
    if (movement.kind === 'short') {
      shortReps += 1;
      return;
    }
    if (sides.length === 1 && sideRule !== 'together') {
      if (joinsLastRep(movement, sides[0]!)) {
        updateCount();
        return;
      }
      // A hidden or resting arm wobbles; it does not make half-size reps.
      const usual = reps.slice(-4).map((rep) => rep.swing);
      if (usual.length > 0 && movement.swing < Math.max(...usual) * 0.4) return;
    }
    if (movement.endMs - movement.startMs > MAX_REP_MS) unsure.add('slow_rep');
    reps.push({
      startMs: movement.startMs,
      endMs: movement.endMs,
      sides,
      swing: movement.swing,
    });
    updateCount();
  };

  const snapshot = (): RepCounterSnapshot => {
    const reasons = new Set(unsure);
    if (count < MIN_CERTAIN_REPS && options.range === undefined) {
      reasons.add('few_reps');
    }
    if (
      count === 0 &&
      countingSinceMs !== null &&
      lastMs - countingSinceMs > NO_MOVEMENT_MS
    ) {
      reasons.add('wrong_movement');
    }
    if (shortReps > 0) reasons.add('short_reps');
    const takesTurns = (['left', 'right'] as const).every((side) =>
      reps.some((rep) => rep.sides.length === 1 && rep.sides[0] === side)
    );
    if (takesTurns && longestSideLossMs > MAX_SIDE_LOSS_MS) {
      reasons.add('side_hidden');
    }
    const swings = reps.map((rep) => rep.swing);
    if (swings.length > 0 && Math.min(...swings) < Math.max(...swings) * 0.5) {
      reasons.add('uneven_reps');
    }
    return {
      state,
      pauseReason,
      count,
      shortReps,
      certain: reasons.size === 0,
      unsureReasons: [...reasons],
      reps: reps.map((rep) => ({ ...rep, sides: [...rep.sides] })),
    };
  };

  const tryResume = (
    timeMs: number,
    place: BodyAnchor | null,
    jointSeen: boolean
  ) => {
    if (lossReason === 'by_user') return;
    if (place === null || !jointSeen) {
      steadySinceMs = null;
      if (place === null && lossReason !== 'person_changed') {
        lossReason = 'no_person';
      }
      pauseReason = lossReason;
      return;
    }
    const samePlace = lockedPlace !== null && isSamePlace(lockedPlace, place);
    if (
      lossReason === 'person_changed' &&
      !samePlace &&
      options.acceptJumps !== true
    ) {
      steadySinceMs = null;
      pauseReason = 'person_changed';
      return;
    }
    steadySinceMs ??= timeMs;
    pauseReason = 'settling';
    const recent = travel(placesSince(Math.max(steadySinceMs, timeMs - 800)));
    if (recent.sideways > STEADY_TRAVEL || recent.sizeChange > 1.35) {
      steadySinceMs = timeMs;
      return;
    }
    const steadyMs = timeMs - steadySinceMs;
    const stayed =
      lossReason === 'joint_hidden' &&
      samePlace &&
      lostSinceMs !== null &&
      timeMs - lostSinceMs <= KEEP_PROGRESS_MS;
    if (stayed && steadyMs >= QUICK_RESUME_MS) resume(true);
    else if (steadyMs >= STEADY_MS) resume(false);
  };

  return {
    /** Begin counting, after the 3-2-1. `ready: false` for "Start anyway". */
    start(startOptions: { ready?: boolean } = {}): void {
      if (state !== 'checking') return;
      startRequested = true;
      if (startOptions.ready === false) unsure.add('started_early');
    },

    pause(): void {
      if (state === 'counting' || state === 'paused') pause('by_user');
    },

    /** Continue after `pause()`; the person must stand still again first. */
    unpause(): void {
      if (state === 'paused' && lossReason === 'by_user') {
        lossReason = 'settling';
        pauseReason = 'settling';
      }
    },

    /** The person tapped themselves: follow whoever is in view now. */
    relock(): void {
      if (state === 'paused' && lossReason === 'person_changed') {
        lockedPlace = lastPlace;
      }
    },

    finish(): RepCounterSnapshot {
      state = 'done';
      pauseReason = null;
      return snapshot();
    },

    snapshot,

    update(frame: PoseFrame): RepCounterSnapshot {
      const timeMs = frame.timeMs;
      if (state === 'done' || timeMs <= lastMs) return snapshot();
      lastMs = timeMs;

      const sample = signal.update(frame);
      const jointSeen =
        sideRule === 'together'
          ? sample.combined !== null
          : sample.left !== null || sample.right !== null;
      const place = hasPerson(frame)
        ? readBodyAnchor(frame, options.aspectRatio)
        : null;
      const jumped =
        place !== null &&
        lastPlace !== null &&
        timeMs - lastPlace.timeMs <= 1000 &&
        isPersonJump(lastPlace, place);
      if (jumped) {
        if (state === 'counting') pause('person_changed');
        steadySinceMs = null;
        places = [];
      }
      if (place !== null) {
        lastPlace = place;
        places = [...placesSince(timeMs - MAX_REP_MS - 1000), place];
      }

      if (state === 'checking') {
        if (!startRequested || !jointSeen) return snapshot();
        state = 'counting';
        countingSinceMs = timeMs;
      }
      if (state === 'paused') {
        tryResume(timeMs, place, jointSeen);
        return snapshot();
      }

      if (!jointSeen) {
        lostSinceMs ??= timeMs;
        if (timeMs - lostSinceMs >= HIDDEN_GRACE_MS) {
          pause(place === null ? 'no_person' : 'joint_hidden');
        }
        return snapshot();
      }
      lostSinceMs = null;

      if (travel(placesSince(timeMs - 1000)).sideways > WALKING_TRAVEL) {
        pause('moving');
        return snapshot();
      }

      if (sideRule === 'together') {
        if (sample.combined !== null) {
          const movement = whole.update(timeMs, sample.combined);
          const sides: BodySide[] =
            sample.source === 'left' || sample.source === 'right'
              ? [sample.source]
              : ['left', 'right'];
          if (movement) accept(movement, sides);
        }
        return snapshot();
      }
      for (const side of ['left', 'right'] as const) {
        const angle = sample[side];
        if (angle === null) {
          hiddenSince[side] ??= timeMs;
          longestSideLossMs = Math.max(
            longestSideLossMs,
            timeMs - hiddenSince[side]
          );
          continue;
        }
        const since = hiddenSince[side];
        hiddenSince[side] = null;
        if (since !== null && timeMs - since >= HIDDEN_GRACE_MS) {
          perSide[side].dropProgress();
        }
        const other = perSide[side === 'left' ? 'right' : 'left'];
        const startsStraight = other.startsStraight();
        if (startsStraight !== null) {
          perSide[side].setStartsStraight(startsStraight);
        }
        const movement = perSide[side].update(timeMs, angle);
        if (movement) accept(movement, [side]);
      }
      return snapshot();
    },
  };
}

export type RepCounter = ReturnType<typeof createRepCounter>;
