import Foundation

/// One set the phone expects for an exercise, as planned before the workout
/// started — target reps/weight, not what actually gets logged. The watch
/// shows these as the starting values in its editable fields, the same
/// "assumed values" pattern the phone's own active-workout screen uses.
struct PlannedSet: Codable, Equatable, Identifiable {
    /// The server-assigned exercise_entry_sets id, stringified — this is
    /// exactly `WorkoutStep.setId` on the phone (`activeWorkoutStore.ts`), so
    /// echoing it back in `setCompleted` lets the phone call its own
    /// `completeSet(setId)` unchanged.
    let setId: String
    let targetReps: Double?
    /// Always kg, like every other weight value this app moves between watch
    /// and phone — display converts via `CheckInStore`'s `effectiveWeightUnit`.
    let targetWeightKg: Double?
    /// Rest *before* this set, in seconds — the phone's own
    /// `WorkoutStep.restSec` (activeWorkoutStore.ts), carried over verbatim.
    /// The rest started by logging a set is `RestRule.restAfter`, not this.
    let restSeconds: Int
    /// This set's own rest, which the phone runs after logging it. Nil from a
    /// phone that predates it. See `RestRule`.
    var restAfterSeconds: Int? = nil
    /// `normal`, `warmup`, `drop`… straight from `exercise_entry_sets.set_type`.
    /// Drives the label above the values ("Warmup 1/2" rather than "Set 1/2");
    /// nil or an unrecognised value just reads as a normal set.
    let setType: String?
    /// Hold length in seconds. Nil on a reps set. The watch counts this down
    /// instead of offering a reps box.
    var targetDurationSec: Int? = nil
    /// Last session's time for this set, shown in gray on an idle stopwatch.
    var previousDurationSec: Int? = nil
    /// A duration exercise. With no `targetDurationSec` the watch shows a
    /// stopwatch instead of a reps box. Nil from a phone that predates it.
    var timed: Bool? = nil
    /// A weighted carry: weight and distance, no reps. The watch shows a
    /// distance box (metres) in place of the reps box.
    var carry: Bool? = nil
    /// Planned carry distance in km.
    var targetDistanceKm: Double? = nil
    /// A loaded hold: the weight box stays beside the timer even when no
    /// weight is planned yet.
    var weighted: Bool? = nil
    /// `left` or `right` for a single-arm / single-leg set; nil means both
    /// sides together. Optional so an older phone, or a snapshot saved before
    /// this existed, still decodes.
    var side: String? = nil
    /// The set id of the other side of this set's pair, when this is the first
    /// side. `RestRule` skips the rest only when the watch moves on to it.
    var sideSwitchSetId: String? = nil

    var id: String { setId }
}

/// One exercise in the started plan, with its own sets in order.
struct PlannedExercise: Codable, Equatable, Identifiable {
    /// The exercise_entries id — what a `heartRateBatch` for this exercise
    /// names, so the phone can attach the series to the right entry.
    let exerciseEntryId: String
    let name: String
    /// Index of the valid superset run, shared with its partners. Nil when
    /// this exercise is on its own. The phone only sets it for an adjacent
    /// run of two or more, so the watch does not repeat that rule.
    let supersetRun: Int?
    /// A bodyweight exercise: its weight is a signed change to body weight
    /// (+ added, − assisted). Optional so a snapshot saved before this existed
    /// still decodes, and an older phone that never sends it reads as false.
    var bodyweight: Bool? = nil
    /// The exercise's equipment ("Barbell"), for the line under its name on the
    /// new workout view. Nil until the phone sends it; the line then shows the
    /// set's label instead.
    var equipment: String? = nil
    /// The bar and plates the wearer owns, for the Plates tile on More. Sent
    /// only for an exercise loaded on a bar; nil from an older phone.
    var plates: WatchPlateConfig? = nil
    /// Key of the exercise's demo pictures (`ExerciseDemoFiles`) and how many
    /// the phone sends (1 or 2: start and end). The pictures arrive as queued payloads,
    /// separately from the plan; nil from an older phone or an exercise with none.
    var imageKey: String? = nil
    var imageCount: Int? = nil
    /// Primary muscle ("Chest"), for the line under the name on the demo page.
    var muscle: String? = nil
    /// A one-sided exercise, or one with a set already marked left or right.
    /// Only then does the set options page offer Side and Add Other Side.
    /// Optional so an older phone, or a saved snapshot, still decodes.
    var perSide: Bool? = nil
    /// The wrist may offer a rep count for this exercise. Sent only while the
    /// wearer has rep counting on; nil from an older phone.
    var countReps: Bool? = nil
    let sets: [PlannedSet]

    var id: String { exerciseEntryId }
}

/// The workout the phone armed the watch with. Sent once, in full, at the
/// start of the session. Its set targets are the values known at that moment;
/// later `setTargets` messages replace them (see
/// `WorkoutSessionStore.targetOverrides`) without re-sending the plan.
struct ActiveWorkoutPlan: Codable, Equatable {
    /// The live-workout session id (`activeWorkoutStore.sessionId` on the
    /// phone) — every message about this workout carries it, so the phone
    /// can ignore a stale message from a session it has already cleared.
    let sessionId: String
    let workoutName: String
    let exercises: [PlannedExercise]
    /// Phone cursor order (set ids), including interleaved supersets. Empty
    /// means "flatten each exercise in library order", the pre-setOrder shape.
    let setOrder: [String]
    /// `standard` or nil for an ordinary set workout. `amrap`, `emom`,
    /// `tabata`, or `for_time` when the phone started an interval session.
    let workoutFormat: String?
    /// Cap for the interval, in seconds. Nil when the format has none.
    let timeCapSeconds: Int?
    /// When the phone started the session. Used only when `capEndsAt` is absent.
    let startedAt: Date?
    /// When this arm was sent. A later arm of the same session id is a new
    /// workout; a start at or before the stop is a queued duplicate.
    let armedAt: Date?
    /// When the cap reaches 0:00, already past the phone's countdown.
    /// Pauses add to this instead of being subtracted from `startedAt`.
    let capEndsAt: Date?
    /// Set while the phone interval is paused. The caption freezes here.
    let pausedAt: Date?
    /// Seconds already paused and then resumed. Not counted against the cap.
    let excludedPauseSeconds: Int?
    /// Phone's pause/resume counter. A lower number is an older message.
    let intervalRevision: Int?
    /// The workout was started from a saved one, so Finish asks whether to
    /// update it when the exercises or sets changed. Nil from an older phone.
    let fromPreset: Bool?
    /// Timed part by part: each set is one part, with no rest between. Nil
    /// from an older phone.
    let splitClock: Bool?
    /// When the race clock started: after the countdown, so later than
    /// startedAt. Nil from an older phone.
    let splitStartedAt: Date?

    init(
        sessionId: String,
        workoutName: String,
        exercises: [PlannedExercise],
        setOrder: [String] = [],
        workoutFormat: String? = nil,
        timeCapSeconds: Int? = nil,
        startedAt: Date? = nil,
        armedAt: Date? = nil,
        capEndsAt: Date? = nil,
        pausedAt: Date? = nil,
        excludedPauseSeconds: Int? = nil,
        intervalRevision: Int? = nil,
        fromPreset: Bool? = nil,
        splitClock: Bool? = nil,
        splitStartedAt: Date? = nil
    ) {
        self.sessionId = sessionId
        self.workoutName = workoutName
        self.exercises = exercises
        self.setOrder = setOrder
        self.workoutFormat = workoutFormat
        self.timeCapSeconds = timeCapSeconds
        self.startedAt = startedAt
        self.armedAt = armedAt
        self.capEndsAt = capEndsAt
        self.pausedAt = pausedAt
        self.excludedPauseSeconds = excludedPauseSeconds
        self.intervalRevision = intervalRevision
        self.fromPreset = fromPreset
        self.splitClock = splitClock
        self.splitStartedAt = splitStartedAt
    }
}

extension ActiveWorkoutPlan {
    /// Entry id to the other member names. A run of one is not a superset,
    /// even if the phone sent an index for it.
    func supersetPartners() -> [String: String] {
        var grouped: [Int: [PlannedExercise]] = [:]
        for exercise in exercises {
            guard let run = exercise.supersetRun else { continue }
            grouped[run, default: []].append(exercise)
        }
        var partners: [String: String] = [:]
        for members in grouped.values where members.count >= 2 {
            for member in members {
                let others = members
                    .filter { $0.exerciseEntryId != member.exerciseEntryId }
                    .map(\.name)
                if !others.isEmpty {
                    partners[member.exerciseEntryId] = others.joined(separator: ", ")
                }
            }
        }
        return partners
    }
}

/// One set of one exercise, as a position in the workout's flat running order.
///
/// The watch shows a single set at a time and pages through them, so it walks
/// a flattened sequence rather than a list of exercises — the same shape the
/// phone's `buildStepsFromSession` produces, which is what keeps the two
/// cursors talking about the same thing.
struct WorkoutStep: Identifiable, Equatable {
    let exerciseEntryId: String
    let exerciseName: String
    /// Named `plannedSet` rather than `set`: inside a computed property's
    /// braces Swift reads a leading `set` as the start of a setter clause, so
    /// `var id: String { set.setId }` fails to parse.
    let plannedSet: PlannedSet
    /// 1-based position of this set within its own exercise, and how many
    /// that exercise has — the "1/2" in "Warmup 1/2".
    let setNumber: Int
    let setCount: Int
    /// The other exercises in this set's superset, for the one-line caption.
    /// Nil when the set is not part of a superset.
    let supersetWith: String?
    /// Same index as `PlannedExercise.supersetRun`. Nil when this set is not
    /// in a superset, so the caption and its colour share one source.
    let supersetRun: Int?
    /// `PlannedExercise.equipment`.
    var equipment: String? = nil
    /// `PlannedExercise.plates`.
    var plates: WatchPlateConfig? = nil

    var id: String { plannedSet.setId }

    /// "Warmup 1/2" / "Set 2/3" — what sits under the exercise name, with
    /// " · L" or " · R" for a set done on one side.
    var label: String {
        "\(typeLabel)\(sideSuffix)"
    }

    /// " · L" / " · R" for a one-sided set, empty for both sides.
    var sideSuffix: String {
        switch plannedSet.side?.lowercased() {
        case "left":
            return String(localized: "watch.workout.setLabel.sideLeftSuffix", defaultValue: " · L")
        case "right":
            return String(localized: "watch.workout.setLabel.sideRightSuffix", defaultValue: " · R")
        default:
            return ""
        }
    }

    private var typeLabel: String {
        switch plannedSet.setType?.lowercased() {
        case "warmup":
            return String(localized: "watch.workout.setLabel.warmup", defaultValue: "Warmup \(setNumber)/\(setCount)")
        case "drop":
            return String(localized: "watch.workout.setLabel.drop", defaultValue: "Drop \(setNumber)/\(setCount)")
        case "failure":
            return String(localized: "watch.workout.setLabel.failure", defaultValue: "Failure \(setNumber)/\(setCount)")
        default:
            return String(localized: "watch.workout.setLabel.set", defaultValue: "Set \(setNumber)/\(setCount)")
        }
    }
}

/// Totals shown on the watch once a workout is finished.
struct WorkoutSummary: Equatable {
    let durationSeconds: Int
    let setsCompleted: Int
    let volumeKg: Double
    let averageBpm: Double?
    let maxBpm: Double?
    let activeEnergyKcal: Double?
    /// The workout it describes, so a question the phone asks about it can be
    /// matched to this summary and not to a later one.
    var sessionId: String? = nil
    /// The saved workout's name when this one changed from it and the summary
    /// is to ask whether to update it. Nil otherwise.
    var changedPresetName: String? = nil
}

/// A change the wearer makes to the running workout from the wrist. The phone
/// owns the workout, so each one is a request it applies and answers with the
/// updated plan.
enum WorkoutEditAction: Equatable {
    case addSet(exerciseEntryId: String)
    case deleteSet(setId: String)
    case setSetType(setId: String, type: String)
    /// `side` is `left`, `right` or `both`.
    case setSetSide(setId: String, side: String)
    /// Copy a set for the opposite side, right after it.
    case addOtherSide(setId: String)
    case addExercise(exerciseId: String)
    case deleteExercise(exerciseEntryId: String)
    /// Moves an upcoming exercise in front of the current one and starts it.
    /// `anchorEntryId` is the exercise the watch is on, so the phone moves it
    /// in front of that one even if its own cursor is elsewhere.
    case doExerciseNow(exerciseEntryId: String, anchorEntryId: String)
}

/// What the wearer actually did for a set, once they have adjusted the
/// targets. Absent fields mean "unchanged from target" — the watch only
/// records an override when a value is edited.
struct SetValues: Codable, Equatable {
    var weightKg: Double?
    var reps: Double?
    /// Hold length from a later `setTargets` update, in seconds. Nil leaves
    /// the plan's `targetDurationSec`.
    var durationSec: Int? = nil
    /// Last session's time from a `setTargets` update, in seconds.
    var previousDurationSec: Int? = nil
    /// A carry's distance in km. Nil leaves the plan's value.
    var distanceKm: Double? = nil
    /// False when the phone filled `reps` in from history. Nil from an older phone.
    var repsTyped: Bool? = nil
}

/// The phone's rest timer, as carried by a `setTargets` update.
enum PhoneRest: Codable, Equatable {
    /// Counting down to `endsAt`.
    case resting(endsAt: Date, durationSeconds: Int)
    /// Paused on the phone. The watch freezes its countdown until the phone
    /// resumes (a new `.resting` deadline) or ends it.
    case paused
    /// No rest: skipped, run out, or never started.
    case ready
}

/// One completed set, as reported to the phone. `setId` must be one of the
/// ids `ActiveWorkoutPlan` supplied — the phone looks it up in its own
/// session rather than trusting anything else about it.
///
/// Carries the values too, because the watch is where they were typed: the
/// phone applies them with `updateSetField` before `completeSet`, so a set
/// logged from the wrist records what the wearer actually lifted rather than
/// the plan's guess.
struct CompletedSet: Codable, Equatable {
    /// Generated on the watch so a queued transfer delivered twice can be
    /// recognised and ignored — same role `CheckIn.id` plays for check-ins.
    let clientId: String
    let sessionId: String
    let setId: String
    let weightKg: Double?
    let reps: Double?
    /// Seconds the hold countdown ran. Nil when it was never started.
    var duration: Int? = nil
    /// A carry's distance in km, entered in metres on the watch.
    var distanceKm: Double? = nil
    /// Effort (6 to 10) the wearer picked. Nil when skipped.
    var rpe: Double? = nil
    /// When the wearer tapped the set, not when the phone received it.
    let completedAt: Date
}

/// One heart-rate reading captured during the workout.
struct HeartRateSample: Codable, Equatable {
    /// ISO 8601 instant.
    let t: String
    let bpm: Double
}

/// One zone from a finished HealthKit workout. Codable so a heart-rate batch
/// can carry it; dictionaries of `Any` cannot.
struct AppleZoneReading: Codable, Equatable {
    var index: Int
    var minimumBpm: Double?
    var maximumBpm: Double?
    var seconds: Double

    static func parse(_ rows: [[String: Any]]) -> [AppleZoneReading] {
        rows.compactMap { row in
            guard let seconds = Self.number(row["seconds"]) else { return nil }
            return AppleZoneReading(
                index: Int(Self.number(row["index"]) ?? 0),
                minimumBpm: Self.number(row["minimumBpm"]),
                maximumBpm: Self.number(row["maximumBpm"]),
                seconds: seconds
            )
        }
    }

    func payload() -> [String: Any] {
        var row: [String: Any] = ["index": index, "seconds": seconds]
        if let minimumBpm { row["minimumBpm"] = minimumBpm }
        if let maximumBpm { row["maximumBpm"] = maximumBpm }
        return row
    }

    private static func number(_ value: Any?) -> Double? {
        if let value = value as? Double { return value }
        if let value = value as? Int { return Double(value) }
        if let value = value as? NSNumber { return value.doubleValue }
        return nil
    }
}

/// A batch of heart-rate samples for one exercise, tagged with whichever
/// exercise was showing on screen when they were captured. Batched (rather
/// than one message per sample) to keep the transfer rate sane over a
/// multi-minute set; tagging by exercise here means the phone never has to
/// reconstruct per-exercise windows from timestamps alone.
struct HeartRateBatch: Codable, Equatable {
    /// Generated on the watch so a queued `transferUserInfo` delivered twice
    /// can be recognised and ignored — same role `CompletedSet.clientId`
    /// plays for sets. Without it a redelivery adds the energy delta again.
    let clientId: String
    let sessionId: String
    let exerciseEntryId: String
    let samples: [HeartRateSample]
    /// Active energy burned since the previous batch, in kcal — a DELTA
    /// rather than the running total `WorkoutSessionStore.activeEnergyKcal`
    /// holds. Sending deltas means the phone can attribute each one to
    /// whichever exercise was on screen and still have them sum to the real
    /// workout total; a running total would have to be differenced somewhere,
    /// and doing it here keeps that arithmetic next to the reading.
    let activeEnergyKcal: Double?
    /// Minutes the wearer has spent on this exercise so far, including rest
    /// between its sets. Sent when the exercise is left and again at the end.
    /// Cumulative across return visits. Nil on a batch that is only samples.
    let durationMinutes: Double?
    /// Apple's time-in-zone for the whole workout. Only the batch sent after
    /// HealthKit finishes the workout carries it. Nil on every other batch.
    var appleZones: [AppleZoneReading]? = nil
}

/// The wearer ended the workout on the watch. Carries no data of its own —
/// per-set completions and heart rate already arrived as they happened, so
/// this is purely "stop expecting more" and the signal to flush.
struct WorkoutStopSignal: Codable, Equatable {
    let sessionId: String
}

extension RestStepFacts {
    init(_ step: WorkoutStep) {
        self.init(
            exerciseEntryId: step.exerciseEntryId,
            supersetRun: step.supersetRun,
            setNumber: step.setNumber,
            isDrop: step.plannedSet.setType == "drop",
            ownRestSeconds: step.plannedSet.restAfterSeconds,
            restBeforeSeconds: step.plannedSet.restSeconds,
            setId: step.plannedSet.setId,
            sideSwitchSetId: step.plannedSet.sideSwitchSetId
        )
    }
}
