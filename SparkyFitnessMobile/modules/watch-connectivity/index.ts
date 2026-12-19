import { NativeModule, requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

/** One row of the watch's Goals page: a nutrient's amount against its goal. */
export interface WatchGoalNutrientPayload {
  /** `NUTRIENT_META` key, or a custom nutrient's name. */
  key: string;
  label: string;
  unit: string;
  consumed: number;
  /** Null when no goal is set; the row then shows the amount alone. */
  goal: number | null;
  /** consumed / goal, clamped to 0...1; 0 without a goal. */
  progress: number;
}

/** A morning check-in captured on the Apple Watch. */
export interface WatchCheckInPayload {
  /** Stable id generated on the watch, used to dedupe re-delivered transfers. */
  clientId: string;
  /** Calendar day (`yyyy-MM-dd`) in the wearer's local timezone. */
  entryDate: string;
  weightKg: number;
  /**
   * Null/undefined when the wearer skipped it because the scale gave no
   * impedance reading. Callers MUST omit the field from the check-in upsert in
   * that case — the API upserts by date, so sending null erases whatever body
   * fat value the day already had.
   */
  bodyFatPercentage: number | null;
  ownerId?: string;
}

/** One day of history relayed to the watch for its trend chart. */
export interface WatchHistoryPoint {
  day: string;
  weightKg: number;
  bodyFatPercentage?: number | null;
}

/** One dated body-fat reading relayed to the watch (including smart-scale days without weight). */
export interface WatchBodyFatPoint {
  day: string;
  bodyFatPercentage: number;
}

/** A water container tap captured on the Apple Watch. */
export interface WatchWaterIntakePayload {
  /** Stable id generated on the watch. Not acknowledged back like a check-in
   * is — see the comment on `containers` below — so this only guards against
   * one queued transfer being delivered to this listener twice. */
  clientId: string;
  /** Calendar day (`yyyy-MM-dd`) in the wearer's local timezone. */
  entryDate: string;
  containerId: number;
  ownerId?: string;
}

/** A request from the watch to delete one logged drink. */
export interface WatchWaterDeletePayload {
  /** Stable id generated on the watch, to dedupe a re-delivered transfer. */
  clientId: string;
  /** The `water_intake_entries` row id, as relayed in `waterLog` below. */
  entryId: string;
  ownerId?: string;
}

/** Wear OS cancellation notice when the wearer undoes a pending water tap before confirmation. */
export interface WatchWaterTapCancelPayload {
  clientId: string;
  ownerId?: string;
}

/** A dose ticked, or un-ticked after a mistaken tap, on the Apple Watch. */
export interface WatchMedicationTakenPayload {
  /** Stable id generated on the watch, to dedupe a re-delivered transfer. */
  clientId: string;
  /** Calendar day (`yyyy-MM-dd`) in the wearer's local timezone. */
  entryDate: string;
  medicationId: string;
  scheduleId: string;
  /** False when the wearer un-ticked the dose; absent from older watch builds, which only ever tick. */
  taken?: boolean;
  /**
   * True when the wearer marked the dose skipped. Only sent once the phone
   * has said it understands it (`medicationSkip` in the context), because an
   * older phone would read the `taken: false` that rides with it as an un-tick.
   */
  skipped?: boolean;
  ownerId?: string;
}

/** One of today's scheduled dose slots, relayed to the watch's Medications page. */
export interface WatchMedicationDosePayload {
  /** `medicationId:scheduleId` — unique per dose slot. */
  id: string;
  medicationId: string;
  scheduleId: string;
  name: string;
  /** Pre-formatted dose ("10 mg"), empty when the medication has none. */
  detail: string;
  /** Pre-formatted time of day in the account's 12/24-hour convention, empty when untimed. */
  time: string;
  status: 'pending' | 'taken' | 'skipped';
  /** A supplement rather than a medication, so the watch can draw its icon. */
  supplement?: boolean;
}

/**
 * One logged drink relayed to the watch's water log view. Manual entries
 * only — synced records (Apple Health and friends) carry no container and
 * are filtered out phone-side rather than shown as nameless rows.
 */
export interface WatchWaterLogPayload {
  /** The server row id, needed to delete this specific drink. */
  id: string;
  name: string;
  volumeMl: number;
  /** Wall-clock time this was logged, pre-formatted by the phone (see the
   * comment on `waterLog` for why the watch doesn't format it itself). */
  time: string;
}

/** One water container configured on the server, as relayed to the watch. */
export interface WatchContainerPayload {
  id: number;
  name: string;
  /**
   * This container's per-tap amount in ml, servings already divided out
   * (`getServingVolume`) — the watch adds exactly this much locally the
   * instant a square is tapped, before the phone's write even lands.
   */
  servingVolumeMl: number;
  /** Display only — `ml` | `oz` | `liter`. `servingVolumeMl` is always ml. */
  unit: string;
  /** True when marked as the user's primary standard water container. */
  isPrimary?: boolean;
  /** True when configured as a one-tap Quick Add drink preset (e.g. Drip Coffee, Coke Zero). */
  isQuickAdd?: boolean;
}

/** Today's sleep snapshot relayed to the watch for its Sleep Health tile. */
export interface WatchSleepSnapshotPayload {
  day: string;
  /** Total time asleep in seconds (main sleep + naps). */
  totalSeconds: number;
  /** Main sleep bedtime-to-waketime span in seconds. */
  timeInBedSeconds: number;
  sleepScore: number | null;
  /** Pre-formatted bedtime in the user's time format, or empty. */
  bedtime: string;
  /** Pre-formatted wake time in the user's time format, or empty. */
  wakeTime: string;
  deepSeconds: number | null;
  remSeconds: number | null;
  lightSeconds: number | null;
  awakeSeconds: number | null;
  restingHeartRate: number | null;
  hrvMs: number | null;
  spo2: number | null;
  napCount: number;
  napSeconds: number;
}

/** One logged exercise session relayed in `WatchExerciseSummaryPayload`. */
export interface WatchExerciseSessionPayload {
  name: string;
  durationMinutes: number;
  calories: number;
}

/** Today's exercise summary relayed to the watch for its Exercise tile. */
export interface WatchExerciseSummaryPayload {
  day: string;
  minutes: number;
  minutesGoal: number;
  calories: number;
  caloriesGoal: number;
  sessionCount: number;
  sessions: WatchExerciseSessionPayload[];
}

/** Seed values, history and acknowledgements pushed to the watch. */
export interface WatchContextPayload {
  /**
   * Milliseconds since the epoch at push time. Not read by the watch — it
   * exists purely to guarantee two consecutive pushes are never byte-identical.
   *
   * `updateApplicationContext` will not redeliver a dictionary equal to the
   * one already set, and every other field here is derived from data. So on a
   * day with nothing logged, re-opening the phone app re-pushed exactly what
   * was already there, the system dropped it, and a watch waiting on that
   * push (a fresh install, say) never heard anything.
   */
  pushedAt: number;
  today: string;
  todayWeightKg?: number | null;
  todayBodyFatPercentage?: number | null;
  lastWeightKg?: number | null;
  lastBodyFatPercentage?: number | null;
  lastBodyFatDate?: string | null;
  lastEntryDate?: string | null;
  history: WatchHistoryPoint[];
  bodyFatHistory?: WatchBodyFatPoint[];
  ackedClientIds: string[];
  /**
   * Client ids the phone tried to write and couldn't — check-ins and water
   * taps alike. Rides in the context for the same reason `ackedClientIds`
   * does: an immediate `sendAck` needs the watch reachable right then, and a
   * failure the watch never hears about leaves a tap queued forever.
   */
  failedClientIds: string[];
  /**
   * Mirrors the phone's Settings → default weight unit, so the watch's crown
   * dial and trend chart display in the same unit as the phone. The watch
   * always stores and transmits kg regardless — this only affects what's
   * drawn on screen there. Missing/unrecognized defaults to kg on the watch.
   */
  weightUnit?: 'kg' | 'lbs' | null;
  /**
   * The phone's distance unit. A weighted carry's distance is shown on the
   * watch in metres for `km` and yards for `miles`. Missing reads as `km`.
   */
  distanceUnit?: 'km' | 'miles' | null;
  /**
   * The phone's energy unit. Every energy number in the context stays in
   * kcal; the watch shows it in kJ when this is `kJ`. Missing reads as `kcal`.
   */
  energyUnit?: 'kcal' | 'kJ' | null;
  /**
   * The phone's Settings → Haptics switch. The watch plays button haptics
   * and the rest-end buzz only while this is on. Missing reads as on.
   */
  hapticsEnabled?: boolean | null;
  /**
   * Whether the phone's rest-complete alert is on (notifications and rest
   * timer notifications both enabled). The watch's rest-end buzz follows it.
   * Missing reads as on.
   */
  restAlertsEnabled?: boolean | null;
  /**
   * Settings → Apple Watch → Double-tap to log a set. The watch ignores the
   * double-tap gesture while this is off. Missing reads as on.
   */
  doubleTapEnabled?: boolean | null;
  /** Whether the watch asks for an RPE after each logged set. */
  rpeEnabled?: boolean | null;
  /**
   * The Record screen's Voice cues switch. A run recorded from the wrist alone
   * speaks each completed km or mile while this is on. Missing reads as off.
   */
  runVoiceCues?: boolean | null;
  /**
   * The app's language as a BCP 47 tag. The watch speaks cue text the phone
   * wrote (plan step names, route wording) with a voice for it when the phone
   * cannot relay the cue. Missing reads as unknown.
   */
  appLanguage?: string | null;
  /** The phone's Auto-pause switch: the default for a run begun on the wrist. */
  runAutoPause?: boolean | null;
  /** Minutes between spoken check-ins: the default for a run begun on the wrist; 0 is off. */
  runCheckInMinutes?: number | null;
  /**
   * The pace range last used on the Record screen (seconds per km). The
   * watch's start screen offers it as the starting point of a pace alert; an
   * alert is only on for the run it was chosen for.
   */
  runPaceMinSecondsPerKm?: number | null;
  runPaceMaxSecondsPerKm?: number | null;
  /** The heart-rate range (bpm) last used, offered the same way. */
  runHeartRateMinBpm?: number | null;
  runHeartRateMaxBpm?: number | null;
  /**
   * The lowest bpm of heart rate zones 1 to 5 (five ascending numbers), from
   * the person's own resolved zones. The new workout view colours the live
   * heart rate by the zone it falls in. Missing keeps the watch's last value;
   * with none ever sent the heart rate keeps its plain red.
   */
  heartRateZoneFloors?: number[] | null;
  /**
   * Plans a wrist-only run can follow: the training-program workout due now
   * (carrying `programId`/`programIndex`) then the built-in interval plans,
   * with step names already translated. Missing keeps the watch's last list.
   */
  /**
   * Learned correction for the watch's indoor distance, from treadmill
   * distances entered after earlier sessions (`services/watchIndoorScale.ts`).
   * Missing keeps the watch's last value.
   */
  indoorDistanceScale?: { walk: number; run: number };
  runPlans?: {
    id: string;
    name: string;
    programId?: string;
    programIndex?: number;
    /** 'walk' for a walking program; missing is a run. */
    activity?: 'walk';
    /** `meters` marks a distance step; `seconds` is then its expected time. */
    /** Spoken before a program workout's first step, and when it ends; already in the app language. */
    startText?: string;
    doneText?: string;
    steps: {
      label: string;
      seconds: number;
      meters?: number;
      paceMin?: number;
      paceMax?: number;
      hrMin?: number;
      hrMax?: number;
      unit?: 'mi';
    }[];
  }[];
  /**
   * Settings → Apple Watch: the watch app's pages in swipe order, and the ones
   * turned off (`WATCH_PAGE_KEYS` names). Missing reads as the factory order
   * with nothing hidden; the watch carries the last values forward.
   * `hiddenPages` also holds the pages of features that are off in the app
   * (`watchHiddenPagesForContext`), and is left out, with `offFeatures`,
   * while the app does not know its feature choices.
   */
  pageOrder?: string[] | null;
  hiddenPages?: string[] | null;
  /**
   * Optional features (#3487) the watch has pages or tiles of that are off in
   * the app (`medications`, `fasting`). Empty means none is off; missing means
   * an older phone build or choices not known yet, and the watch keeps its
   * last value. While `fasting` is off the push also carries `fastKnown: true`
   * with no fast, and the watches show their Fasting complications as Off,
   * refuse their own Start/End fast, and (Wear OS) leave the fast out of
   * their direct live refresh.
   */
  offFeatures?: string[];
  /**
   * The rows the watch's Goals page lists under the calorie ring, in order
   * (Settings → Apple Watch). Day-scoped like the calorie figures: null when
   * this push can't vouch for today. Missing means an older phone build, and
   * the watch falls back to protein, carbs and fat.
   */
  goalNutrients?: WatchGoalNutrientPayload[] | null;
  /**
   * Settings → Apple Watch: how the workout page takes a set's weight and
   * reps, `keypad` or `crown` (Settings → Wear OS: `keypad` or `wheel`).
   * Missing reads as the keypad; the watch carries the last value forward.
   */
  setInputStyle?: 'keypad' | 'crown' | 'wheel' | null;
  /**
   * Workout settings → "At zero" for a timed hold: `log` ends the hold and
   * logs the set at the plan, `keep` lets it run on, which the watch ends at
   * twice the plan like the phone. Missing reads as `keep`; the watch carries
   * the last value forward.
   */
  holdAtZero?: 'keep' | 'log';
  /**
   * Today's progress toward the phone's daily nutrition goals, each already
   * clamped to 0...1 — reaching or passing a goal always reads as 1, same
   * convention the iOS calorie widget already uses. Powers the watch's
   * "Daily Energy Goal" complication; the watch app itself doesn't display
   * these, it only relays them into shared storage the complication reads.
   */
  calorieGoalProgress?: number | null;
  proteinGoalProgress?: number | null;
  carbsGoalProgress?: number | null;
  fatGoalProgress?: number | null;
  /**
   * Today's nutrition totals, for the watch's Goals summary page — the same
   * numbers the phone's own summary bar shows.
   *
   * The three calorie figures MUST come from `DailySummary.calorieBalance`
   * (`eaten` / `burned` / `remaining`), never from the flatter top-level
   * `caloriesConsumed` / `caloriesBurned` / `remainingCalories` fields: those
   * are rawer inputs that disagree with what's on screen, because the balance
   * additionally accounts for the day's exercise source and BMR.
   *
   * Sent as flat keys (rather than a nested object) so the watch's existing
   * payload parsing and the complication's storage path stay untouched; the
   * watch reassembles them into a structured snapshot on arrival.
   */
  caloriesConsumed?: number | null;
  caloriesBurned?: number | null;
  caloriesRemaining?: number | null;
  proteinConsumed?: number | null;
  proteinGoal?: number | null;
  carbsConsumed?: number | null;
  carbsGoal?: number | null;
  fatConsumed?: number | null;
  fatGoal?: number | null;
  /**
   * Configured water containers, for the watch's Water page — one tappable
   * square per entry. Sent in full on every push rather than fetched once by
   * the watch itself: there's no path for the watch to call the server
   * directly, the list rarely changes, and staying self-contained here means
   * no separate "ask for the container list" round trip.
   */
  containers?: WatchContainerPayload[] | null;
  /** Today's water totals in ml, for the same page's bottle fill. */
  waterConsumedMl?: number | null;
  /** Part of `waterConsumedMl` from food; null unless that amount is positive. */
  waterFromFoodMl?: number | null;
  waterGoalMl?: number | null;
  /**
   * The app's globally configured water display unit (Settings → water
   * display unit) — independent of any one container's own `unit` — for the
   * "11% * 0.31L" label above the bottle. Null/unset defaults to `ml` on the
   * watch, same fallback the phone itself uses.
   */
  waterDisplayUnit?: 'ml' | 'oz' | 'liter' | null;
  /**
   * The user's configured clock format (`'HH:mm'` for 24-hour, `'h:mm A'` /
   * `'h:mm a'` for 12-hour), so direct watch refreshes format drink times in
   * the same 12/24-hour convention as the phone. Omitted when unset.
   */
  timeFormat?: 'HH:mm' | 'h:mm A' | 'h:mm a' | null;
  /**
   * Today's individual logged drinks, newest first, for the watch's water log
   * view. Rides the context push rather than being fetched on demand so the
   * view opens instantly with no round trip — the phone is often out of
   * reach, and a spinner that may never resolve is worse than a list that's
   * at most one push stale.
   *
   * `time` is pre-formatted here rather than sent as a timestamp: the phone
   * knows the user's configured time format (12h/24h) from preferences, and
   * duplicating that resolution on the watch would be a second place to get
   * it wrong.
   */
  waterLog?: WatchWaterLogPayload[] | null;
  /**
   * Today's scheduled medication doses, soonest first, for the watch's
   * Medications page. Day-scoped like the water figures: blanked (null) when
   * the push crosses midnight, so the watch shows "not synced" rather than
   * yesterday's ticks. An empty array means nothing is scheduled today.
   */
  medications?: WatchMedicationDosePayload[] | null;
  /**
   * This phone handles `skipped` on a `medicationTaken` message. The watch
   * offers Skipped only while it is true.
   */
  medicationSkip?: boolean;
  /** Elapsed time, heart rate and calories on the set screen. Absent means on. */
  setScreenMetrics?: boolean;
  /** The Up Next page after the set screen. Absent means off. */
  upNextPage?: boolean;
  /** Larger text and the newer layouts on every watch page. Absent means off. */
  largerText?: boolean;
  /** Use the new workout view on the watch. Absent means off. */
  newWorkout?: boolean;
  /** Seconds of audible countdown before a rest or hold ends: 0, 3 or 5. Absent means off. */
  workoutCountdown?: number;
  /** A 3-2-1 Get ready screen before a timed hold starts. Absent means on. */
  holdCountdown?: boolean;
  /** What the new workout view's top line shows first: 'time' or 'metrics'. Absent means time. */
  workoutTopLine?: 'time' | 'metrics';
  /**
   * This phone handles the `doExerciseNow` workout edit. The watch offers
   * Swap only while it is true.
   */
  exerciseDoNow?: boolean;
  /**
   * Saved workouts the wearer can start from the wrist. Names and ids only;
   * the phone still builds and arms the session. Absent on an older phone.
   */
  startableWorkouts?: { presetId: string; name: string }[] | null;
  /**
   * Exercises the wearer can add to a running workout from the wrist: recent
   * ones first, then the most used. Names and ids only; the phone loads the
   * exercise itself. Absent on an older phone.
   */
  suggestedExercises?: { exerciseId: string; name: string }[] | null;
  /**
   * Today's planned workouts (from the active workout plans), shown above the
   * saved ones. Each is also a saved workout, so a tap starts it by `presetId`
   * like any other. Absent on an older phone.
   */
  scheduledWorkouts?:
    | { presetId: string; name: string; planName: string; caption: string }[]
    | null;
  /**
   * The phone's active server when that list was built. The watch sends it
   * back with a start request so a queued tap cannot start a preset after
   * the phone has switched accounts.
   */
  workoutServerId?: string | null;
  /**
   * The fast running now, or null for none. Left out until the phone has
   * heard from the server, so a watch keeps what it had. Always none while
   * Fasting is off in the app (`offFeatures`).
   */
  fastKnown?: boolean;
  fast?: {
    /** Server fast row id for manual fasts; omitted for calculated fasts. */
    id?: string | null;
    /** Epoch ms. */
    startedAt: number;
    /** Epoch ms, or null for an open-ended fast. */
    targetEndAt: number | null;
    label: string | null;
  } | null;
  /**
   * Today's step count, with the day it belongs to. Left out when the phone
   * has no step figure for today; the watch drops a count from another day.
   */
  steps?: { day: string; count: number } | null;
  /** Daily step goal the Steps page and complication measure against. */
  stepGoal?: number | null;
  /** Today's sleep health snapshot for the watch's Sleep Health tile. */
  sleep?: WatchSleepSnapshotPayload | null;
  /** Today's exercise summary for the watch's Exercise tile. */
  exerciseSummary?: WatchExerciseSummaryPayload | null;
}

/** One target set the watch shows for a planned exercise. */
export interface WatchPlannedSetPayload {
  /** The exercise_entry_sets id, stringified — matches the phone's own
   * `WorkoutStep.setId` (activeWorkoutStore.ts) so a `setCompleted` echoing
   * this back can be handed straight to `completeSet(setId)`. */
  setId: string;
  targetReps?: number | null;
  /** Always kg, like every other weight this app moves to the watch. */
  targetWeightKg?: number | null;
  /**
   * Hold length in seconds for a duration exercise (plank, carry). Absent
   * on a reps set. The watch counts this down instead of showing a reps box.
   */
  targetDurationSec?: number | null;
  /** Last session's time for this set, in seconds, shown in gray on an idle stopwatch. */
  previousDurationSec?: number | null;
  /**
   * True for a duration exercise, whether or not a hold length is planned.
   * With no `targetDurationSec` the watch offers a stopwatch instead of a
   * reps box.
   */
  timed?: boolean;
  /**
   * True for a weighted carry (weight and distance, no reps). The watch shows
   * a distance box, in metres, in place of the reps box.
   */
  carry?: boolean;
  /** True for a loaded hold: the watch keeps the weight box beside the timer. */
  weighted?: boolean;
  /** A carry's planned distance in km; the watch shows it in metres. */
  targetDistanceKm?: number | null;
  /** Rest to run after this set, in seconds — the phone's own `WorkoutStep.restSec`. */
  restSeconds: number;
  /**
   * This set's own rest (`rest_time`, else the default rest), which the phone
   * runs after logging it (`restSecBeforeNextSet`). The watch needs it because
   * `restSeconds` is the rest before the set. Absent from an older phone.
   */
  restAfterSeconds?: number;
  /** `normal` | `warmup` | `drop` … drives the watch's "Warmup 1/2" label. */
  setType?: string | null;
  /** `left` | `right` for a single-arm / single-leg set; absent = both sides. */
  side?: 'left' | 'right' | null;
  /**
   * The set id of the other side of this set's pair, when this is the first
   * side of one. The watch skips the rest only when that set is the one it
   * moves on to, so a pair logged out of order keeps its rest.
   */
  sideSwitchSetId?: string | null;
}

/**
 * The weight/reps a watch set should start from, as the phone now resolves
 * it. An absent field leaves the watch on the plan's value for that set.
 */
export interface WatchSetTargetPayload {
  setId: string;
  /** Always kg, like every other weight this app moves to the watch. */
  targetWeightKg?: number;
  targetReps?: number;
  /** Hold length in seconds. Absent leaves the watch on the plan's value. */
  targetDurationSec?: number;
  /** Last session's time, in seconds. Absent when there is none. */
  previousDurationSec?: number;
  /** A carry's distance in km. Absent leaves the watch on the plan's value. */
  targetDistanceKm?: number;
}

/** One exercise in the plan the watch was armed with. */
export interface WatchPlannedExercisePayload {
  /** The exercise_entries id — what a heart-rate batch for this exercise names. */
  exerciseEntryId: string;
  /** Library exercise id for unambiguous reconciliation of watch-added exercises. */
  exerciseId?: string | null;
  name: string;
  /**
   * Index of the valid superset this exercise belongs to, shared with its
   * partners. Null when it is not in a superset. A stored group id of one
   * exercise, or the same id on exercises that are not next to each other,
   * is not a superset and stays null.
   */
  supersetRun: number | null;
  /**
   * True for a bodyweight exercise, whose weight is a signed change to body
   * weight (+ added, − assisted). The watch lets that value go below zero and
   * shows it as "BW +10" / "BW −20". Absent from an older phone build.
   */
  bodyweight?: boolean;
  /** The exercise's first equipment name ("Barbell"). Absent from an older phone build. */
  equipment?: string;
  /** Present only for an exercise loaded on a bar: what the watch needs for its Plates tile. */
  plates?: WatchPlateConfigPayload;
  /**
   * Cache key (the exercise id) of the demo pictures sent separately with
   * `sendExerciseImage`, and how many (1 or 2). Absent without pictures or
   * from an older phone build; the watch then has no demo page.
   */
  imageKey?: string;
  imageCount?: number;
  /** Primary muscle ("Chest"), for the line under the name on the demo page. */
  muscle?: string;
  /**
   * True for a one-sided exercise (per-side reps), or one with a set already
   * marked left or right. The watch shows the Side and Add Other Side options
   * only then. Absent from an older phone build.
   */
  perSide?: boolean;
  sets: WatchPlannedSetPayload[];
}

/** The bar and plates a person owns, for the watch's plates-per-side tile. */
export interface WatchPlateConfigPayload {
  /** Unit of every weight below. Set weights themselves stay in kg. */
  unit: 'kg' | 'lbs';
  barWeight: number;
  /** Weight of one collar; 0 when collars are off. */
  collarWeight: number;
  /** Pairs owned of each plate weight, heaviest first. */
  plates: { weight: number; pairs: number }[];
}

/** The workout plan pushed to the watch when a live session starts. */
export interface WatchWorkoutStartPayload {
  /** The live-workout session id (`activeWorkoutStore.sessionId` on the phone). */
  sessionId: string;
  workoutName: string;
  exercises: WatchPlannedExercisePayload[];
  /**
   * Set ids in the phone's live cursor order (including interleaved
   * supersets). The watch walks this instead of flattening each exercise's
   * sets in library order, so rest and next-set agree with the phone.
   */
  setOrder: string[];
  /**
   * `standard` when omitted. Interval formats still send the starting sets;
   * the watch uses these to show the format and the time cap instead of
   * looking like an ordinary set workout.
   */
  workoutFormat?: string | null;
  timeCapSeconds?: number | null;
  /** When the phone started the live session, ISO 8601. */
  startedAt?: string | null;
  /**
   * When this arm was sent, ISO 8601. A saved workout reuses `sessionId`,
   * so the watch rejects only a start at or before the stop, not a later
   * "Start workout here".
   */
  armedAt?: string | null;
  /**
   * When the cap reaches 0:00, ISO 8601, already past the phone's lead-in
   * countdown. Pauses are added on top of this rather than recomputed from
   * `startedAt`.
   */
  capEndsAt?: string | null;
  /**
   * The workout came from a saved workout. The watch asks whether to update
   * it when Finish is tapped on a workout whose exercises or sets changed.
   */
  fromPreset?: boolean;
  /**
   * When the phone interval workout is already paused at arm time, ISO 8601,
   * so Wear OS starts the workout and sensors in the paused state.
   */
  pausedAt?: string;
  /**
   * This phone honors a client-minted `exerciseEntryId` carried on watch
   * `addExercise` edits, allowing strict entry-UUID correlation on the watch.
   */
  watchAddEntryId?: boolean;
}

/** A set the wearer un-logged on the watch during an active workout. */
export interface WatchSetUncompletedPayload {
  /** Stable id generated on the watch, to dedupe a re-delivered transfer. */
  clientId: string;
  sessionId: string;
  setId: string;
  /** Active server config owner stamped by the watch for detached fallback validation. */
  ownerId?: string;
  /** Wear OS direct-started workout fallback: patch server session even when not open in phone store. */
  allowDetachedSync?: boolean;
  /** True when replaying an uncertain direct watch undo whose server commit status was unknown. */
  replay?: boolean;
  /** Last watch-only server revision known before an uncertain direct set PUT. */
  expectedRevision?: number;
  /** Actual server revision targeted by the uncertain direct undo PUT attempt (may differ from watch-only cache after a foreign edit). */
  putBaseRevision?: number;
}

/** One set logged on the watch during an active workout. */
export interface WatchSetCompletedPayload {
  /** Stable id generated on the watch, to dedupe a re-delivered transfer. */
  clientId: string;
  sessionId: string;
  setId: string;
  /**
   * What the wearer actually did, as edited on the watch. Null/undefined
   * means the watch had no value — callers MUST omit the field from the set
   * patch in that case rather than writing null, which would clear the
   * planned value instead of leaving it alone.
   */
  weightKg?: number | null;
  reps?: number | null;
  /**
   * Seconds the watch's hold countdown actually ran. Omitted when the wearer
   * never started it, so the phone keeps the planned duration.
   */
  duration?: number | null;
  /** A carry's distance in km, as entered on the watch (metres there). */
  distanceKm?: number | null;
  /** Effort (RPE) the wearer picked, 6 to 10. Omitted when skipped. */
  rpe?: number | null;
  /**
   * True when this payload is a Wear OS follow-up delivering only the wearer's
   * RPE choice after the initial completion was already sent. When the set is
   * already complete on the phone, only `rpe` is applied so phone-side edits
   * are preserved; if the set is not yet complete, all carried values still
   * recover the missed initial completion.
   */
  rpeOnly?: boolean | null;
  /**
   * True when the wearer explicitly confirmed retrying a conflicted RPE-only
   * update: if the target set is no longer completed on the server or phone,
   * skip it instead of re-completing the set.
   */
  requireAlreadyCompleted?: boolean | null;
  /**
   * True when the native bridge is replaying an unconfirmed completion bundled
   * inside Wear OS `workoutStop`. Replays recover completions the phone missed
   * without overwriting phone-side edits if the set is already complete.
   */
  replay?: boolean | null;
  /**
   * Actual server revision against which the watch attempted its direct PUT
   * before an uncertain write or crash, distinct from watch-only
   * `expectedRevision` so receipt lookup and conflict guards stay accurate.
   */
  putBaseRevision?: number | null;
  /**
   * When the wearer tapped the set on the watch, ISO 8601. The phone stamps
   * its own clock when this is absent (an older watch build, or a set logged
   * here). Using arrival time instead pulls the next exercise's readings
   * back onto the previous one for as long as the transfer took.
   */
  completedAt?: string | null;
  /** Active server config owner stamped by the watch for detached fallback validation. */
  ownerId?: string;
  /** Wear OS direct-started workout fallback: patch server session even when not open in phone store. */
  allowDetachedSync?: boolean;
  /** Last server revision known to the watch before an uncertain direct set PUT. */
  expectedRevision?: number;
}

/** One heart-rate reading captured on the watch. */
/**
 * The reading on the wrist right now. Sent every few seconds while the phone
 * is reachable and never queued, so it only ever describes the present.
 */
export interface WatchLiveHeartRatePayload {
  sessionId: string;
  exerciseEntryId: string;
  bpm: number;
  /** When the watch took it, epoch ms. */
  at: number;
}

export interface WatchHeartRateSamplePayload {
  /** ISO 8601 instant. */
  t: string;
  bpm: number;
}

/**
 * One batch of what the watch measured while a given exercise was on screen.
 *
 * Named for heart rate because that is what it started as, and still its
 * bulk; `activeEnergyKcal` rides along because HealthKit reports both from
 * the same `HKLiveWorkoutBuilder` and they share the same per-exercise
 * attribution.
 */
export interface WatchHeartRateBatchPayload {
  /**
   * Stable id generated on the watch, to dedupe a re-delivered
   * `transferUserInfo`. Absent on a batch from an older watch build —
   * those must not apply `activeEnergyKcal` again, because a redelivery
   * would double the diary calories.
   */
  clientId?: string;
  /**
   * Present only when `clientId` is missing, so the phone can still remove
   * the batch from the native queue. Not a dedupe key — a batch with no
   * `clientId` must not apply `activeEnergyKcal`.
   */
  queueId?: string;
  sessionId: string;
  exerciseEntryId: string;
  samples: WatchHeartRateSamplePayload[];
  /**
   * Phone wall-clock timestamp (epoch ms) when the native queue first stored
   * this batch, preserved across restarts so incomplete chunk-group deadlines
   * do not reset before detached verification.
   */
  receivedAtMs?: number;
  /**
   * Active energy burned SINCE THE LAST BATCH, in kcal — a delta, not a
   * running total, so the phone can sum per exercise and have the parts add
   * up to the workout's real total. Absent when HealthKit reported no energy
   * (permission refused, or nothing measured yet).
   */
  activeEnergyKcal?: number;
  /**
   * Minutes the watch spent showing this exercise, including rest between
   * its sets. Cumulative. Absent on a batch that only carries samples.
   */
  durationMinutes?: number;
  /**
   * Apple's time-in-zone for the whole workout. Present only on the batch
   * sent after HealthKit finishes it. Five zones, each with `seconds`.
   */
  appleZones?: Array<{
    index?: number;
    minimumBpm?: number;
    maximumBpm?: number;
    seconds: number;
  }>;
  /**
   * Server config that was active when the phone received this batch. The
   * phone only applies a batch whose owner is the active config; a batch for
   * another config stays queued and is not posted or acked. Absent when no
   * config was active, in which case the batch was not queued either.
   */
  ownerId?: string;
  /**
   * True when the watch started the workout directly with the server (without
   * arming a live session on the phone) and is handing off telemetry through
   * the phone bridge on fallback. The phone still verifies session and
   * exercise ownership via the server before attaching anything.
   */
  allowDetachedSync?: boolean;
  /**
   * Shared identifier for chunks split from a single detached watch telemetry
   * batch (`chunkCount > 1`). The phone waits for every index `0..chunkCount-1`
   * and sorts merged samples chronologically before attaching to the server.
   */
  chunkGroupId?: string;
  chunkIndex?: number;
  chunkCount?: number;
}

/** The wearer ended the workout on the watch. */
/**
 * The wearer skipped or moved the rest on the watch. Deadlines are epoch ms.
 * Applies only to a phone rest still ending at `previousEndsAt`, so a copy
 * delivered twice, or late after that rest ended, changes nothing.
 */
export interface WatchRestChangedPayload {
  sessionId: string;
  previousEndsAt?: number;
  /** Absent when the rest was skipped. */
  endsAt?: number;
}

/** The wearer stopped a set's stopwatch on the watch. */
export interface WatchSetTimerStoppedPayload {
  sessionId: string;
  setId: string;
  /** Whole seconds the stopwatch ran. */
  seconds: number;
  /** Epoch ms of the run that stopped. Not applied to a different run. */
  startedAt: number;
}

/**
 * The wearer started a set's hold countdown or stopwatch on the watch.
 * `startedAt` is epoch ms; the phone starts its own timer from it.
 */
export interface WatchSetTimerStartedPayload {
  sessionId: string;
  setId: string;
  startedAt: number;
  /** Epoch ms of the arm the timer belongs to. Absent from an older watch. */
  armedAt?: number;
}

/** How hard the wearer rated a finished strength workout, 1 to 10. */
export interface WatchWorkoutEffortPayload {
  sessionId: string;
  rating: number;
  ownerId?: string;
  allowDetachedSync?: boolean;
  exerciseEntryId?: string;
}

export interface WatchWorkoutStopPayload {
  /** Stable operation id generated on the watch when present (e.g. confirmed conflict retries). */
  clientId?: string | null;
  sessionId: string;
  ownerId?: string;
  allowDetachedSync?: boolean;
  finishedAt?: string;
  elapsedSeconds?: number;
  /** Last server revision known to the watch before stopping. */
  expectedRevision?: number;
  /**
   * True when the wearer explicitly confirmed retrying a conflicted finish:
   * allows detached stop sync to stamp `finished_at` against the current
   * server revision on its first attempt when the session is not open live.
   */
  conflictRetryConfirmed?: boolean | null;
}

export interface WatchWorkoutDiscardPayload {
  sessionId: string;
  /** Epoch ms of the arm that was discarded. Absent from an older watch. */
  armedAt?: number;
  ownerId?: string;
  allowDetachedSync?: boolean;
  /** Last server revision known to the watch before discarding. */
  expectedRevision?: number;
}

/**
 * An edit made on the watch's workout page. `clientId` lets the phone drop a
 * copy delivered twice. `sessionId` ties it to the workout it was made in.
 */
export interface WatchWorkoutEditPayload {
  sessionId: string;
  clientId: string;
  action:
    | 'addSet'
    | 'deleteSet'
    | 'setSetType'
    | 'setSetSide'
    | 'addOtherSide'
    | 'addExercise'
    | 'deleteExercise'
    | 'doExerciseNow'
    | 'setValues';
  /**
   * For `addSet`, `deleteExercise`, `doExerciseNow`, and optionally as the
   * watch-minted client entry UUID on `addExercise`.
   */
  exerciseEntryId?: string;
  /**
   * For `doExerciseNow`: the exercise the watch is on, which the picked one
   * goes in front of. Absent from an older watch: the phone's cursor is used.
   */
  anchorEntryId?: string;
  /** For `deleteSet`, `setSetType`, `setSetSide` and `addOtherSide`. */
  setId?: string;
  /** For `addExercise`: the library exercise to add. */
  exerciseId?: string;
  /** For `setSetType`: `normal`, `warmup`, `drop` or `failure`. */
  setType?: string;
  /**
   * For `setValues`: what the wearer just typed on the watch for `setId`,
   * before logging it. Only the fields that were edited are present. Weight
   * and a carry's distance are in kg and km, as in a logged set.
   */
  weightKg?: number;
  reps?: number;
  distanceKm?: number;
  /** For `setValues`: epoch ms of the edit, so a late copy of an older one is dropped. */
  at?: number;
  /**
   * For `setValues`: epoch ms of the arm the edit was made in. A saved workout
   * can be armed again under the same id, and an edit queued from the earlier
   * arm is dropped. Absent from an older watch.
   */
  armedAt?: number;
  /** For `setSetSide`: `left`, `right` or `both`. */
  side?: string;
}

/** The wearer's answer to the watch's "update this workout?" question, asked
 * when they tap Finish on a workout started from a saved one and changed. */
export interface WatchPresetUpdateAnswerPayload {
  sessionId: string;
  /** True to write the workout's changes into the saved workout. */
  update: boolean;
  /**
   * True when this is no answer yet: the watch's summary has the question open,
   * so the phone holds its own prompt for a while.
   */
  waiting?: boolean;
}

export interface WatchWorkoutStartRequestedPayload {
  presetId: string;
  /** Active server the list was built for. Empty when an older watch omitted it. */
  serverId?: string;
  /** Client-minted workout session id when replaying an unconfirmed direct-API start. */
  sessionId?: string;
}

/**
 * What the phone tells the watch about a GPS recording in progress (the phone
 * records the route; the watch is a remote and heart-rate sensor). Times are
 * epoch ms so the watch can run its own clock between updates: elapsed is
 * `(pausedAt ?? now) - startedAt - pausedMs`.
 */
export interface WatchRecordingStatePayload {
  sessionId: string;
  activity: 'walk' | 'run' | 'ride';
  /**
   * True for a treadmill or other indoor session. Absent from an older phone
   * build, which the watch treats as outdoor.
   */
  indoor?: boolean;
  status: 'recording' | 'paused' | 'finished' | 'ended';
  startedAt: number;
  pausedMs: number;
  /** Epoch ms the current pause began; omitted unless paused. */
  pausedAt?: number;
  distanceMeters: number;
  /** Seconds per km or mile, in the phone's distance unit; omitted when unknown. */
  paceSeconds?: number;
  distanceUnit: 'km' | 'mi';
  /** Laps marked so far, shown on the watch; omitted by older phone builds. */
  lapCount?: number;
  /** Phone clock (epoch ms) at send time, so the watch drops out-of-order copies. */
  sentAt: number;
  /**
   * An interval plan's current step, when the recording follows one. The
   * watch buzzes when `intervalIndex` changes and counts `intervalRemaining`
   * down from when it receives this. Omitted by an older phone build or when
   * there is no plan.
   */
  intervalIndex?: number;
  /** The step's name in the phone's language, e.g. "Run". */
  intervalLabel?: string;
  /** Seconds left in the step when this was sent; 0 once the plan is done. */
  intervalRemaining?: number;
  /** What comes next, e.g. "Walk 1:30"; omitted on the last step. */
  intervalNext?: string;
  /**
   * Only on `ended`: true when the recording was thrown away, false when it
   * was saved to the diary. The watch holds its Apple Health workout until it
   * hears which, so a discarded activity is never written to Health. Absent
   * from an older phone build, which the watch treats as saved.
   */
  discarded?: boolean;
}

export interface WatchRecordingControlPayload {
  sessionId: string;
  action: 'pause' | 'resume' | 'finish' | 'lap';
  /** Epoch ms the control was pressed on the watch; only sent with `lap`. */
  at?: number;
}

export interface WatchRecordingHeartRatePayload {
  sessionId: string;
  /** Dedupes a re-delivered queued batch. */
  clientId: string;
  samples: WatchHeartRateSamplePayload[];
  /** Apple's zone group for the finished recording, when HealthKit had one. */
  appleZones?: Array<{
    index?: number;
    minimumBpm?: number;
    maximumBpm?: number;
    seconds: number;
  }>;
}

/** The wearer asked to start a fast from the watch's Fasting page. */
export interface WatchFastStartRequestPayload {
  /** `FASTING_PRESETS` id, e.g. "16-8". */
  presetId: string;
  clientId: string;
  ownerId?: string;
  /** Epoch ms when the wearer tapped Start on the watch, preserved across offline queueing. */
  startedAt?: number;
}

/** The wearer asked to end the running fast from the watch. */
export interface WatchFastEndRequestPayload {
  clientId: string;
  ownerId?: string;
  /** Server fast row id on screen when End was tapped, so a late replay never ends a different fast. */
  fastId?: string;
  /** Epoch ms of the fast on screen when End was tapped, used when `fastId` was not yet synced. */
  startedAt?: number;
  /** Epoch ms when End was tapped on the watch. */
  endedAt?: number;
}

/**
 * A walk or run recorded on the watch alone, sent once when it finishes. The
 * shape is `WatchRunPayload` in `src/utils/watchRun.ts`; this is the loose
 * wire type and the phone validates it before use.
 */
export interface WatchRunFinishedPayload {
  clientId: string;
  /** Server config id that was active when the run arrived on the phone. */
  ownerId?: string;
  kind: string;
  place: string;
  startedAt: number;
  endedAt: number;
  activeSeconds: number;
  distanceMeters: number;
  activeEnergyKcal: number;
  route: number[][];
  heartRate: number[][];
  /** Epoch ms of each Lap press. Missing on a payload from an older watch build. */
  laps?: number[];
  /** Metres covered at each lap mark, same order (an indoor run's laps use these). */
  lapDistances: number[];
  /** `[active seconds, cumulative metres]` about every 10 s; empty when not recorded. */
  distanceSeries?: number[][];
  /** The plan the run followed, if any. */
  planId: string;
  /** Set when the plan was a training-program workout. */
  programId: string;
  programIndex: number;
  /** Whether the run reached the plan's last step. */
  planCompleted: boolean;
  /** The learned indoor factor the watch applied to its own distance. */
  distanceScale?: number;
  /** What the watch showed before a treadmill distance was entered on the wrist. */
  estimatedDistanceMeters?: number;
  /** Apple's heart-rate zone group, when the finished workout had one. */
  appleZones?: Array<{
    index?: number;
    minimumBpm?: number;
    maximumBpm?: number;
    seconds: number;
  }>;
}

/**
 * What a wrist-only walk or run looks like right now: figures sent every few
 * seconds while the phone is reachable (never queued), so the phone can show
 * its stats. `status: 'ended'` is the last one.
 */
/** A cue the watch wants the phone to say; answer with `sendRunCueAck(id)`. */
export interface WatchRunCuePayload {
  id: string;
  text: string;
  /** Say it now rather than after the cue being spoken. */
  interrupt: boolean;
  /**
   * BCP 47 tag of the language the text is written in (the watch's). Empty
   * when the sender does not say, as Wear OS does not; the app language then
   * applies.
   */
  language?: string;
}

/** How hard the wearer rated a finished watch run, 1 to 10. Matches a run by `clientId`. */
export interface WatchRunEffortPayload {
  clientId: string;
  rating: number;
}

export interface WatchRunLivePayload {
  runId: string;
  kind: string;
  place: string;
  status: string;
  autoPaused: boolean;
  /** Active seconds on the watch's clock when it was sent. */
  elapsed: number;
  distanceMeters: number;
  heartRate?: number;
  energyKcal: number;
  lapCount: number;
  stepLabel?: string;
  stepRemaining?: number;
  nextLabel?: string;
  /** Epoch ms on the watch when it was sent. */
  sentAt: number;
  /** The phone's `runStart` request this run began from; absent for a run started on the wrist. */
  requestId?: string;
  /** This run's switches; absent from an older watch build. */
  autoPause?: boolean;
  voiceCues?: boolean;
  /** Whether a pace or heart-rate range is being watched; absent from an older watch build. */
  paceAlert?: boolean;
  heartRateAlert?: boolean;
}

/** One step of a guided walk or run the phone hands the watch. */
export interface WatchRunStartPlanStep {
  label: string;
  seconds: number;
  /** Pace range to hold in this step, seconds per km; both or neither. */
  paceMin?: number;
  paceMax?: number;
  /** Heart-rate range (bpm) to hold in this step; both or neither. */
  hrMin?: number;
  hrMax?: number;
}

/**
 * A saved route for the watch to follow. `points` is flat
 * `[lat, lon, lat, lon, …]` in millionths of a degree (integers keep the
 * property list small: ~20 KB for the 2000-point maximum). `cues` are turn
 * instructions anchored to a point index; the watch words them from `kind`
 * unless `text` is given. See `toWatchRoutePayload` in `src/utils/watchRoute.ts`.
 */
export interface WatchRoutePayload {
  id: string;
  name: string;
  points: number[];
  cues: {
    index: number;
    kind:
      | 'depart'
      | 'straight'
      | 'slight_left'
      | 'left'
      | 'sharp_left'
      | 'slight_right'
      | 'right'
      | 'sharp_right'
      | 'uturn'
      | 'arrive';
    text?: string;
  }[];
}

/**
 * A saved route for the watch's own library (`routeSync`). Same wire shape as
 * the route of a `runStart`; `updatedAt` is the route's `updatedAt` in epoch
 * ms, which the watch uses to keep the newest copy.
 */
export interface WatchRouteSyncPayload {
  route: WatchRoutePayload;
  updatedAt: number;
}

/**
 * The wearer's custom complications (`complicationConfig`): what each one
 * shows and how it looks. Strings other than `name` are wire values; see
 * `src/utils/watchComplications.ts`. `revision` is epoch ms; the watch keeps
 * the newest.
 */
export interface WatchComplicationConfigPayload {
  revision: number;
  /** Refresh the watch's picker and faces even if the list is unchanged. */
  reload?: boolean;
  /**
   * The colour and icon the wearer chose for each built-in complication
   * (`calorieGoal`, `proteinGoal`, `carbsGoal`, `fatGoal`, `water`, `fasting`,
   * `steps`) and for each part of Daily Energy Goal (`energyCalories`,
   * `energyProtein`, `energyCarbs`, `energyFat`, colour only); only the parts
   * they changed. Empty puts them all back.
   */
  builtIns?: { key: string; color?: string; icon?: string }[];
  definitions: {
    id: string;
    name: string;
    source: string;
    format: string;
    gauge: boolean;
    color: string;
    icon: string;
    /** The second and third values, shown with the first. */
    extras: { source: string; format: string; color: string; icon: string }[];
  }[];
}

/**
 * What the watch's route library holds (`routeLibrary`): each stored route
 * with the `updatedAt` it was stored at, the ids it turned away (`full` when
 * the library is at `capacity`, `storage` when the file could not be written)
 * and the cap.
 */
export interface WatchRouteLibraryPayload {
  routes: { id: string; updatedAt: number }[];
  rejected: { id: string; reason: string }[];
  capacity: number;
  /** Epoch ms on the watch when it was sent; a stale queued copy is ignored. */
  sentAt: number;
}

/** Asks the watch to start recording a walk or run itself. */
export interface WatchRunStartPayload {
  requestId: string;
  kind: 'run' | 'walk';
  place: 'indoor' | 'outdoor';
  /** Epoch ms; the watch ignores a request older than two minutes. */
  requestedAt: number;
  /** The Record screen's switches for this run (both or neither). */
  autoPause?: boolean;
  voiceCues?: boolean;
  /** Minutes between spoken check-ins (needs voiceCues); 0 or absent for none. */
  checkInMinutes?: number;
  /** Pace range (seconds per km) to stay inside; both or neither. */
  paceMin?: number;
  paceMax?: number;
  /** Heart-rate range (bpm) to stay inside; both or neither. */
  hrMin?: number;
  hrMax?: number;
  plan?: {
    id: string;
    name: string;
    programId?: string;
    programIndex?: number;
    activity?: string;
    startText?: string;
    doneText?: string;
    steps: WatchRunStartPlanStep[];
  };
  /** An outdoor run only: a saved route to follow. Rides this one request, so it reaches the watch exactly when the run does. */
  route?: WatchRoutePayload;
}

export type WatchRunControlAction =
  | 'pause'
  | 'resume'
  | 'lap'
  | 'finish'
  | 'discard'
  | 'autoPauseOn'
  | 'autoPauseOff'
  | 'voiceCuesOn'
  | 'voiceCuesOff'
  | 'paceAlertOn'
  | 'paceAlertOff'
  | 'heartRateAlertOn'
  | 'heartRateAlertOff';

export interface WatchRunControlPayload {
  runId: string;
  action: WatchRunControlAction;
  /** Unique per tap, so a queued copy delivered twice acts once. */
  controlId: string;
}

/**
 * One nutrient row of the Garmin Goals page. Amounts are whole numbers, and
 * `goal` is left out when the nutrient has none: Connect IQ messages never
 * carry null (`agent-docs/garmin.md`, topic `goals`).
 */
export interface GarminGoalNutrient {
  key: string;
  label: string;
  unit: string;
  consumed: number;
  goal?: number;
  /** consumed / goal, 0...1; 0 without a goal. */
  progress: number;
}

/**
 * The Garmin Goals topic. Values stay in kcal; the watch converts for
 * `energyUnit`. `day` and the figures after it are absent together when the
 * phone cannot vouch for today, and the watch then shows its not-synced state.
 */
export interface GarminGoalsTopic {
  energyUnit: 'kcal' | 'kJ';
  day?: string;
  consumed?: number;
  burned?: number;
  /** Negative when over. */
  remaining?: number;
  progress?: number;
  nutrients?: GarminGoalNutrient[];
}

/** Every topic a Garmin snapshot carries, by topic name. */
export interface GarminSnapshotTopics {
  goals: GarminGoalsTopic;
}

/**
 * What `buildGarminSnapshot` makes of each context push. `services/garminSync`
 * wraps it in `snapshot` messages and works out which topics each watch still
 * needs; the native side only carries the messages.
 */
export interface GarminSnapshotPayload {
  /** Epoch ms of the context push this came from. */
  pushedAt: number;
  /** The phone's day, `YYYY-MM-DD`. */
  today: string;
  /** Active server config id, `''` when none. */
  owner: string;
  topics: GarminSnapshotTopics;
}

/**
 * The `snapshot` message as a Garmin watch receives it (protocol version 1,
 * `agent-docs/garmin.md`), less the `seq` and `origin` the native side adds
 * to every message as it sends it. `topics` holds every topic (the native
 * cache, a resync) or only the ones that watch does not have yet.
 */
export interface GarminSnapshotMessage {
  type: 'snapshot';
  v: 1;
  pushedAt: number;
  today: string;
  owner: string;
  topics: Partial<GarminSnapshotTopics>;
}

/**
 * `accountCleared`: the phone has no account, so the watch deletes every
 * topic and its `meta`. The native side also sends it by itself
 * (`clearGarminAccount`); `services/garminSync` sends it to a watch that asks
 * while there is nothing to give it.
 */
export interface GarminAccountClearedMessage {
  type: 'accountCleared';
  v: 1;
}

/**
 * Every message the phone sends a Garmin watch (`sendGarminMessage`). The
 * native side adds `seq` and `origin` as it hands each one over (a number it
 * raises with every send, and the phone install that numbered it), so the
 * watch can tell a copy it already has, or a late one, from a newer message.
 */
export type GarminPhoneMessage =
  GarminSnapshotMessage | GarminAccountClearedMessage;

/**
 * How one `sendGarminMessage` ended. `tooLarge` means the message was over
 * the native size cap and never reached the Connect IQ SDK; `failed` covers
 * an SDK that is not ready, a timeout and any other SDK failure.
 */
export type GarminSendResult = 'sent' | 'notConnected' | 'tooLarge' | 'failed';

/**
 * Why a Garmin watch needs the latest snapshot in full: it just connected, it
 * asked (`requestContext`, sent when its app starts), or the Connect IQ SDK
 * became ready with it connected.
 */
export type GarminResyncReason = 'connected' | 'requested' | 'ready';

export interface GarminResyncPayload {
  /** Connect IQ device id, as in `GarminDevice.id`. */
  deviceId: string;
  reason: GarminResyncReason;
}

/** One Garmin watch known to Garmin Connect. */
export interface GarminDevice {
  /** Connect IQ device id, as a string. */
  id: string;
  name: string;
  connected: boolean;
  /** Whether the SparkyFitness Connect IQ app is on the watch. */
  app: 'installed' | 'notInstalled' | 'unknown';
}

/**
 * How Garmin Connect hands this app what the watches send
 * (`GarminStatus.delivery`). `binder`: through the Garmin-approved binding
 * service (`registerAppToUseBinderService`), which lets Garmin Connect start
 * this app's process to deliver a message. `broadcast`: the SDK's receiver
 * registered at runtime, which only receives while the process is alive; the
 * native side falls back to it whenever the binder delivery cannot be used
 * (Garmin has not approved it yet, an older Garmin Connect). `simulator`:
 * the development switch is on, so the link talks to the Connect IQ simulator
 * on a computer over ADB (`setGarminSimulator`). `simulatorStopped`: the
 * switch was turned off while the link runs on the simulator's SDK, so
 * nothing is sent to it any more, what it sends is dropped, and once no
 * simulator is connected the link holds its ADB port, which stops the SDK
 * listening (one still connected keeps the port closed until it leaves);
 * turning the switch back on lets go of it. A message already handed to the
 * SDK can still arrive, up to about 13 s later. `none`: the link is not
 * ready, so nothing is delivered.
 */
export type GarminDelivery =
  'binder' | 'broadcast' | 'simulator' | 'simulatorStopped' | 'none';

/** The Garmin link as the native side sees it. */
export interface GarminStatus {
  state: 'unavailable' | 'starting' | 'ready' | 'error';
  /**
   * Code for `error`, never shown raw. Settings → Garmin turns
   * `garminConnectUpgradeNeeded` and `bindTimeout` into their own hint.
   */
  error?: string;
  devices: GarminDevice[];
  /**
   * How watch messages reach this app; `none` while not ready. Optional
   * because native builds from before the binder delivery do not report it,
   * and Settings → Garmin then says nothing about it.
   */
  delivery?: GarminDelivery;
}

/** How a request to open the app on a Garmin watch ended (`openGarminApp`). */
export type GarminOpenAppResult =
  | 'promptShown'
  | 'promptNotShown'
  | 'notInstalled'
  | 'alreadyRunning'
  | 'noDevice'
  | 'failed';

export interface WatchServerSyncedPayload {
  domain: string;
  ownerId?: string;
  entryDate?: string;
  clientId?: string;
  fastStartOutcome?: 'confirmed' | 'terminal' | 'superseded';
  fastId?: string;
  sessionId?: string;
  /** Native durable notice key acknowledged once cache invalidation runs. */
  noticeKey?: string;
}

export type WatchConnectivityEvents = {
  onReachabilityChange: (payload: { isReachable: boolean }) => void;
  onWatchServerSynced: (payload: WatchServerSyncedPayload) => void;
  onCheckIn: (payload: WatchCheckInPayload) => void;
  /**
   * A watch asked for a fresh context push. `source` is `'garmin'` for a
   * Garmin watch's request, which only the check-in bridge answers; absent
   * for an Apple Watch or Wear OS one.
   */
  onContextRequest: (payload?: { source?: 'garmin' }) => void;
  onWaterIntake: (payload: WatchWaterIntakePayload) => void;
  onWaterDelete: (payload: WatchWaterDeletePayload) => void;
  onWaterTapCancel: (payload: WatchWaterTapCancelPayload) => void;
  onMedicationTaken: (payload: WatchMedicationTakenPayload) => void;
  onSetCompleted: (payload: WatchSetCompletedPayload) => void;
  onSetUncompleted: (payload: WatchSetUncompletedPayload) => void;
  onRestChanged: (payload: WatchRestChangedPayload) => void;
  onSetTimerStarted: (payload: WatchSetTimerStartedPayload) => void;
  onSetTimerStopped: (payload: WatchSetTimerStoppedPayload) => void;
  onHeartRateBatch: (payload: WatchHeartRateBatchPayload) => void;
  onLiveHeartRate: (payload: WatchLiveHeartRatePayload) => void;
  onWorkoutStop: (payload: WatchWorkoutStopPayload) => void;
  onWorkoutEffort: (payload: WatchWorkoutEffortPayload) => void;
  onWorkoutDiscard: (payload: WatchWorkoutDiscardPayload) => void;
  onWorkoutStartRequested: (payload: WatchWorkoutStartRequestedPayload) => void;
  onWorkoutEdit: (payload: WatchWorkoutEditPayload) => void;
  onPresetUpdateAnswer: (payload: WatchPresetUpdateAnswerPayload) => void;
  onRecordingControl: (payload: WatchRecordingControlPayload) => void;
  onRecordingHeartRate: (payload: WatchRecordingHeartRatePayload) => void;
  onFastStartRequested: (payload: WatchFastStartRequestPayload) => void;
  onFastEndRequested: (payload: WatchFastEndRequestPayload) => void;
  onRunLive: (payload: WatchRunLivePayload) => void;
  onRunCue: (payload: WatchRunCuePayload) => void;
  onRunFinished: (payload: WatchRunFinishedPayload) => void;
  onRunEffort: (payload: WatchRunEffortPayload) => void;
  onRouteLibrary: (payload: WatchRouteLibraryPayload) => void;
  /** The Garmin link or one of its watches changed. Android only. */
  onGarminStatusChange: (payload: GarminStatus) => void;
  /**
   * A Garmin watch needs the latest snapshot in full. Only sent while JS
   * listens for this event; with no listener (no JS runtime, or nothing
   * subscribed) the native side answers a watch that asked with its cache
   * (`setGarminSnapshotCache`, or `accountCleared` when there is none), and a
   * watch that connects only once JS has listened in this process. Android
   * only.
   */
  onGarminResync: (payload: GarminResyncPayload) => void;
};

declare class WatchConnectivityModuleType extends NativeModule<WatchConnectivityEvents> {
  isSupported(): boolean;
  isReachable(): boolean;
  isPaired(): boolean;
  updateContext(context: WatchContextPayload): Promise<void>;
  sendAck(clientId: string, ok: boolean): Promise<void>;
  /**
   * Android / Wear OS fast-aware acknowledgement carrying the authoritative
   * server fast state alongside the ack so stale replays never clear a newer
   * running fast. Absent on iOS, where callers fall back to `sendAck`.
   */
  sendFastAck?(
    clientId: string,
    ok: boolean,
    fastKnown: boolean,
    fast: WatchContextPayload['fast']
  ): Promise<void>;
  /**
   * Live stats for a phone GPS recording. `durable` queues the message as
   * well (status changes); the periodic distance refresh is reachable-only.
   */
  updateRecordingState(
    state: WatchRecordingStatePayload,
    durable: boolean
  ): Promise<void>;
  startWorkout(plan: WatchWorkoutStartPayload): Promise<boolean | void>;
  /**
   * Transfers one exercise demo picture (a local JPEG, already scaled down) to
   * the watch as a live message with durable queued fallback. `index` 0 is the
   * start position, 1 the end. Supported on iOS and Android (Wear OS).
   */
  sendExerciseImage?(image: {
    key: string;
    index: number;
    uri: string;
  }): Promise<void>;
  /** Starts a walk or run on the watch and opens its app. */
  startRun(request: WatchRunStartPayload): Promise<void>;
  /**
   * Puts a route in the watch's library (queued, delivered once). The watch
   * answers with `onRouteLibrary`, which is how the caller learns it arrived
   * or that the library was full.
   */
  sendRoute(sync: WatchRouteSyncPayload): Promise<void>;
  /** Takes a route out of the watch's library (queued). */
  removeRoute(routeId: string): Promise<void>;
  /**
   * Sends the wearer's custom complications and built-in style overrides to
   * the watch (queued on iOS, DataClient + live message on Android / Wear OS).
   * Only the newest list matters, so a copy still waiting is replaced.
   */
  sendComplicationConfig(config: WatchComplicationConfigPayload): Promise<void>;
  /** Pause, resume, lap, finish or discard for the run on the watch, or a switch change (`autoPauseOn`/`Off`, `voiceCuesOn`/`Off`, `paceAlertOn`/`Off`, `heartRateAlertOn`/`Off`). */
  sendRunControl(control: WatchRunControlPayload): Promise<void>;
  /** Tells the watch the phone is saying cue `id`, so it stays quiet. */
  sendRunCueAck(id: string): Promise<void>;
  /**
   * The live workout's plan again after exercises, supersets or sets changed
   * on the phone mid-workout. The watch swaps it in without restarting,
   * keeping what was logged there. `revision` (JS ms timestamp) only
   * increases; the watch ignores a copy no newer than the last it took.
   */
  updateWorkoutPlan(
    plan: WatchWorkoutStartPayload & { revision: number }
  ): Promise<void>;
  /**
   * Tells the watch the workout it was armed with has ended on the phone, so
   * it stops its HealthKit session and clears the Workout tab. Takes the
   * session id rather than being argument-less so a stop for an already
   * superseded workout can be ignored watch-side. `discarded` tells the watch
   * the workout was thrown away, not finished: it ends the session without
   * saving it to Health and shows no summary.
   */
  stopWorkout(
    sessionId: string,
    stoppedAt: string,
    discarded: boolean
  ): Promise<boolean | void>;
  /**
   * Absolute pause snapshot for the live session. `revision` only increases.
   * `excludedPauseMs` is time already resumed, so a late pause cannot undo it.
   */
  updateIntervalTiming(timing: {
    sessionId: string;
    revision: number;
    paused: boolean;
    pausedAt?: string;
    excludedPauseMs: number;
  }): Promise<void>;
  /**
   * Current targets for every set of the live session, replacing any sent
   * before, plus the sets already logged on the phone. The plan is armed before each exercise's history loads, so a
   * progression bump only reaches the watch through this. `revision` only
   * increases; the watch ignores an older one.
   */
  updateSetTargets(update: {
    sessionId: string;
    /**
     * `armedAt` (epoch ms) of the `startWorkout` this follows. A saved
     * session can be armed again under the same id, and the watch drops an
     * update from an earlier arm.
     */
    armedAt: number;
    revision: number;
    targets: WatchSetTargetPayload[];
    /**
     * Sets logged on the phone. The watch adds these to its own completions
     * (never removes one) and moves past the set on screen if it is listed.
     */
    completedSetIds: string[];
    /**
     * The newest running set timer on the phone: set id to start time
     * (epoch ms). The watch holds one timer, so at most one entry is sent. The
     * watch starts its own hold countdown or stopwatch from that time, so
     * both show the same clock. A timer the phone has stopped is absent.
     */
    setTimers?: Record<string, number>;
    /**
     * Logged sets the phone has flagged as personal records. The watch
     * celebrates one it logged itself, once.
     */
    prSetIds?: string[];
    /**
     * The phone's rest timer. The watch's rest follows it (+15s, pause,
     * Skip), except from an update that does not yet list a set logged on
     * the wrist: that one predates the rest the wrist just started.
     */
    restState: 'resting' | 'paused' | 'ready';
    /** Epoch-ms deadline and length of a running rest; only when resting. */
    restEndsAt?: number;
    restDurationSeconds?: number;
    /** Set and exercise entry that triggered the running rest, for accurate watch rest attribution. */
    restSetId?: string;
    restExerciseEntryId?: string;
  }): Promise<void>;
  /**
   * Heart-rate batches received before JavaScript was listening. Kept until
   * `ackHeartRateBatches` says the phone has stored them. Async so the read
   * is not on the JS thread.
   */
  pendingHeartRateBatches(): Promise<WatchHeartRateBatchPayload[]>;
  ackHeartRateBatches(clientIds: string[]): Promise<void>;
  /** Pending Wear OS direct-sync notices awaiting cache invalidation. */
  pendingDirectSyncNotices?(): Promise<WatchServerSyncedPayload[]>;
  /** Acknowledges a persisted direct-sync notice once caches are invalidated. */
  ackDirectSyncNotice?(noticeKey: string): Promise<void>;
  /** Acknowledges a detached workout event once persisted or applied in JS. */
  ackDetachedWorkoutEvent?(
    type: string,
    ownerId: string,
    dedupeId: string
  ): Promise<void>;
  /**
   * Wrist-only runs received before JavaScript was listening. Kept until
   * `ackWatchRuns` says the phone has stored them.
   */
  pendingWatchRuns(): Promise<WatchRunFinishedPayload[]>;
  /**
   * The newest `routeLibrary` report received this launch, or null. For a
   * report that arrived before `onRouteLibrary` had a listener. iOS only.
   */
  latestRouteLibrary?(): Promise<WatchRouteLibraryPayload | null>;
  ackWatchRuns(clientIds: string[]): Promise<void>;
  /**
   * Server config that owns batches received after this call. Persisted
   * natively, so a batch that arrives on a cold start is stamped before
   * JavaScript runs. An empty id means no config is active, and batches are
   * then not queued.
   */
  setTelemetryOwner(ownerId: string): Promise<void>;
  /**
   * Batches the native queue evicted (over its cap) or refused (no owner, or
   * malformed) since the last call. Resets to zero.
   */
  takeDroppedHeartRateBatchCount(): Promise<number>;
  setServerCredentials?(
    baseUrl: string,
    headers: Record<string, string>,
    expectedOwnerId?: string
  ): Promise<void>;
  /**
   * Leaves the Garmin watches as they are: a failed read of the active server
   * also lands here, and an account change empties them through
   * `clearGarminAccount`.
   */
  clearServerCredentials?(): Promise<void>;
  /**
   * Garmin Connect is installed, so a Garmin watch can be reached, or the
   * development simulator switch is on (`isGarminSimulator`). Garmin
   * (Connect IQ) is a second transport beside Wear OS; Android only. Checked
   * again on every call. Whether this install uses Garmin at all is
   * `isGarminWatchEnabled()` (`src/constants/garmin.ts`).
   */
  isGarminAvailable?(): boolean;
  /**
   * The development switch in Settings → Garmin: the Garmin link talks to the
   * Connect IQ simulator on a computer over ADB instead of watches through
   * Garmin Connect. Always false in a build that is not debuggable. Android
   * only.
   */
  isGarminSimulator?(): boolean;
  /**
   * Sets that switch and resolves with the status, like `startGarmin()`, or
   * rejects when it could not be stored (the switch is then as it was). A
   * link already started through Garmin Connect moves to the simulator only
   * when the app process starts again (the SDK cannot close its ADB
   * connection); one already on the simulator stops sending to it at once
   * when the switch goes off (`simulatorStopped`) and talks to it again when
   * it comes back on; one not started yet in this process starts in the new
   * mode. The simulator then needs `adb forward tcp:7381 tcp:7381` and
   * Connection → Start. Android only.
   */
  setGarminSimulator?(on: boolean): Promise<GarminStatus>;
  /**
   * Starts the Garmin link if Garmin Connect is installed and resolves with
   * the current status. Idempotent, and checks the install again on each
   * call, so Garmin Connect installed later is picked up. Nothing Garmin runs
   * natively before this is first called: `garminStatus()` reads
   * `unavailable`, and sends and open requests resolve `failed`. It also
   * remembers natively that the link is on, so a later process can start it
   * before any JS runs (Garmin Connect may start the process through the
   * binder service to deliver a watch message); `stopGarmin()` forgets that.
   */
  startGarmin?(): Promise<GarminStatus>;
  /**
   * Turns the Garmin link off and forgets that `startGarmin()` turned it on,
   * so the next process does not start it natively. Called at startup where
   * this install does not use Garmin (`isGarminWatchEnabled()` is false), so
   * a flag left by a development build cannot keep the Connect IQ SDK
   * running in a release install. Android only; absent on older builds.
   */
  stopGarmin?(): Promise<void>;
  /**
   * The Garmin link and its watches; `onGarminStatusChange` follows it. Also
   * reads the watches from Garmin Connect again (throttled natively). Starts
   * nothing.
   */
  garminStatus?(): Promise<GarminStatus>;
  /**
   * The Garmin side of an account change: deletes the native snapshot cache,
   * answers every queued send `failed`, and sends `accountCleared` to every
   * connected watch so it drops the figures it shows. Rejects when the stored
   * snapshot could not be deleted; the watches are emptied all the same.
   */
  clearGarminAccount?(): Promise<void>;
  /**
   * The full `snapshot` message last stored with `setGarminSnapshotCache`,
   * as stored, or null when nothing is stored for the account the native side
   * has recorded (another owner's copy, left by a delete that failed, reads
   * as null). Rejects when the stored copy cannot be used (unreadable, or
   * written under credentials recorded since), so that is never taken for a
   * signed-out phone. Lets a JS runtime that has not published yet answer a
   * watch with the same message the native side would replay; record the
   * signed-in account first (`recordSignedInWatchAccount`).
   */
  getGarminSnapshotCache?(): Promise<GarminSnapshotMessage | null>;
  /**
   * Whether a message fits Connect IQ's size cap as the link would send it
   * (the native estimate, with room for `seq` and `origin`), so the snapshot
   * JS caches for the native replay is one the link can send. Android only;
   * absent on older builds.
   */
  garminMessageFits?(message: GarminPhoneMessage): boolean;
  /**
   * Sends one message to one Garmin watch, as given (values converted for
   * Connect IQ; the only keys added are `seq` and `origin`, which number
   * every send). Sends go out one at a time across
   * all watches. What each watch gets, and when, is decided in TypeScript
   * (`services/garminSync`), so a future iOS transport can share it.
   */
  sendGarminMessage?(
    deviceId: string,
    message: GarminPhoneMessage
  ): Promise<GarminSendResult>;
  /**
   * Keeps the latest full `snapshot` message natively, for the native side to
   * replay while nothing listens to `onGarminResync` (no JS runtime, or no
   * listener mounted): to a watch that asks, and to one that connects once JS
   * has listened in this process. A copy another install wrote (Android's
   * backup or device transfer) reads as empty. Null deletes
   * it. Stored as given; never built or edited natively.
   */
  setGarminSnapshotCache?(message: GarminSnapshotMessage | null): Promise<void>;
  /**
   * Shows Garmin's "open app" prompt on that watch. Resolves with one of the
   * `GarminOpenAppResult` values; typed as a string because a newer native
   * side may add one.
   */
  openGarminApp?(deviceId: string): Promise<string>;
}

const WatchConnectivityModule: WatchConnectivityModuleType | null =
  Platform.OS === 'ios' || Platform.OS === 'android'
    ? requireOptionalNativeModule<WatchConnectivityModuleType>(
        'WatchConnectivity'
      )
    : null;

export default WatchConnectivityModule;
