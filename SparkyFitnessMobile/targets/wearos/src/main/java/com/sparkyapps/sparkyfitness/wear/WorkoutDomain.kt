package com.sparkyapps.sparkyfitness.wear

import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import java.util.UUID
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round
import kotlin.math.roundToInt

/**
 * The bar and plates a person owns, as sent by the phone on a barbell exercise
 * (`WatchPlateConfigPayload` in `modules/watch-connectivity`).
 */
data class WatchPlateConfig(
  /** "kg" or "lbs": the unit of every weight below. A set's weight is stored in kg. */
  val unit: String,
  val barWeight: Double,
  /** Weight of one collar; 0 when collars are off. */
  val collarWeight: Double,
  /** Pairs owned of each plate weight. */
  val plates: List<Plate>
) {
  data class Plate(
    val weight: Double,
    val pairs: Int
  )
}

/**
 * A weight shown or edited on the watch. Set weights travel and are stored in
 * kg (server keeps 2 decimals), so 105 lb arrives as 47.63 kg (105.011 lb).
 * Rounding to 0.1 lb or 0.01 kg matches the phone's `storedWeightInUnit` and
 * ensures the plate calculator solves the exact weight loaded.
 */
object WeightRounding {
  const val KG_PER_LB = 0.45359237

  fun displayed(kg: Double, lbs: Boolean): Double {
    val value = if (lbs) kg / KG_PER_LB else kg
    val factor = if (lbs) 10.0 else 100.0
    return round(value * factor) / factor
  }
}

/** The numbers a wheel offers: [min] to [max] in steps of [step]. */
data class WheelRange(val min: Double, val max: Double, val step: Double) {
  val count: Int = Math.round((max - min) / step).toInt() + 1

  fun valueAt(index: Int): Double = round((min + index * step) * 1_000_000.0) / 1_000_000.0

  /** The option nearest [value], clamped into the range. */
  fun indexOf(value: Double): Int = Math.round((value - min) / step).toInt().coerceIn(0, count - 1)
}

/**
 * A wheel's result: [initialValue] itself until the wheel is turned, even between steps (47.63
 * opens on 47.5), then the option shown.
 */
class WheelPick(private val range: WheelRange, private val initialValue: Double) {
  val initialIndex: Int = range.indexOf(initialValue)
  private var turned = false

  fun onSelected(index: Int) {
    if (index != initialIndex) turned = true
  }

  fun value(selectedIndex: Int): Double =
    if (turned || selectedIndex != initialIndex) range.valueAt(selectedIndex) else initialValue
}

/**
 * The wheel for a set's `weight`, `reps` or `distance` in the display unit, with the Apple Watch
 * crown's steps and limits (`WorkoutView.swift`). Assisted bodyweight goes below zero.
 */
fun setValueWheel(field: String, lbs: Boolean, bodyweight: Boolean): WheelRange = when (field) {
  "weight" -> {
    val cap = if (lbs) 1500.0 else 700.0
    WheelRange(if (bodyweight) -cap else 0.0, cap, 0.5)
  }
  "distance" -> WheelRange(0.0, 5000.0, 5.0)
  else -> WheelRange(0.0, 200.0, 1.0)
}

/** Whether the keypad keeps a typed 0: a carry distance, or a bodyweight set's weight (body weight alone). */
fun setValueAllowsZero(field: String, bodyweight: Boolean): Boolean =
  field == "distance" || (field == "weight" && bodyweight)

/** A set's weight to 0.01 of the display unit: below zero only as a bodyweight set's assistance. */
fun clampSetWeight(value: Double, bodyweight: Boolean): Double =
  ((if (bodyweight) value else max(0.0, value)) * 100.0).roundToInt() / 100.0

/**
 * Bounded-knapsack plate calculator matching `WatchPlates.swift` and
 * `shared/src/utils/plateCalculator.ts`: finds the fewest plates per side
 * (heaviest first) from the owned inventory, or the nearest loadable weights
 * below and above when exact loading is impossible.
 */
object WatchPlates {
  data class Count(
    val weight: Double,
    val count: Int
  )

  data class Load(
    val plates: List<Count>,
    val perSide: Double,
    /** Bar, collars, and both sides, in the config's unit. */
    val total: Double
  )

  sealed class Result {
    data class Exact(val load: Load) : Result()
    data class Inexact(val below: Load?, val above: Load?) : Result()
    data object Invalid : Result()
  }

  private const val SCALE = 1000.0
  private const val NOT_REACHABLE = 0xFFFF
  private const val MAX_SEARCH_CELLS = 4_000_000L
  private const val EXACT_NOISE = 1e-9
  private const val MAX_TARGET_KG = 1000.0
  private const val MAX_CONFIG_WEIGHT = 10_000.0
  private const val MAX_PAIRS = 1000
  private const val MAX_UNITS = Int.MAX_VALUE.toLong()

  fun inUnit(kg: Double, config: WatchPlateConfig): Double =
    WeightRounding.displayed(kg = kg, lbs = config.unit == "lbs")

  fun toKg(value: Double, config: WatchPlateConfig): Double =
    if (config.unit == "lbs") value * WeightRounding.KG_PER_LB else value

  fun calculate(targetKg: Double, config: WatchPlateConfig): Result =
    calculateInternal(target = inUnit(targetKg, config), targetKg = targetKg, config = config)

  private fun calculateInternal(target: Double, targetKg: Double, config: WatchPlateConfig): Result {
    if (!targetKg.isFinite() || targetKg <= 0.0 || targetKg > MAX_TARGET_KG ||
      !target.isFinite() || target <= 0.0 ||
      !config.barWeight.isFinite() || !config.collarWeight.isFinite() ||
      config.barWeight < 0.0 || config.barWeight > MAX_CONFIG_WEIGHT ||
      config.collarWeight < 0.0 || config.collarWeight > MAX_CONFIG_WEIGHT
    ) {
      return Result.Invalid
    }

    val merged = HashMap<Int, Int>()
    for (plate in config.plates) {
      if (!plate.weight.isFinite() || plate.weight <= 0.0 || plate.pairs <= 0) continue
      if (plate.weight > MAX_CONFIG_WEIGHT) return Result.Invalid
      val units = round(plate.weight * SCALE).toInt()
      if (units <= 0) continue
      val clampedPairs = min(plate.pairs, MAX_PAIRS)
      merged[units] = min((merged[units] ?: 0) + clampedPairs, MAX_PAIRS)
    }
    val kinds = merged.entries
      .map { it.key to min(it.value, MAX_PAIRS) }
      .sortedByDescending { it.first }

    val fixed = round(config.barWeight * SCALE) + 2.0 * round(config.collarWeight * SCALE)
    val side = (target * SCALE - fixed) / 2.0
    val step = kinds.fold(0) { acc, (units, _) -> gcd(acc, units) }.let { if (it == 0) 1 else it }

    var maxSide = 0L
    for ((units, pairs) in kinds) {
      val product = units.toLong() * pairs.toLong()
      maxSide += product
      if (maxSide > MAX_UNITS) return Result.Invalid
    }
    val heaviest = kinds.firstOrNull()?.first?.toLong() ?: 0L
    val capLong = min(maxSide, max(0L, ceil(side).toLong()) + heaviest)
    if (capLong < 0L || capLong > MAX_UNITS) return Result.Invalid
    val cellsLong = capLong / step.toLong() + 1L
    val denomCount = max(kinds.size, 1).toLong()
    if (cellsLong <= 0L || cellsLong > Int.MAX_VALUE || cellsLong * denomCount > MAX_SEARCH_CELLS) {
      return Result.Invalid
    }
    val cells = cellsLong.toInt()
    val scaledKinds = kinds.map { (units, pairs) -> (units / step) to pairs }
    val table = fewestPlates(scaledKinds, cells)

    fun reachable(cell: Int): Boolean = cell in 0 until cells && table[0][cell] != NOT_REACHABLE

    fun load(cell: Int): Load {
      val plates = platesFor(cell, scaledKinds, table).map { (u, c) ->
        Count(weight = (u.toLong() * step.toLong()).toDouble() / SCALE, count = c)
      }
      val perSideUnits = (cell.toLong() * step.toLong()).toDouble()
      return Load(
        plates = plates,
        perSide = perSideUnits / SCALE,
        total = (fixed + 2.0 * perSideUnits) / SCALE
      )
    }

    val near = round(side)
    if (abs(side - near) < EXACT_NOISE && near >= 0.0) {
      val nearLong = near.toLong()
      if (nearLong % step.toLong() == 0L) {
        val exactCell = (nearLong / step.toLong()).toInt()
        if (reachable(exactCell)) return Result.Exact(load(exactCell))
      }
    }

    var below: Load? = null
    if (side >= 0.0) {
      var cell = min(floor(side / step.toDouble()).toInt(), cells - 1)
      while (cell >= 0 && !reachable(cell)) cell -= 1
      if (cell >= 0) below = load(cell)
    }

    var above: Load? = null
    var cell = max(ceil(side / step.toDouble()).toInt(), 0)
    while (cell < cells && !reachable(cell)) cell += 1
    if (cell < cells) above = load(cell)

    return Result.Inexact(below = below, above = above)
  }

  /**
   * Nearest loadable total strictly above (`up = true`) or below (`up = false`)
   * [targetKg], returned in kg; null past the lightest or heaviest loadable weight.
   */
  fun nextLoadable(fromKg: Double, up: Boolean, config: WatchPlateConfig): Double? {
    if (!fromKg.isFinite() || fromKg > MAX_TARGET_KG) return null
    val probe = inUnit(fromKg, config) + if (up) 0.0005 else -0.0005
    if (probe <= 0.0) return null
    val res = calculateInternal(target = probe, targetKg = toKg(probe, config), config = config)
    val load = when (res) {
      is Result.Inexact -> if (up) res.above else res.below
      else -> null
    } ?: return null
    return toKg(load.total, config)
  }

  /** "20+10+1.25": each plate on one side, repeated by count. */
  fun summary(plates: List<Count>): String =
    plates.flatMap { count -> List(count.count) { number(count.weight) } }.joinToString("+")

  /** "20 · 10 · 1.25": spaced plate list for the calculator caption. */
  fun captionList(plates: List<Count>): String =
    plates.flatMap { count -> List(count.count) { number(count.weight) } }.joinToString(" · ")

  /** Formats 20, 1.25, 0.5 without trailing zeros. */
  fun number(value: Double): String {
    val text = String.format(java.util.Locale.US, "%.3f", value)
    return text.replace(Regex("\\.?0+$"), "")
  }

  private fun fewestPlates(kinds: List<Pair<Int, Int>>, cells: Int): Array<IntArray> {
    val table = Array(kinds.size + 1) { IntArray(cells) { NOT_REACHABLE } }
    table[kinds.size][0] = 0
    for (i in kinds.size - 1 downTo 0) {
      val (units, pairs) = kinds[i]
      val nextRow = table[i + 1]
      val curRow = table[i]
      for (sum in 0 until cells) {
        var best = NOT_REACHABLE
        for (k in 0..pairs) {
          val from = sum - k * units
          if (from < 0) break
          val rest = nextRow[from]
          if (rest != NOT_REACHABLE && rest + k < best) {
            best = rest + k
          }
        }
        curRow[sum] = best
      }
    }
    return table
  }

  private fun platesFor(
    cell: Int,
    kinds: List<Pair<Int, Int>>,
    table: Array<IntArray>
  ): List<Pair<Int, Int>> {
    val out = mutableListOf<Pair<Int, Int>>()
    var rest = cell
    for (i in kinds.indices) {
      val (units, pairs) = kinds[i]
      val need = table[i][rest]
      var k = min(pairs, if (units > 0) rest / units else 0)
      while (k >= 0) {
        val after = table[i + 1][rest - k * units]
        if (after != NOT_REACHABLE && after + k == need) {
          if (k > 0) out.add(units to k)
          rest -= k * units
          break
        }
        k -= 1
      }
    }
    return out
  }

  private fun gcd(a: Int, b: Int): Int {
    var x = abs(a)
    var y = abs(b)
    while (y != 0) {
      val t = x % y
      x = y
      y = t
    }
    return x
  }
}

/**
 * Facts needed by [RestRule] for one set in the running order.
 */
data class RestStepFacts(
  val exerciseEntryId: String,
  val supersetRun: Int?,
  /** 1-based position within its own exercise. */
  val setNumber: Int,
  val isDrop: Boolean,
  /** The set's own rest (`PlannedSet.restAfterSeconds`); null from an older phone. */
  val ownRestSeconds: Int?,
  /** The phone's rest before this set (`PlannedSet.restSeconds`). */
  val restBeforeSeconds: Int,
  val setId: String = "",
  /** The other side of this set's pair, when it is the first side. */
  val sideSwitchSetId: String? = null
)

/**
 * Mirrors `RestRule.swift` and `restSecBeforeNextSet` in `activeWorkoutStore.ts`:
 * - 0 when the next set is the other side of this set's pair;
 * - 0 when the next set is a drop set;
 * - 0 when the next set is another member of the same superset run in the same round;
 * - otherwise the completed set's own rest (`ownRestSeconds`), falling back to
 *   `next.restBeforeSeconds` when an older phone omitted `restAfterSeconds`.
 */
object RestRule {
  fun restAfter(completed: RestStepFacts, next: RestStepFacts): Int {
    val own = completed.ownRestSeconds ?: return next.restBeforeSeconds
    val partner = completed.sideSwitchSetId
    if (partner != null && partner == next.setId) return 0
    if (next.isDrop) return 0
    val run = next.supersetRun
    if (run != null &&
      completed.supersetRun == run &&
      completed.exerciseEntryId != next.exerciseEntryId &&
      completed.setNumber == next.setNumber
    ) {
      return 0
    }
    return own
  }

  /**
   * The index logging [cursor] moves on to: the first incomplete step after it,
   * else the first incomplete step anywhere other than [cursor]; null when it is
   * the only incomplete step left.
   */
  fun nextIndex(afterLogging: Int, isDone: List<Boolean>): Int? {
    for (i in (afterLogging + 1) until isDone.size) {
      if (!isDone[i]) return i
    }
    for (i in isDone.indices) {
      if (i != afterLogging && !isDone[i]) return i
    }
    return null
  }
}

/**
 * Distinguishes a phone-reported rest that the watch already skipped from a
 * brand-new rest that began after the skip.
 */
object StaleRest {
  fun isStale(endsAtMs: Long, durationSeconds: Int, skippedAtMs: Long?): Boolean {
    val skipped = skippedAtMs ?: return false
    val startedAtMs = endsAtMs - durationSeconds.toLong() * 1000L
    return startedAtMs <= skipped
  }
}

/**
 * Heart rate zone lookup using the 5 ascending bpm floors provided by the phone
 * (`heartRateZoneFloors`). Mirrors `WatchHeartRateZone.swift`.
 */
object WatchHeartRateZone {
  const val COUNT = 5

  /** Matching `HEART_RATE_ZONE_COLORS` in `shared/src/utils/heartRateZones.ts`. */
  val ZONE_COLORS_HEX = longArrayOf(
    0xFF94A3B8L, // Zone 1: slate
    0xFF3B82F6L, // Zone 2: blue
    0xFF22C55EL, // Zone 3: green
    0xFFF59E0BL, // Zone 4: amber
    0xFFEF4444L  // Zone 5: red
  )

  /** Zone 1..5 for [bpm], 0 below zone 1, or null when no valid floors arrived. */
  fun zone(bpm: Double, floors: List<Double>?): Int? {
    if (floors == null || floors.size != COUNT) return null
    var z = 0
    for (i in floors.indices) {
      if (bpm >= floors[i]) z = i + 1
    }
    return z
  }

  /** Validates that floors has 5 positive ascending numbers. */
  fun normalized(raw: List<Double>?): List<Double>? {
    if (raw == null || raw.size != COUNT) return null
    if (raw.any { !it.isFinite() || it <= 0.0 }) return null
    for (i in 0 until COUNT - 1) {
      if (raw[i] > raw[i + 1]) return null
    }
    return raw
  }

  /** Returns the ARGB hex color for [bpm], or [defaultHex] if no zones exist. */
  fun colorHex(bpm: Double?, floors: List<Double>?, defaultHex: Long = 0xFFED5E63L): Long {
    if (bpm == null) return defaultHex
    val z = zone(bpm, floors) ?: return defaultHex
    return ZONE_COLORS_HEX[max(z, 1) - 1]
  }
}

/**
 * Logged sets in the order they were completed, for stepping through
 * Edit Previous Set with ‹ and ›. Mirrors `LoggedSetOrder.swift`.
 */
object LoggedSetOrder {
  fun synced(order: List<String>, completed: Set<String>, planOrder: List<String>): List<String> {
    val result = order.filter { completed.contains(it) }.toMutableList()
    val known = result.toHashSet()
    for (id in planOrder) {
      if (completed.contains(id) && known.add(id)) {
        result.add(id)
      }
    }
    return result
  }

  fun older(than: Int): Int? = if (than > 0) than - 1 else null

  sealed class Newer {
    data class SetIndex(val index: Int) : Newer()
    data object Current : Newer()
  }

  fun newer(than: Int, count: Int): Newer =
    if (than + 1 < count) Newer.SetIndex(than + 1) else Newer.Current
}

/**
 * Naming and LRU pruning rules for exercise demo pictures sent by the phone.
 * Mirrors `ExerciseDemoFiles.swift`.
 */
object ExerciseDemoFiles {
  const val FILE_LIMIT = 80
  const val MAX_INDEX = 1

  fun safeKey(key: String): String? {
    val cleaned = buildString(key.length) {
      for (ch in key) {
        if (ch in 'a'..'z' || ch in 'A'..'Z' || ch in '0'..'9' || ch == '-' || ch == '_') {
          append(ch)
        } else {
          append('_')
        }
      }
    }
    return if (cleaned.isEmpty() || cleaned.length > 80) null else cleaned
  }

  fun fileName(key: String, index: Int): String? {
    if (index !in 0..MAX_INDEX) return null
    val safe = safeKey(key) ?: return null
    return "$safe-$index.jpg"
  }

  fun keyOfFileName(name: String): String? {
    if (!name.endsWith(".jpg")) return null
    val dash = name.lastIndexOf('-')
    if (dash <= 0) return null
    return name.substring(0, dash)
  }

  fun filesToDelete(
    files: List<Pair<String, Long>>,
    keepingKeys: Set<String>,
    limit: Int = FILE_LIMIT
  ): List<String> {
    val kept = keepingKeys.mapNotNull { safeKey(it) }.toSet()
    val overflow = files.size - limit
    if (overflow <= 0) return emptyList()
    return files
      .filter { (name, _) ->
        val k = keyOfFileName(name)
        k == null || !kept.contains(k)
      }
      .sortedBy { it.second }
      .take(overflow)
      .map { it.first }
  }
}

/**
 * Four workout effort bands (1-3 Easy, 4-6 Moderate, 7-8 Hard, 9-10 All Out).
 */
enum class EffortBand(val colorHex: Long) {
  EASY(0xFF3CC8B4L),
  MODERATE(0xFFE9C04AL),
  HARD(0xFFFF8A3DL),
  ALL_OUT(0xFFFF5A4EL);

  companion object {
    fun fromScore(score: Double): EffortBand = when {
      score < 3.5 -> EASY
      score < 6.75 -> MODERATE
      score < 8.75 -> HARD
      else -> ALL_OUT
    }
  }
}

/**
 * Pure set-completion reconciliation between phone snapshots and in-flight
 * wrist logs/unlogs so an older phone removal never discards a newer
 * unconfirmed wrist log.
 */
object SetCompletionSync {
  data class State(
    val completed: Set<String>,
    val phoneConfirmed: Set<String>,
    val wristLogged: Set<String>,
    val pendingUnlogs: Set<String>
  )

  fun reconcile(
    phoneDone: Set<String>,
    prevPhoneConfirmed: Set<String>,
    prevWristLogged: Set<String>,
    prevPendingUnlogs: Set<String>
  ): State {
    val nextPhoneConfirmed = (prevPhoneConfirmed + phoneDone).toMutableSet()
    val nextPendingUnlogs = prevPendingUnlogs.filter { phoneDone.contains(it) }.toSet()
    val droppedByPhone = nextPhoneConfirmed.filter { !phoneDone.contains(it) }.toSet()
    nextPhoneConfirmed.removeAll(droppedByPhone)
    val nextWristLogged = prevWristLogged.filter { !phoneDone.contains(it) }.toSet()

    val mergedDone = HashSet<String>()
    mergedDone.addAll(phoneDone)
    mergedDone.addAll(nextWristLogged)
    mergedDone.removeAll(nextPendingUnlogs)
    // Preserve any newly re-logged wrist IDs even when the phone is still acknowledging an earlier undo.
    mergedDone.removeAll(droppedByPhone - nextWristLogged)

    return State(
      completed = mergedDone,
      phoneConfirmed = nextPhoneConfirmed,
      wristLogged = nextWristLogged,
      pendingUnlogs = nextPendingUnlogs
    )
  }
}

/**
 * Decision rule for a phone-sent `workoutStop` message arriving on the watch.
 *
 * Ignores stops for non-matching sessions or sessions already showing the
 * finish summary / preset-update prompt (e.g. a phone echo after a watch
 * finish) so the summary, effort prompt, and preset card are never wiped.
 */
object RemoteWorkoutStop {
  enum class Action { IGNORE, FINISH, DISCARD }

  fun decide(
    activeSessionId: String?,
    incomingSessionId: String,
    isWorkoutActive: Boolean,
    discarded: Boolean
  ): Action {
    if (activeSessionId == null) return Action.IGNORE
    if (incomingSessionId.isNotEmpty() && activeSessionId != incomingSessionId) return Action.IGNORE
    if (!isWorkoutActive) return Action.IGNORE
    return if (discarded) Action.DISCARD else Action.FINISH
  }
}

/**
 * Builds and validates request bodies for `POST /api/exercise-entries/:id/watch-telemetry`,
 * matching `attachExerciseEntryWatchTelemetryRequestSchema` (`hrSamples`: 2..10,000,
 * `activeEnergyKcal` >= 0, `durationMinutes` >= 0).
 */
object WatchTelemetryPayloadBuilder {
  const val MAX_HR_SAMPLES = 10_000
  const val MIN_HR_SAMPLES = 2
  private val UUID_REGEX =
    Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")

  fun isValidUuid(value: String?): Boolean =
    !value.isNullOrBlank() && UUID_REGEX.matches(value.trim())

  fun buildRequestBody(
    samples: List<HeartRateSample>,
    activeEnergyKcal: Double?,
    durationMinutes: Double?
  ): JSONObject? {
    val body = JSONObject()
    val seenTimestamps = HashSet<String>()
    val validSamples = ArrayList<HeartRateSample>()
    for (sample in samples) {
      if (validSamples.size >= MAX_HR_SAMPLES) break
      val ts = sample.t.trim()
      if (ts.isEmpty() || !sample.bpm.isFinite() || sample.bpm <= 0.0 || sample.bpm >= 300.0) {
        continue
      }
      if (seenTimestamps.add(ts)) {
        validSamples.add(HeartRateSample(t = ts, bpm = sample.bpm))
      }
    }
    if (validSamples.size >= MIN_HR_SAMPLES) {
      val arr = JSONArray()
      for (s in validSamples) {
        arr.put(JSONObject().put("t", s.t).put("bpm", s.bpm))
      }
      body.put("hrSamples", arr)
    }
    if (activeEnergyKcal != null && activeEnergyKcal.isFinite() && activeEnergyKcal > 0.0) {
      body.put("activeEnergyKcal", round(activeEnergyKcal * 100.0) / 100.0)
    }
    if (durationMinutes != null && durationMinutes.isFinite() && durationMinutes > 0.0) {
      body.put("durationMinutes", round(durationMinutes * 100.0) / 100.0)
    }
    return if (body.length() > 0) body else null
  }
}

/**
 * Translates a wall-clock pause timestamp (e.g. `plan.pausedAtMs` from the phone) into the
 * monotonic `elapsedRealtime()` clock domain at the boundary when the pause is observed, clamped
 * so wall-clock skew cannot move the cutoff into the future or below zero.
 */
internal fun wallTimeToMonotonicCutoff(
  wallPausedAtMs: Long,
  wallNowMs: Long,
  monoNowMs: Long
): Long {
  val elapsedSincePauseMs = (wallNowMs - wallPausedAtMs).coerceAtLeast(0L)
  return (monoNowMs - elapsedSincePauseMs).coerceAtLeast(0L)
}

internal data class PauseCutoffResolution(
  val monotonicCutoffMs: Long,
  val shouldLatch: Boolean
)

/**
 * Translates a wall-clock pause timestamp into the monotonic clock domain while guarding
 * against wall-clock NTP/timezone jumps since the workout started.
 *
 * When `abs((wallNowMs - monoNowMs) - sessionWallMinusMonoMs) <= driftToleranceMs`, translates
 * via [wallTimeToMonotonicCutoff] (clamped to `>= sessionStartMonoMs`) and marks `shouldLatch = true`.
 * When a wall-clock jump exceeds [driftToleranceMs], falls back conservatively to [monoNowMs]
 * without trimming known active time or latching an uncertain cutoff (`shouldLatch = false`).
 */
internal fun resolveMonotonicPauseCutoff(
  wallPausedAtMs: Long,
  wallNowMs: Long,
  monoNowMs: Long,
  sessionWallMinusMonoMs: Long?,
  sessionStartMonoMs: Long,
  driftToleranceMs: Long = 5_000L
): PauseCutoffResolution {
  val safeFloorMs = sessionStartMonoMs.coerceAtLeast(0L)
  if (sessionWallMinusMonoMs != null) {
    val currentOffset = wallNowMs - monoNowMs
    val drift = abs(currentOffset - sessionWallMinusMonoMs)
    if (drift > driftToleranceMs) {
      return PauseCutoffResolution(
        monotonicCutoffMs = monoNowMs.coerceAtLeast(safeFloorMs),
        shouldLatch = false
      )
    }
  }
  val translated = wallTimeToMonotonicCutoff(
    wallPausedAtMs = wallPausedAtMs,
    wallNowMs = wallNowMs,
    monoNowMs = monoNowMs
  ).coerceAtLeast(safeFloorMs)
  return PauseCutoffResolution(
    monotonicCutoffMs = translated,
    shouldLatch = true
  )
}

/**
 * Resolves which exercise owns active heart-rate, calorie, and elapsed-duration telemetry.
 * While resting after a completed set, telemetry remains attributed to the completed set's
 * exercise until rest ends or is skipped and the next exercise's active interval begins.
 */
internal fun resolveActiveTelemetryExerciseEntryId(
  isResting: Boolean,
  restExerciseEntryId: String?,
  currentStepExerciseEntryId: String?,
  lastLoggedExerciseEntryId: String?,
  fallbackExerciseEntryId: String?
): String? {
  if (isResting && !restExerciseEntryId.isNullOrBlank()) {
    return restExerciseEntryId
  }
  return currentStepExerciseEntryId ?: lastLoggedExerciseEntryId ?: fallbackExerciseEntryId
}

/**
 * Resolves which exercise should own rest-period telemetry when a validated [PhoneRest.Resting]
 * arrives from the phone:
 * - An explicit phone-completed exercise (from this update or a prior completion-only update)
 *   always takes ownership and overrides any earlier rest owner.
 * - Otherwise, if an active rest is already running with the same inferred start timestamp
 *   (within [sameRestToleranceMs]), preserve its current owner (e.g. phone `+15s` rest extension).
 * - Otherwise (a genuinely new rest with no explicit phone-completed exercise), attribute to the
 *   most recently logged exercise, falling back to the prior owner or current displayed step.
 */
internal data class PhoneRestCompletedAttribution(
  val exerciseEntryId: String?,
  val setId: String?,
  val fromExplicitRest: Boolean
)

/**
 * Resolves which completed exercise/set owns a validated incoming phone rest (or deferred
 * phone completion). Prefers the explicit `restSetId` / `restExerciseEntryId` carried on
 * [PhoneRest.Resting] before advancing the watch cursor, and falls back to newly confirmed
 * phone completions (preferring the latest completed set in cumulative updates) for older
 * phone senders that omit explicit rest origin fields.
 */
internal fun resolvePhoneRestCompletedAttribution(
  incomingRest: PhoneRest?,
  validIncomingPhoneRest: Boolean,
  updatedSteps: List<WorkoutStep>,
  curStepBefore: WorkoutStep?,
  newlyPhoneConfirmedIds: Set<String>
): PhoneRestCompletedAttribution {
  if (validIncomingPhoneRest && incomingRest is PhoneRest.Resting) {
    val explicitSetId = incomingRest.setId?.trim()?.takeIf { it.isNotEmpty() }
    val explicitExId = incomingRest.exerciseEntryId?.trim()?.takeIf { it.isNotEmpty() }
      ?: explicitSetId?.let { sid -> updatedSteps.firstOrNull { it.setId == sid }?.exerciseEntryId }
    if (explicitExId != null) {
      return PhoneRestCompletedAttribution(
        exerciseEntryId = explicitExId,
        setId = explicitSetId,
        fromExplicitRest = true
      )
    }
  }
  if (newlyPhoneConfirmedIds.isNotEmpty()) {
    if (newlyPhoneConfirmedIds.size > 1) {
      val lastStep = updatedSteps.lastOrNull { it.setId in newlyPhoneConfirmedIds }
      if (lastStep != null) {
        return PhoneRestCompletedAttribution(
          exerciseEntryId = lastStep.exerciseEntryId,
          setId = lastStep.setId,
          fromExplicitRest = false
        )
      }
    }
    if (curStepBefore != null && curStepBefore.setId in newlyPhoneConfirmedIds) {
      return PhoneRestCompletedAttribution(
        exerciseEntryId = curStepBefore.exerciseEntryId,
        setId = curStepBefore.setId,
        fromExplicitRest = false
      )
    }
    val matchedStep = updatedSteps.lastOrNull { it.setId in newlyPhoneConfirmedIds }
    if (matchedStep != null) {
      return PhoneRestCompletedAttribution(
        exerciseEntryId = matchedStep.exerciseEntryId,
        setId = matchedStep.setId,
        fromExplicitRest = false
      )
    }
  }
  return PhoneRestCompletedAttribution(
    exerciseEntryId = null,
    setId = null,
    fromExplicitRest = false
  )
}

internal fun resolvePhoneRestTelemetryOwner(
  currentRestOwnerId: String?,
  activeRestStartedAtMs: Long?,
  incomingRestStartedAtMs: Long,
  completedOnPhoneExerciseId: String?,
  pendingPhoneCompletedExerciseId: String?,
  lastLoggedExerciseEntryId: String?,
  currentStepBeforeExerciseEntryId: String?,
  sameRestToleranceMs: Long = 2_000L
): String? {
  val currentCompleted = completedOnPhoneExerciseId?.takeIf { it.isNotBlank() }
  if (currentCompleted != null) {
    return currentCompleted
  }
  val isExtendingSameRest = !currentRestOwnerId.isNullOrBlank() &&
    activeRestStartedAtMs != null &&
    abs(incomingRestStartedAtMs - activeRestStartedAtMs) <= sameRestToleranceMs
  if (isExtendingSameRest) {
    return currentRestOwnerId
  }
  val pendingCompleted = pendingPhoneCompletedExerciseId?.takeIf { it.isNotBlank() }
  if (pendingCompleted != null) {
    return pendingCompleted
  }
  return lastLoggedExerciseEntryId?.takeIf { it.isNotBlank() }
    ?: currentRestOwnerId?.takeIf { it.isNotBlank() }
    ?: currentStepBeforeExerciseEntryId?.takeIf { it.isNotBlank() }
}

/**
 * Accumulates per-exercise heart rate samples, HR-derived active calories, and
 * monotonic active duration across a direct-started Wear OS strength workout so
 * the watch can upload complete per-exercise telemetry directly to the server
 * (or hand off to the phone bridge on fallback) without partial-window overwrites.
 *
 * All interval timestamps (`startedAtMs`, `nowMs`, `pausedAtMs`) operate in the
 * monotonic `elapsedRealtime()` domain so NTP / timezone / wall-clock jumps cannot
 * distort active durations; sample timestamps remain ISO-8601 UTC wall-clock strings.
 */
class WatchExerciseTelemetryAccumulator {
  data class UnresolvedWatchExerciseTelemetry(
    val localExerciseEntryId: String,
    val samples: List<HeartRateSample>,
    val activeEnergyKcal: Double?,
    val durationMinutes: Double?,
    val clientId: String = UUID.randomUUID().toString()
  )

  private class EntryBucket {
    val samples = ArrayList<HeartRateSample>()
    val seenTimestamps = HashSet<String>()
    var activeEnergyKcal: Double = 0.0
    var activeDurationMs: Long = 0L
  }

  private data class CreditedInterval(
    var exerciseEntryId: String,
    val startMs: Long,
    var endMs: Long
  )

  private val lock = Any()
  private var sessionId: String? = null
  private var captureToken: Long = 0L
  private var activeExerciseEntryId: String? = null
  private var lastObservedMs: Long = -1L
  private var wasPaused: Boolean = false
  private var appliedPauseCutoffMs: Long? = null
  private val buckets = LinkedHashMap<String, EntryBucket>()
  private val idAliases = HashMap<String, String>()
  private val creditedIntervals = ArrayList<CreditedInterval>()
  private val deletedEntryIds = HashSet<String>()

  fun startSession(
    sessionId: String,
    activeExerciseEntryId: String?,
    startedAtMs: Long,
    isPaused: Boolean = false
  ): Long = synchronized(lock) {
    captureToken += 1L
    this.sessionId = sessionId.trim().takeIf { it.isNotEmpty() }
    this.idAliases.clear()
    this.creditedIntervals.clear()
    this.deletedEntryIds.clear()
    this.activeExerciseEntryId = normalizeEntryKey(activeExerciseEntryId)
    this.lastObservedMs = startedAtMs.coerceAtLeast(0L)
    this.wasPaused = isPaused
    this.appliedPauseCutoffMs = null
    buckets.clear()
    captureToken
  }

  fun currentCaptureToken(): Long = synchronized(lock) { captureToken }

  fun onActiveExerciseObserved(
    exerciseEntryId: String?,
    nowMs: Long,
    isPaused: Boolean,
    pausedAtMs: Long? = null
  ) = synchronized(lock) {
    if (sessionId == null) return@synchronized
    val prevId = activeExerciseEntryId
    if (!wasPaused) {
      if (isPaused && pausedAtMs != null && pausedAtMs < lastObservedMs) {
        trimCreditedAfterLocked(pausedAtMs)
        appliedPauseCutoffMs = pausedAtMs
      } else if (prevId != null && lastObservedMs >= 0L) {
        val activeEndMs = if (isPaused) {
          (pausedAtMs ?: lastObservedMs).coerceAtMost(nowMs)
        } else {
          nowMs
        }
        if (activeEndMs > lastObservedMs) {
          creditIntervalLocked(prevId, lastObservedMs, activeEndMs)
        }
        if (isPaused) {
          appliedPauseCutoffMs = pausedAtMs?.coerceAtMost(nowMs)
        }
      } else if (isPaused) {
        appliedPauseCutoffMs = pausedAtMs?.coerceAtMost(nowMs)
      }
    } else if (
      isPaused &&
      pausedAtMs != null &&
      pausedAtMs < lastObservedMs &&
      (appliedPauseCutoffMs == null || pausedAtMs < appliedPauseCutoffMs!!)
    ) {
      trimCreditedAfterLocked(pausedAtMs)
      appliedPauseCutoffMs = pausedAtMs
    }
    if (!isPaused) {
      appliedPauseCutoffMs = null
    }
    val nextKey = resolveEntryKeyLocked(exerciseEntryId)
    activeExerciseEntryId = nextKey?.takeUnless { isDeletedLocked(it) }
    lastObservedMs = max(lastObservedMs, nowMs)
    wasPaused = isPaused
  }

  fun recordBatch(
    exerciseEntryId: String,
    samples: List<HeartRateSample>,
    activeEnergyKcal: Double?
  ) = synchronized(lock) {
    if (sessionId == null) return@synchronized
    val rawClean = normalizeEntryKey(exerciseEntryId) ?: return@synchronized
    val cleanId = resolveEntryKeyLocked(rawClean) ?: return@synchronized
    if (isDeletedLocked(rawClean) || isDeletedLocked(cleanId)) return@synchronized
    val bucket = buckets.getOrPut(cleanId) { EntryBucket() }
    for (sample in samples) {
      if (bucket.samples.size >= WatchTelemetryPayloadBuilder.MAX_HR_SAMPLES) break
      val ts = sample.t.trim()
      if (ts.isEmpty() || !sample.bpm.isFinite() || sample.bpm <= 30.0 || sample.bpm >= 240.0) {
        continue
      }
      if (bucket.seenTimestamps.add(ts)) {
        bucket.samples.add(HeartRateSample(t = ts, bpm = sample.bpm))
      }
    }
    if (activeEnergyKcal != null && activeEnergyKcal.isFinite() && activeEnergyKcal > 0.0) {
      bucket.activeEnergyKcal += activeEnergyKcal
    }
  }

  /**
   * Deducts post-pause calories that were already flushed into this accumulator before
   * a delayed phone pause timestamp arrived, following any reconciled exercise ID aliases.
   */
  fun trimActiveEnergy(exerciseEntryId: String, trimKcal: Double) = synchronized(lock) {
    if (sessionId == null || !trimKcal.isFinite() || trimKcal <= 0.0) return@synchronized
    val cleanId = resolveEntryKeyLocked(exerciseEntryId) ?: return@synchronized
    val bucket = buckets[cleanId] ?: return@synchronized
    bucket.activeEnergyKcal = (bucket.activeEnergyKcal - trimKcal).coerceAtLeast(0.0)
  }

  /**
   * Retires telemetry for an exercise explicitly deleted by the wearer during this session,
   * removing any captured bucket/intervals and dropping delayed sensor flushes tagged with
   * that entry ID, its pre-reconciliation aliases, or (for UUID-correlated `watch_ex_<uuid>`
   * entries deleted before reconciliation) its embedded server UUID, without affecting
   * exercises that are merely absent from an intermediate phone plan.
   */
  fun retireDeletedExercise(exerciseEntryId: String) = synchronized(lock) {
    val rawClean = normalizeEntryKey(exerciseEntryId) ?: return@synchronized
    val resolvedClean = resolveEntryKeyLocked(rawClean) ?: rawClean
    val toRetire = LinkedHashSet<String>(6)
    val retiredLower = HashSet<String>(6)
    fun addRetired(id: String): Boolean {
      toRetire.add(id)
      return retiredLower.add(id.lowercase(Locale.ROOT))
    }
    addRetired(rawClean)
    addRetired(resolvedClean)
    var addedAny = true
    while (addedAny) {
      addedAny = false
      for (id in toRetire.toList()) {
        extractWatchAddedExpectedUuid(id.lowercase(Locale.ROOT))?.let { embeddedUuid ->
          if (addRetired(embeddedUuid)) addedAny = true
          resolveEntryKeyLocked(embeddedUuid)?.let { if (addRetired(it)) addedAny = true }
        }
        if (WatchTelemetryPayloadBuilder.isValidUuid(id)) {
          val localCounterpart = "watch_ex_${id.lowercase(Locale.ROOT)}"
          if (addRetired(localCounterpart)) addedAny = true
          resolveEntryKeyLocked(localCounterpart)?.let { if (addRetired(it)) addedAny = true }
        }
      }
      for ((alias, target) in idAliases) {
        val aliasLower = alias.lowercase(Locale.ROOT)
        val targetLower = target.lowercase(Locale.ROOT)
        if (aliasLower in retiredLower || targetLower in retiredLower) {
          if (addRetired(alias)) addedAny = true
          if (addRetired(target)) addedAny = true
        }
      }
    }
    for (id in toRetire) {
      deletedEntryIds.add(id)
      deletedEntryIds.add(id.lowercase(Locale.ROOT))
      buckets.remove(id)
    }
    buckets.keys.removeAll { it.lowercase(Locale.ROOT) in retiredLower }
    creditedIntervals.removeAll { it.exerciseEntryId.lowercase(Locale.ROOT) in retiredLower }
    if (activeExerciseEntryId?.lowercase(Locale.ROOT) in retiredLower) {
      activeExerciseEntryId = null
    }
  }

  fun isExerciseRetired(exerciseEntryId: String): Boolean = synchronized(lock) {
    if (sessionId == null) return@synchronized false
    val rawClean = normalizeEntryKey(exerciseEntryId) ?: return@synchronized false
    val cleanId = resolveEntryKeyLocked(rawClean) ?: return@synchronized false
    isDeletedLocked(rawClean) || isDeletedLocked(cleanId)
  }

  /**
   * Returns `true` if [exerciseEntryId] has been retired in the capture identified by
   * [expectedCaptureToken], or if that capture is no longer active (cleared/superseded).
   */
  fun isExerciseRetiredForCapture(
    exerciseEntryId: String,
    expectedCaptureToken: Long
  ): Boolean = synchronized(lock) {
    if (expectedCaptureToken <= 0L || sessionId == null || captureToken != expectedCaptureToken) {
      return@synchronized true
    }
    val rawClean = normalizeEntryKey(exerciseEntryId) ?: return@synchronized false
    val cleanId = resolveEntryKeyLocked(rawClean) ?: return@synchronized false
    isDeletedLocked(rawClean) || isDeletedLocked(cleanId)
  }

  private fun isDeletedLocked(entryId: String): Boolean =
    entryId in deletedEntryIds || entryId.lowercase(Locale.ROOT) in deletedEntryIds

  /**
   * Reconciles a temporary watch-local exercise key (e.g. `watch_ex_...`) to its
   * server-assigned UUID once a plan update arrives, preserving all captured HR,
   * active energy, elapsed duration, and any delayed flushes still tagged with [oldId].
   */
  fun reconcileExerciseEntryId(oldId: String, newId: String) = synchronized(lock) {
    val cleanOld = normalizeEntryKey(oldId) ?: return@synchronized
    val cleanNew = resolveEntryKeyLocked(newId) ?: return@synchronized
    if (cleanOld == cleanNew) return@synchronized
    idAliases[cleanOld] = cleanNew
    for (entry in idAliases.entries) {
      if (entry.value == cleanOld && entry.key != cleanNew) {
        entry.setValue(cleanNew)
      }
    }
    if (isDeletedLocked(cleanOld) || isDeletedLocked(cleanNew)) {
      retireDeletedExercise(cleanNew)
      return@synchronized
    }
    if (activeExerciseEntryId == cleanOld) {
      activeExerciseEntryId = cleanNew
    }
    for (interval in creditedIntervals) {
      if (interval.exerciseEntryId == cleanOld) {
        interval.exerciseEntryId = cleanNew
      }
    }
    val oldBucket = buckets.remove(cleanOld) ?: return@synchronized
    val target = buckets.getOrPut(cleanNew) { EntryBucket() }
    for (sample in oldBucket.samples) {
      if (target.samples.size >= WatchTelemetryPayloadBuilder.MAX_HR_SAMPLES) break
      if (target.seenTimestamps.add(sample.t)) {
        target.samples.add(sample)
      }
    }
    target.samples.sortBy { it.t }
    target.activeEnergyKcal += oldBucket.activeEnergyKcal
    target.activeDurationMs += oldBucket.activeDurationMs
  }

  fun buildSummaries(
    nowMs: Long,
    isPaused: Boolean = false,
    pausedAtMs: Long? = null
  ): List<HeartRateBatch> =
    buildSummariesWithUnresolved(
      nowMs = nowMs,
      isPaused = isPaused,
      pausedAtMs = pausedAtMs
    ).first

  fun buildSummariesWithUnresolved(
    nowMs: Long,
    isPaused: Boolean = false,
    pausedAtMs: Long? = null
  ): Pair<List<HeartRateBatch>, List<UnresolvedWatchExerciseTelemetry>> =
    synchronized(lock) {
      val sid = sessionId ?: return@synchronized (emptyList<HeartRateBatch>() to emptyList())
      val effectiveEndMs = if (isPaused && pausedAtMs != null) {
        min(nowMs, pausedAtMs)
      } else {
        nowMs
      }
      // Settle the final active interval when the accumulator had not yet observed a pause,
      // or trim further if an earlier pause cutoff arrives while already paused.
      if (!wasPaused) {
        if (isPaused && lastObservedMs >= 0L && effectiveEndMs < lastObservedMs) {
          trimCreditedAfterLocked(effectiveEndMs)
          appliedPauseCutoffMs = effectiveEndMs
        } else if (activeExerciseEntryId != null && lastObservedMs >= 0L && effectiveEndMs > lastObservedMs) {
          creditIntervalLocked(activeExerciseEntryId!!, lastObservedMs, effectiveEndMs)
          if (isPaused && pausedAtMs != null) {
            appliedPauseCutoffMs = effectiveEndMs
          }
        }
      } else if (
        isPaused &&
        pausedAtMs != null &&
        effectiveEndMs < lastObservedMs &&
        (appliedPauseCutoffMs == null || effectiveEndMs < appliedPauseCutoffMs!!)
      ) {
        trimCreditedAfterLocked(effectiveEndMs)
        appliedPauseCutoffMs = effectiveEndMs
      }
      if (!isPaused) {
        appliedPauseCutoffMs = null
      }
      lastObservedMs = max(lastObservedMs, nowMs)
      wasPaused = isPaused

      val resolved = ArrayList<HeartRateBatch>()
      val unresolved = ArrayList<UnresolvedWatchExerciseTelemetry>()
      for ((entryId, bucket) in buckets) {
        if (isDeletedLocked(entryId)) continue
        val durationMin = if (bucket.activeDurationMs >= 1000L) {
          round((bucket.activeDurationMs / 60_000.0) * 100.0) / 100.0
        } else {
          null
        }
        val kcal = bucket.activeEnergyKcal
          .takeIf { it.isFinite() && it > 0.0 }
          ?.let { round(it * 100.0) / 100.0 }
        val samplesCopy = bucket.samples.toList()
        if (samplesCopy.size < WatchTelemetryPayloadBuilder.MIN_HR_SAMPLES && kcal == null && durationMin == null) {
          continue
        }
        if (WatchTelemetryPayloadBuilder.isValidUuid(entryId)) {
          resolved.add(
            HeartRateBatch(
              clientId = UUID.randomUUID().toString(),
              sessionId = sid,
              exerciseEntryId = entryId,
              samples = samplesCopy,
              activeEnergyKcal = kcal,
              durationMinutes = durationMin,
              allowDetachedSync = true
            )
          )
        } else if (entryId.startsWith("watch_ex_")) {
          unresolved.add(
            UnresolvedWatchExerciseTelemetry(
              localExerciseEntryId = entryId,
              samples = samplesCopy,
              activeEnergyKcal = kcal,
              durationMinutes = durationMin,
              clientId = UUID.randomUUID().toString()
            )
          )
        }
      }
      resolved to unresolved
    }

  fun clear() = synchronized(lock) {
    captureToken += 1L
    sessionId = null
    activeExerciseEntryId = null
    lastObservedMs = -1L
    wasPaused = false
    appliedPauseCutoffMs = null
    buckets.clear()
    idAliases.clear()
    creditedIntervals.clear()
    deletedEntryIds.clear()
  }

  /**
   * Clears accumulated telemetry ONLY if this accumulator still holds the exact session capture
   * identified by [expectedCaptureToken], so a delayed post-finish durability callback cannot
   * wipe a replacement capture (even one reusing the same `sessionId`).
   */
  fun clearIfCaptureToken(expectedCaptureToken: Long): Boolean = synchronized(lock) {
    if (expectedCaptureToken <= 0L || captureToken != expectedCaptureToken || sessionId == null) {
      return@synchronized false
    }
    captureToken += 1L
    sessionId = null
    activeExerciseEntryId = null
    lastObservedMs = -1L
    wasPaused = false
    appliedPauseCutoffMs = null
    buckets.clear()
    idAliases.clear()
    creditedIntervals.clear()
    deletedEntryIds.clear()
    true
  }

  private fun creditIntervalLocked(entryId: String, startMs: Long, endMs: Long) {
    if (endMs <= startMs || isDeletedLocked(entryId)) return
    val bucket = buckets.getOrPut(entryId) { EntryBucket() }
    bucket.activeDurationMs += (endMs - startMs)
    creditedIntervals.add(CreditedInterval(entryId, startMs, endMs))
  }

  private fun trimCreditedAfterLocked(cutoffMs: Long) {
    for (i in creditedIntervals.lastIndex downTo 0) {
      val interval = creditedIntervals[i]
      if (interval.endMs <= cutoffMs) break
      val overlapStart = max(interval.startMs, cutoffMs)
      val trimMs = interval.endMs - overlapStart
      if (trimMs > 0L) {
        buckets[interval.exerciseEntryId]?.let { bucket ->
          bucket.activeDurationMs = (bucket.activeDurationMs - trimMs).coerceAtLeast(0L)
        }
      }
      if (interval.startMs >= cutoffMs) {
        creditedIntervals.removeAt(i)
      } else {
        interval.endMs = cutoffMs
      }
    }
  }

  private fun resolveEntryKeyLocked(raw: String?): String? {
    var key = normalizeEntryKey(raw) ?: return null
    val visited = HashSet<String>()
    while (visited.add(key)) {
      val mapped = idAliases[key] ?: break
      key = mapped
    }
    return key
  }

  private fun normalizeEntryKey(raw: String?): String? =
    raw?.trim()?.takeIf { it.isNotEmpty() && it != "workout" }
}

/**
 * Matches temporary watch-local exercises (`watch_ex_*`) to newly echoed server UUIDs
 * without letting an earlier unmatched local exercise steal a later exact name match:
 *   Pass 1: exact case-insensitive trimmed name match across all local exercises.
 *   Pass 2: positional fallback only when unmatched local and server counts are equal.
 */
internal data class ReconciliationExerciseCandidate(
  val entryId: String,
  val name: String,
  val exerciseId: String? = null
)

internal fun matchReconciledWatchExercises(
  prevLocal: List<Pair<String, String>>,
  newlyAddedServer: List<Pair<String, String>>
): List<Pair<String, String>> =
  matchReconciledWatchExercisesByIdentity(
    prevLocal = prevLocal.map { (id, name) -> ReconciliationExerciseCandidate(id, name) },
    candidateServer = newlyAddedServer.map { (id, name) -> ReconciliationExerciseCandidate(id, name) },
    baselineServerIdsByLocal = emptyMap()
  )

internal fun extractWatchAddedExpectedUuid(localEntryId: String): String? {
  if (!localEntryId.startsWith("watch_ex_")) return null
  val suffix = localEntryId.removePrefix("watch_ex_").trim()
  return suffix.takeIf { WatchTelemetryPayloadBuilder.isValidUuid(it) }
}

/**
 * Computes `(localWatchId -> serverUuid)` matches ONLY for temporary `watch_ex_*` exercises
 * that were present in [prevExercises] and are NO LONGER present in [nextExercises], matching
 * them against newly introduced server UUIDs in [nextExercises].
 */
internal fun reconcileRemovedWatchExercises(
  prevExercises: List<PlannedExercise>,
  nextExercises: List<PlannedExercise>,
  baselineServerIdsByLocal: Map<String, Set<String>> = emptyMap(),
  alreadyMatchedServerIds: Set<String> = emptySet(),
  strictWatchAddCorrelation: Boolean = false
): List<Pair<String, String>> {
  val nextIds = nextExercises.map { it.exerciseEntryId }.toSet()
  val prevLocal = prevExercises
    .filter { ex ->
      ex.exerciseEntryId.startsWith("watch_ex_") &&
        !nextIds.contains(ex.exerciseEntryId)
    }
    .map { ReconciliationExerciseCandidate(it.exerciseEntryId, it.name, it.exerciseId) }
  if (prevLocal.isEmpty()) return emptyList()
  val prevIds = prevExercises.map { it.exerciseEntryId }.toSet()
  val baselines = prevLocal.associate { candidate ->
    candidate.entryId to (baselineServerIdsByLocal[candidate.entryId] ?: prevIds)
  }
  val candidateServer = nextExercises
    .filter { ex ->
      WatchTelemetryPayloadBuilder.isValidUuid(ex.exerciseEntryId) &&
        !alreadyMatchedServerIds.contains(ex.exerciseEntryId) &&
        baselines.values.any { baseline -> !baseline.contains(ex.exerciseEntryId) }
    }
    .map { ReconciliationExerciseCandidate(it.exerciseEntryId, it.name, it.exerciseId) }
  if (candidateServer.isEmpty()) return emptyList()
  return matchReconciledWatchExercisesByIdentity(
    prevLocal = prevLocal,
    candidateServer = candidateServer,
    baselineServerIdsByLocal = baselines,
    strictWatchAddCorrelation = strictWatchAddCorrelation
  )
}

/**
 * Per-item baseline-aware matcher for `(localId, name)` pairs without library `exerciseId`.
 */
internal fun matchReconciledWatchExercisesWithBaselines(
  prevLocal: List<Pair<String, String>>,
  candidateServer: List<Pair<String, String>>,
  baselineServerIdsByLocal: Map<String, Set<String>>
): List<Pair<String, String>> =
  matchReconciledWatchExercisesByIdentity(
    prevLocal = prevLocal.map { (id, name) -> ReconciliationExerciseCandidate(id, name) },
    candidateServer = candidateServer.map { (id, name) -> ReconciliationExerciseCandidate(id, name) },
    baselineServerIdsByLocal = baselineServerIdsByLocal
  )

/**
 * Per-item baseline-aware identity matcher. Associates a removed local `watch_ex_*` exercise with
 * a newly introduced server UUID:
 * - Pass 0: exact shared entry-UUID correlation (`watch_ex_<uuid>` -> `<uuid>`). When
 *   [strictWatchAddCorrelation] is true (the phone echoes the watch-minted UUID), a UUID-tagged
 *   local entry NEVER falls back to library ID or name matching, preventing concurrent phone +
 *   watch adds of the same library exercise from cross-attaching telemetry.
 * - Pass 1 (legacy/uncorrelated): confirmed library `exerciseId` match.
 * - Pass 2 (legacy/uncorrelated): exact case-insensitive non-blank name match without conflicting
 *   `exerciseId`s.
 */
internal fun matchReconciledWatchExercisesByIdentity(
  prevLocal: List<ReconciliationExerciseCandidate>,
  candidateServer: List<ReconciliationExerciseCandidate>,
  baselineServerIdsByLocal: Map<String, Set<String>>,
  strictWatchAddCorrelation: Boolean = false
): List<Pair<String, String>> {
  if (prevLocal.isEmpty() || candidateServer.isEmpty()) return emptyList()
  val remainingServer = candidateServer.toMutableList()
  val afterPass0 = mutableListOf<ReconciliationExerciseCandidate>()
  val matches = mutableListOf<Pair<String, String>>()

  // Pass 0: exact shared entry-UUID correlation (`watch_ex_<uuid>` -> `<uuid>`).
  for (local in prevLocal) {
    val baseline = baselineServerIdsByLocal[local.entryId].orEmpty()
    val expectedUuid = extractWatchAddedExpectedUuid(local.entryId)
    if (expectedUuid != null) {
      val exactIdx = remainingServer.indexOfFirst { server ->
        !baseline.contains(server.entryId) &&
          server.entryId.equals(expectedUuid, ignoreCase = true)
      }
      if (exactIdx >= 0) {
        val matched = remainingServer.removeAt(exactIdx)
        matches.add(local.entryId to matched.entryId)
      } else if (!strictWatchAddCorrelation) {
        afterPass0.add(local)
      }
    } else {
      afterPass0.add(local)
    }
  }

  // Pass 1: confirmed library exerciseId match.
  val unmatchedLocal = mutableListOf<ReconciliationExerciseCandidate>()
  for (local in afterPass0) {
    val baseline = baselineServerIdsByLocal[local.entryId].orEmpty()
    val localExId = local.exerciseId?.trim()?.takeIf { it.isNotEmpty() }
    val byIdIdx = if (localExId != null) {
      remainingServer.indexOfFirst { server ->
        !baseline.contains(server.entryId) &&
          server.exerciseId?.trim()?.equals(localExId, ignoreCase = true) == true
      }
    } else {
      -1
    }
    if (byIdIdx >= 0) {
      val matched = remainingServer.removeAt(byIdIdx)
      matches.add(local.entryId to matched.entryId)
    } else {
      unmatchedLocal.add(local)
    }
  }

  // Pass 2: exact case-insensitive non-blank name match when exerciseIds do not conflict.
  for (local in unmatchedLocal) {
    val baseline = baselineServerIdsByLocal[local.entryId].orEmpty()
    val localName = local.name.trim()
    if (localName.isEmpty()) continue
    val localExId = local.exerciseId?.trim()?.takeIf { it.isNotEmpty() }
    val byNameIdx = remainingServer.indexOfFirst { server ->
      if (baseline.contains(server.entryId)) return@indexOfFirst false
      val serverExId = server.exerciseId?.trim()?.takeIf { it.isNotEmpty() }
      if (localExId != null && serverExId != null && !localExId.equals(serverExId, ignoreCase = true)) {
        return@indexOfFirst false
      }
      server.name.trim().equals(localName, ignoreCase = true)
    }
    if (byNameIdx >= 0) {
      val matched = remainingServer.removeAt(byNameIdx)
      matches.add(local.entryId to matched.entryId)
    }
  }

  return matches
}

/**
 * Durably retains unresolved `watch_ex_*` telemetry buckets captured during a finished
 * direct-started watch workout (scoped by `ownerId` and `accountGen`) until a subsequent plan
 * update for the same `sessionId` provides their server-assigned exercise UUIDs AND downstream
 * durable intake accepts the resolved batches. Each retained local entry keeps the snapshot of
 * pre-existing server UUIDs present when it was added so overlap snapshots (containing both
 * `watch_ex_*` and its newly created server UUID) still reconcile cleanly without matching
 * older exercises.
 */
internal class DeferredWatchTelemetryStore(
  private val maxSessions: Int = 5,
  private val loadPersisted: () -> String? = { null },
  private val savePersisted: (String?) -> Boolean = { true },
  hydrateOnInit: Boolean = true
) {
  internal data class PlannedEntry(
    val localExerciseEntryId: String,
    val serverExerciseEntryId: String,
    val batch: HeartRateBatch,
    val contributingClientIds: Set<String>
  )

  internal data class PlannedResolution(
    val entries: List<PlannedEntry>,
    val ownerId: String = "",
    val accountGen: Long = 0L,
    val persistenceFailed: Boolean = false
  ) {
    val batches: List<HeartRateBatch>
      get() = entries.map { it.batch }
  }

  private data class PendingItem(
    val name: String,
    val exerciseId: String? = null,
    val telemetry: WatchExerciseTelemetryAccumulator.UnresolvedWatchExerciseTelemetry,
    val baselineServerIds: Set<String>
  )

  private data class PersistedPlannedBatch(
    val plannedBatchId: String,
    val localExerciseEntryId: String,
    val serverExerciseEntryId: String,
    val contributingClientIds: LinkedHashSet<String>,
    val batch: HeartRateBatch
  )

  private data class Entry(
    val sessionId: String,
    val ownerId: String,
    val accountGen: Long,
    val matchedServerIds: MutableSet<String>,
    val resolvedLocalToServer: MutableMap<String, String>,
    // Keyed by immutable `clientId` so distinct captures coexist without in-place mutation or
    // double-counting across retries/restarts, and `commitResolution` retires ONLY the exact
    // contributing `clientId`s that were accepted.
    val pending: LinkedHashMap<String, PendingItem>,
    // Frozen planned batch groups persisted BEFORE returning `PlannedResolution`, keyed by
    // `plannedBatchId` (`batch.clientId`). Retries/restarts reuse each persisted planned group
    // verbatim without folding newly arrived captures into it.
    val plannedBatches: LinkedHashMap<String, PersistedPlannedBatch> = LinkedHashMap()
  )

  private val lock = Any()
  private val bySession = LinkedHashMap<String, Entry>()
  private var hydrated: Boolean = false
  private var persistenceDirty: Boolean = false

  init {
    if (hydrateOnInit) {
      synchronized(lock) {
        ensureHydratedLocked()
      }
    }
  }

  fun ensureHydrated() = synchronized(lock) {
    ensureHydratedLocked()
  }

  private fun ensureHydratedLocked() {
    if (hydrated) return
    hydrated = true
    hydrateLocked(loadPersisted())
  }

  fun hasDirtyPersistence(): Boolean = synchronized(lock) { persistenceDirty }

  fun retryPersistence(): Boolean = synchronized(lock) {
    ensureHydratedLocked()
    if (!persistenceDirty) return@synchronized true
    persistLocked()
  }

  /**
   * Atomically persists retained unresolved `watch_ex_*` telemetry for [sessionId].
   * Leaves in-memory [bySession] and disk untouched and returns `false` if [savePersisted] fails
   * OR if [bySession] is already at [maxSessions] capacity for other sessions (never silently
   * evicting an older retained session), so callers keep their recoverable snapshot for retry.
   */
  fun retain(
    sessionId: String,
    planExercises: List<PlannedExercise>,
    unresolved: List<WatchExerciseTelemetryAccumulator.UnresolvedWatchExerciseTelemetry>,
    baselineServerIdsByLocal: Map<String, Set<String>> = emptyMap(),
    alreadyMatchedServerIds: Set<String> = emptySet(),
    ownerId: String = "",
    accountGen: Long = 0L
  ): Boolean = synchronized(lock) {
    ensureHydratedLocked()
    if (unresolved.isEmpty()) {
      if (!bySession.containsKey(sessionId)) return@synchronized true
      val candidate = LinkedHashMap(bySession)
      candidate.remove(sessionId)
      if (!savePersisted(serializeEntries(candidate))) {
        return@synchronized false
      }
      bySession.remove(sessionId)
      persistenceDirty = false
      return@synchronized true
    }
    if (!bySession.containsKey(sessionId) && bySession.size >= maxSessions) {
      return@synchronized false
    }
    val cleanOwner = ownerId.trim()
    val namesById = planExercises.associate { it.exerciseEntryId to it.name }
    val exerciseIdsById = planExercises.associate { it.exerciseEntryId to it.exerciseId }
    val fallbackKnownServerIds = planExercises
      .map { it.exerciseEntryId }
      .filter { WatchTelemetryPayloadBuilder.isValidUuid(it) }
      .toSet()
    val existing = bySession[sessionId]
    val sameScopeExisting = existing?.takeIf {
      it.accountGen == accountGen && it.ownerId == cleanOwner
    }
    val mergedMatched = HashSet<String>(alreadyMatchedServerIds)
    val mergedResolvedMap = HashMap<String, String>()
    val mergedPending = LinkedHashMap<String, PendingItem>()
    val mergedPlannedBatches = LinkedHashMap<String, PersistedPlannedBatch>()
    if (sameScopeExisting != null) {
      mergedMatched.addAll(sameScopeExisting.matchedServerIds)
      mergedResolvedMap.putAll(sameScopeExisting.resolvedLocalToServer)
      mergedPending.putAll(sameScopeExisting.pending)
      for ((planId, plan) in sameScopeExisting.plannedBatches) {
        mergedPlannedBatches[planId] = plan.copy(
          contributingClientIds = LinkedHashSet(plan.contributingClientIds)
        )
      }
    }
    val plannedClientIds = mergedPlannedBatches.values.flatMapTo(HashSet()) { it.contributingClientIds }
    for (item in unresolved) {
      val baseline = baselineServerIdsByLocal[item.localExerciseEntryId] ?: fallbackKnownServerIds
      val stableClientId = item.clientId.trim().ifEmpty { UUID.randomUUID().toString() }
      if (mergedPending.containsKey(stableClientId) || stableClientId in plannedClientIds) {
        // Idempotent retry of an already-retained or already-planned capture item.
        continue
      }
      val normalizedItem = if (stableClientId != item.clientId) item.copy(clientId = stableClientId) else item
      mergedPending[stableClientId] = PendingItem(
        name = namesById[item.localExerciseEntryId] ?: "",
        exerciseId = exerciseIdsById[item.localExerciseEntryId],
        telemetry = normalizedItem,
        baselineServerIds = baseline
      )
    }
    val candidate = LinkedHashMap(bySession)
    candidate.remove(sessionId)
    candidate[sessionId] = Entry(
      sessionId = sessionId,
      ownerId = cleanOwner,
      accountGen = accountGen,
      matchedServerIds = mergedMatched,
      resolvedLocalToServer = mergedResolvedMap,
      pending = mergedPending,
      plannedBatches = mergedPlannedBatches
    )
    val encoded = serializeEntries(candidate)
    if (!savePersisted(encoded)) {
      return@synchronized false
    }
    bySession.clear()
    bySession.putAll(candidate)
    persistenceDirty = false
    true
  }

  /**
   * Computes matched [PlannedEntry] resolutions for [sessionId] from immutable pending items
   * WITHOUT mutating pending entries yet, so callers can perform async durable submission outside
   * [lock] before invoking [commitResolution] (which retires ONLY `contributingClientIds`).
   */
  fun planResolution(
    sessionId: String,
    nextExercises: List<PlannedExercise>,
    ownerId: String? = null,
    accountGen: Long? = null,
    strictWatchAddCorrelation: Boolean = false
  ): PlannedResolution = synchronized(lock) {
    ensureHydratedLocked()
    val cleanOwner = ownerId?.trim()
    if (accountGen != null) {
      var pruned = false
      val iter = bySession.entries.iterator()
      while (iter.hasNext()) {
        val entry = iter.next().value
        val stale = when {
          entry.accountGen < accountGen -> true
          entry.accountGen > accountGen -> false
          !cleanOwner.isNullOrEmpty() && entry.ownerId.isNotEmpty() && entry.ownerId != cleanOwner -> true
          else -> false
        }
        if (stale) {
          iter.remove()
          pruned = true
        }
      }
      if (pruned) {
        persistLocked()
      }
    }
    val entry = bySession[sessionId] ?: return@synchronized PlannedResolution(emptyList())
    if (accountGen != null && entry.accountGen != accountGen) {
      return@synchronized PlannedResolution(emptyList())
    }
    if (!cleanOwner.isNullOrEmpty() && entry.ownerId.isNotEmpty() && entry.ownerId != cleanOwner) {
      return@synchronized PlannedResolution(emptyList())
    }
    val planned = ArrayList<PlannedEntry>()
    val alreadyPlannedClientIds = HashSet<String>()
    val reservedServerIds = HashSet<String>(entry.matchedServerIds)
    for (persistedPlan in entry.plannedBatches.values) {
      planned.add(
        PlannedEntry(
          localExerciseEntryId = persistedPlan.localExerciseEntryId,
          serverExerciseEntryId = persistedPlan.serverExerciseEntryId,
          batch = persistedPlan.batch,
          contributingClientIds = LinkedHashSet(persistedPlan.contributingClientIds)
        )
      )
      alreadyPlannedClientIds.addAll(persistedPlan.contributingClientIds)
      reservedServerIds.add(persistedPlan.serverExerciseEntryId)
    }

    val nextIds = nextExercises.map { it.exerciseEntryId }.toSet()
    val groupedByLocal = LinkedHashMap<String, MutableList<PendingItem>>()
    for (item in entry.pending.values) {
      if (item.telemetry.clientId in alreadyPlannedClientIds) continue
      val localId = item.telemetry.localExerciseEntryId
      if (!nextIds.contains(localId)) {
        groupedByLocal.getOrPut(localId) { mutableListOf() }.add(item)
      }
    }
    if (groupedByLocal.isEmpty()) {
      return@synchronized PlannedResolution(
        entries = planned,
        ownerId = entry.ownerId,
        accountGen = entry.accountGen
      )
    }

    val matches = mutableListOf<Pair<String, String>>()
    val unmappedLocal = mutableListOf<ReconciliationExerciseCandidate>()
    for ((localId, items) in groupedByLocal) {
      val priorServerId = entry.resolvedLocalToServer[localId]
      if (priorServerId != null && WatchTelemetryPayloadBuilder.isValidUuid(priorServerId)) {
        matches.add(localId to priorServerId)
      } else {
        val label = items.firstOrNull { it.name.isNotBlank() }?.name ?: ""
        val exId = items.firstOrNull { !it.exerciseId.isNullOrBlank() }?.exerciseId
        unmappedLocal.add(ReconciliationExerciseCandidate(localId, label, exId))
      }
    }
    if (unmappedLocal.isNotEmpty()) {
      val baselines = unmappedLocal.associate { local ->
        val items = groupedByLocal[local.entryId].orEmpty()
        val combinedBaseline = items
          .map { it.baselineServerIds }
          .reduceOrNull { acc, next -> acc.intersect(next) }
          .orEmpty()
        local.entryId to (combinedBaseline + reservedServerIds)
      }
      val candidateServer = nextExercises
        .filter { ex ->
          WatchTelemetryPayloadBuilder.isValidUuid(ex.exerciseEntryId) &&
            !reservedServerIds.contains(ex.exerciseEntryId) &&
            baselines.values.any { baseline -> !baseline.contains(ex.exerciseEntryId) }
        }
        .map { ReconciliationExerciseCandidate(it.exerciseEntryId, it.name, it.exerciseId) }
      if (candidateServer.isNotEmpty()) {
        matches.addAll(
          matchReconciledWatchExercisesByIdentity(
            prevLocal = unmappedLocal,
            candidateServer = candidateServer,
            baselineServerIdsByLocal = baselines,
            strictWatchAddCorrelation = strictWatchAddCorrelation
          )
        )
      }
    }
    if (matches.isEmpty()) {
      return@synchronized PlannedResolution(
        entries = planned,
        ownerId = entry.ownerId,
        accountGen = entry.accountGen
      )
    }

    val newlyPlanned = ArrayList<PersistedPlannedBatch>(matches.size)
    for ((localId, serverId) in matches) {
      val items = groupedByLocal[localId].orEmpty()
      if (items.isEmpty()) continue
      val contributingClientIds = items.mapTo(LinkedHashSet()) { it.telemetry.clientId }
      val batch = if (items.size == 1) {
        val single = items[0].telemetry
        HeartRateBatch(
          clientId = single.clientId,
          sessionId = entry.sessionId,
          exerciseEntryId = serverId,
          samples = single.samples,
          activeEnergyKcal = single.activeEnergyKcal,
          durationMinutes = single.durationMinutes,
          allowDetachedSync = true,
          ownerId = entry.ownerId.takeIf { it.isNotEmpty() }
        )
      } else {
        val seenTs = HashSet<String>()
        val combinedSamples = ArrayList<HeartRateSample>()
        for (p in items) {
          for (s in p.telemetry.samples) {
            if (combinedSamples.size >= WatchTelemetryPayloadBuilder.MAX_HR_SAMPLES) break
            if (seenTs.add(s.t)) combinedSamples.add(s)
          }
        }
        if (combinedSamples.size > 1) combinedSamples.sortBy { it.t }
        val combinedKcal = items
          .mapNotNull { it.telemetry.activeEnergyKcal }
          .takeIf { it.isNotEmpty() }
          ?.sum()
          ?.let { round(it * 100.0) / 100.0 }
        val combinedDuration = items
          .mapNotNull { it.telemetry.durationMinutes }
          .takeIf { it.isNotEmpty() }
          ?.sum()
          ?.let { round(it * 100.0) / 100.0 }
        val combinedClientId = UUID.nameUUIDFromBytes(
          contributingClientIds.sorted().joinToString("|").toByteArray(Charsets.UTF_8)
        ).toString()
        HeartRateBatch(
          clientId = combinedClientId,
          sessionId = entry.sessionId,
          exerciseEntryId = serverId,
          samples = combinedSamples,
          activeEnergyKcal = combinedKcal,
          durationMinutes = combinedDuration,
          allowDetachedSync = true,
          ownerId = entry.ownerId.takeIf { it.isNotEmpty() }
        )
      }
      newlyPlanned.add(
        PersistedPlannedBatch(
          plannedBatchId = batch.clientId,
          localExerciseEntryId = localId,
          serverExerciseEntryId = serverId,
          contributingClientIds = contributingClientIds,
          batch = batch
        )
      )
    }

    var persistenceFailed = false
    if (newlyPlanned.isNotEmpty()) {
      val candidateMatched = HashSet(entry.matchedServerIds)
      val candidateResolved = HashMap(entry.resolvedLocalToServer)
      val candidatePlannedBatches = LinkedHashMap(entry.plannedBatches)
      for (np in newlyPlanned) {
        candidateMatched.add(np.serverExerciseEntryId)
        candidateResolved[np.localExerciseEntryId] = np.serverExerciseEntryId
        candidatePlannedBatches[np.plannedBatchId] = np
      }
      val candidateEntry = entry.copy(
        matchedServerIds = candidateMatched,
        resolvedLocalToServer = candidateResolved,
        plannedBatches = candidatePlannedBatches
      )
      val candidateMap = LinkedHashMap(bySession)
      candidateMap[sessionId] = candidateEntry
      if (savePersisted(serializeEntries(candidateMap))) {
        entry.matchedServerIds.addAll(candidateMatched)
        entry.resolvedLocalToServer.putAll(candidateResolved)
        entry.plannedBatches.putAll(candidatePlannedBatches)
        persistenceDirty = false
        for (np in newlyPlanned) {
          planned.add(
            PlannedEntry(
              localExerciseEntryId = np.localExerciseEntryId,
              serverExerciseEntryId = np.serverExerciseEntryId,
              batch = np.batch,
              contributingClientIds = LinkedHashSet(np.contributingClientIds)
            )
          )
        }
      } else {
        persistenceDirty = true
        persistenceFailed = true
      }
    }
    PlannedResolution(
      entries = planned,
      ownerId = entry.ownerId,
      accountGen = entry.accountGen,
      persistenceFailed = persistenceFailed
    )
  }

  /**
   * Retires ONLY the exact `contributingClientIds` and persisted planned group from [planned]
   * whose batch `clientId` appears in [acceptedClientIds], leaving any unaccepted or newly
   * retained items intact with their original stable `clientId`. Records `resolvedLocalToServer`
   * so later captures for the same local exercise can immediately resolve to its server UUID.
   */
  fun commitResolution(
    sessionId: String,
    planned: PlannedResolution,
    acceptedClientIds: Set<String>
  ): Boolean = synchronized(lock) {
    ensureHydratedLocked()
    if (acceptedClientIds.isEmpty() || planned.entries.isEmpty()) return@synchronized true
    val entry = bySession[sessionId] ?: return@synchronized true
    var changed = false
    for (pe in planned.entries) {
      if (pe.batch.clientId !in acceptedClientIds) continue
      val removedPlanned = entry.plannedBatches.remove(pe.batch.clientId) != null
      var removedAny = removedPlanned
      for (cid in pe.contributingClientIds) {
        if (entry.pending.remove(cid) != null) {
          removedAny = true
        }
      }
      if (removedAny) {
        entry.matchedServerIds.add(pe.serverExerciseEntryId)
        entry.resolvedLocalToServer[pe.localExerciseEntryId] = pe.serverExerciseEntryId
        changed = true
      }
    }
    if (!changed) return@synchronized true
    if (entry.pending.isEmpty() && entry.plannedBatches.isEmpty()) {
      bySession.remove(sessionId)
    }
    persistLocked()
  }

  fun resolveFromPlanUpdate(
    sessionId: String,
    nextExercises: List<PlannedExercise>,
    ownerId: String? = null,
    accountGen: Long? = null,
    strictWatchAddCorrelation: Boolean = false,
    acceptResolved: (List<HeartRateBatch>) -> Set<String> = { batches ->
      batches.mapTo(HashSet()) { it.clientId }
    }
  ): List<HeartRateBatch> {
    val planned = planResolution(
      sessionId = sessionId,
      nextExercises = nextExercises,
      ownerId = ownerId,
      accountGen = accountGen,
      strictWatchAddCorrelation = strictWatchAddCorrelation
    )
    if (planned.entries.isEmpty()) return emptyList()
    val acceptedIds = acceptResolved(planned.batches)
    if (acceptedIds.isEmpty()) return emptyList()
    commitResolution(sessionId = sessionId, planned = planned, acceptedClientIds = acceptedIds)
    return planned.batches.filter { it.clientId in acceptedIds }
  }

  fun hasPending(sessionId: String): Boolean = synchronized(lock) {
    ensureHydratedLocked()
    val entry = bySession[sessionId] ?: return@synchronized false
    entry.pending.isNotEmpty() || entry.plannedBatches.isNotEmpty()
  }

  fun hasPersistedPlannedBatches(): Boolean = synchronized(lock) {
    ensureHydratedLocked()
    bySession.values.any { it.plannedBatches.isNotEmpty() }
  }

  /**
   * Lists already-persisted frozen planned batch groups matching ([ownerId], [accountGen]) so
   * startup/retry flushes can finish dispatching them even when no fresh plan update is cached
   * in memory after a watch restart.
   */
  fun listPersistedPlannedResolutions(
    ownerId: String? = null,
    accountGen: Long? = null
  ): Map<String, PlannedResolution> = synchronized(lock) {
    ensureHydratedLocked()
    val cleanOwner = ownerId?.trim()
    val result = LinkedHashMap<String, PlannedResolution>()
    for ((sessionId, entry) in bySession) {
      if (entry.plannedBatches.isEmpty()) continue
      if (accountGen != null && entry.accountGen != accountGen) continue
      if (!cleanOwner.isNullOrEmpty() && entry.ownerId.isNotEmpty() && entry.ownerId != cleanOwner) {
        continue
      }
      val entries = entry.plannedBatches.values.map { pb ->
        PlannedEntry(
          localExerciseEntryId = pb.localExerciseEntryId,
          serverExerciseEntryId = pb.serverExerciseEntryId,
          batch = pb.batch,
          contributingClientIds = LinkedHashSet(pb.contributingClientIds)
        )
      }
      result[sessionId] = PlannedResolution(
        entries = entries,
        ownerId = entry.ownerId,
        accountGen = entry.accountGen
      )
    }
    result
  }

  fun removeSession(sessionId: String): Boolean = synchronized(lock) {
    ensureHydratedLocked()
    if (bySession.remove(sessionId) != null) {
      persistLocked()
    } else {
      true
    }
  }

  fun pruneRetired(retiredThroughGeneration: Long): Boolean = synchronized(lock) {
    ensureHydratedLocked()
    val removed = bySession.entries.removeIf { (_, entry) ->
      entry.accountGen <= retiredThroughGeneration
    }
    if (removed) {
      persistLocked()
    } else {
      true
    }
  }

  /**
   * Prunes deferred entries belonging to strictly older generations (`accountGen < currentGen`)
   * or a different owner within [currentGen], while preserving entries for `>= currentGen` and
   * the active owner so retired sessions never occupy bounded deferred slots after restart.
   */
  fun pruneStaleForActiveAccount(currentGen: Long, activeOwner: String?): Boolean = synchronized(lock) {
    ensureHydratedLocked()
    val cleanOwner = activeOwner?.trim()
    val removed = bySession.entries.removeIf { (_, entry) ->
      when {
        entry.accountGen < currentGen -> true
        entry.accountGen > currentGen -> false
        !cleanOwner.isNullOrEmpty() && entry.ownerId.isNotEmpty() && entry.ownerId != cleanOwner -> true
        else -> false
      }
    }
    if (removed) {
      persistLocked()
    } else {
      true
    }
  }

  fun clear(): Boolean = synchronized(lock) {
    ensureHydratedLocked()
    bySession.clear()
    persistLocked()
  }

  private fun persistLocked(): Boolean {
    val ok = savePersisted(serializeEntries(bySession))
    persistenceDirty = !ok
    return ok
  }

  private fun serializeEntries(map: Map<String, Entry>): String? {
    if (map.isEmpty()) return null
    val arr = JSONArray()
    for (entry in map.values) {
      val obj = JSONObject()
      obj.put("sessionId", entry.sessionId)
      obj.put("ownerId", entry.ownerId)
      obj.put("accountGen", entry.accountGen)
      val matchedArr = JSONArray()
      for (id in entry.matchedServerIds) matchedArr.put(id)
      obj.put("matchedServerIds", matchedArr)
      if (entry.resolvedLocalToServer.isNotEmpty()) {
        val resolvedObj = JSONObject()
        for ((localId, serverId) in entry.resolvedLocalToServer) {
          resolvedObj.put(localId, serverId)
        }
        obj.put("resolvedLocalToServer", resolvedObj)
      }
      val pendingArr = JSONArray()
      for (item in entry.pending.values) {
        val pObj = JSONObject()
        pObj.put("localId", item.telemetry.localExerciseEntryId)
        pObj.put("clientId", item.telemetry.clientId)
        pObj.put("name", item.name)
        item.exerciseId?.trim()?.takeIf { it.isNotEmpty() }?.let { pObj.put("exerciseId", it) }
        val samplesArr = JSONArray()
        for (sample in item.telemetry.samples) {
          samplesArr.put(JSONObject().put("t", sample.t).put("bpm", sample.bpm))
        }
        pObj.put("samples", samplesArr)
        item.telemetry.activeEnergyKcal?.let { pObj.put("activeEnergyKcal", it) }
        item.telemetry.durationMinutes?.let { pObj.put("durationMinutes", it) }
        val baseArr = JSONArray()
        for (bId in item.baselineServerIds) baseArr.put(bId)
        pObj.put("baselineServerIds", baseArr)
        pendingArr.put(pObj)
      }
      obj.put("pending", pendingArr)
      if (entry.plannedBatches.isNotEmpty()) {
        val plannedArr = JSONArray()
        for (pb in entry.plannedBatches.values) {
          val pbObj = JSONObject()
          pbObj.put("plannedBatchId", pb.plannedBatchId)
          pbObj.put("localId", pb.localExerciseEntryId)
          pbObj.put("serverId", pb.serverExerciseEntryId)
          val cidArr = JSONArray()
          for (cid in pb.contributingClientIds) cidArr.put(cid)
          pbObj.put("contributingClientIds", cidArr)
          val bObj = JSONObject()
          bObj.put("clientId", pb.batch.clientId)
          bObj.put("sessionId", pb.batch.sessionId)
          bObj.put("exerciseEntryId", pb.batch.exerciseEntryId)
          val sArr = JSONArray()
          for (s in pb.batch.samples) sArr.put(JSONObject().put("t", s.t).put("bpm", s.bpm))
          bObj.put("samples", sArr)
          pb.batch.activeEnergyKcal?.let { bObj.put("activeEnergyKcal", it) }
          pb.batch.durationMinutes?.let { bObj.put("durationMinutes", it) }
          bObj.put("allowDetachedSync", pb.batch.allowDetachedSync)
          pb.batch.ownerId?.let { bObj.put("ownerId", it) }
          pbObj.put("batch", bObj)
          plannedArr.put(pbObj)
        }
        obj.put("plannedBatches", plannedArr)
      }
      arr.put(obj)
    }
    return arr.toString()
  }

  private fun hydrateLocked(raw: String?) {
    if (raw.isNullOrBlank()) return
    try {
      val arr = JSONArray(raw)
      for (i in 0 until arr.length()) {
        val obj = arr.optJSONObject(i) ?: continue
        val sessionId = obj.optString("sessionId", "").trim()
        if (sessionId.isEmpty()) continue
        val ownerId = obj.optString("ownerId", "").trim()
        val accountGen = obj.optLong("accountGen", 0L)
        val matched = HashSet<String>()
        val matchedArr = obj.optJSONArray("matchedServerIds")
        if (matchedArr != null) {
          for (j in 0 until matchedArr.length()) {
            matchedArr.optString(j, "").trim().takeIf { it.isNotEmpty() }?.let { matched.add(it) }
          }
        }
        val resolvedMap = HashMap<String, String>()
        val resolvedObj = obj.optJSONObject("resolvedLocalToServer")
        if (resolvedObj != null) {
          val keys = resolvedObj.keys()
          while (keys.hasNext()) {
            val lId = keys.next().trim()
            val sId = resolvedObj.optString(lId, "").trim()
            if (lId.isNotEmpty() && WatchTelemetryPayloadBuilder.isValidUuid(sId)) {
              resolvedMap[lId] = sId
            }
          }
        }
        val pendingMap = LinkedHashMap<String, PendingItem>()
        val pendingArr = obj.optJSONArray("pending")
        if (pendingArr != null) {
          for (j in 0 until pendingArr.length()) {
            val pObj = pendingArr.optJSONObject(j) ?: continue
            val localId = pObj.optString("localId", "").trim()
            if (localId.isEmpty()) continue
            val clientId = pObj.optString("clientId", "").trim().ifEmpty { UUID.randomUUID().toString() }
            val name = pObj.optString("name", "")
            val exerciseId = pObj.optString("exerciseId", "").trim().takeIf { it.isNotEmpty() }
            val samples = mutableListOf<HeartRateSample>()
            val samplesArr = pObj.optJSONArray("samples")
            if (samplesArr != null) {
              for (k in 0 until samplesArr.length()) {
                val sObj = samplesArr.optJSONObject(k) ?: continue
                val t = sObj.optString("t", "").trim()
                val bpm = sObj.optDouble("bpm", Double.NaN)
                if (t.isNotEmpty() && bpm.isFinite()) {
                  samples.add(HeartRateSample(t = t, bpm = bpm))
                }
              }
            }
            val kcal = if (pObj.has("activeEnergyKcal") && !pObj.isNull("activeEnergyKcal")) {
              pObj.optDouble("activeEnergyKcal", Double.NaN).takeIf { it.isFinite() && it > 0.0 }
            } else {
              null
            }
            val durationMin = if (pObj.has("durationMinutes") && !pObj.isNull("durationMinutes")) {
              pObj.optDouble("durationMinutes", Double.NaN).takeIf { it.isFinite() && it > 0.0 }
            } else {
              null
            }
            val baselines = HashSet<String>()
            val baseArr = pObj.optJSONArray("baselineServerIds")
            if (baseArr != null) {
              for (k in 0 until baseArr.length()) {
                baseArr.optString(k, "").trim().takeIf { it.isNotEmpty() }?.let { baselines.add(it) }
              }
            }
            pendingMap[clientId] = PendingItem(
              name = name,
              exerciseId = exerciseId,
              telemetry = WatchExerciseTelemetryAccumulator.UnresolvedWatchExerciseTelemetry(
                localExerciseEntryId = localId,
                samples = samples,
                activeEnergyKcal = kcal,
                durationMinutes = durationMin,
                clientId = clientId
              ),
              baselineServerIds = baselines
            )
          }
        }
        val plannedBatchesMap = LinkedHashMap<String, PersistedPlannedBatch>()
        val plannedArr = obj.optJSONArray("plannedBatches")
        if (plannedArr != null) {
          for (j in 0 until plannedArr.length()) {
            val pbObj = plannedArr.optJSONObject(j) ?: continue
            val plannedBatchId = pbObj.optString("plannedBatchId", "").trim()
            val localId = pbObj.optString("localId", "").trim()
            val serverId = pbObj.optString("serverId", "").trim()
            val bObj = pbObj.optJSONObject("batch") ?: continue
            if (plannedBatchId.isEmpty() || localId.isEmpty() || !WatchTelemetryPayloadBuilder.isValidUuid(serverId)) {
              continue
            }
            val contributingIds = LinkedHashSet<String>()
            val cidArr = pbObj.optJSONArray("contributingClientIds")
            if (cidArr != null) {
              for (k in 0 until cidArr.length()) {
                cidArr.optString(k, "").trim().takeIf { it.isNotEmpty() }?.let { contributingIds.add(it) }
              }
            }
            val bClientId = bObj.optString("clientId", plannedBatchId).trim().ifEmpty { plannedBatchId }
            val bSessionId = bObj.optString("sessionId", sessionId).trim().ifEmpty { sessionId }
            val bEntryId = bObj.optString("exerciseEntryId", serverId).trim().ifEmpty { serverId }
            val bSamples = mutableListOf<HeartRateSample>()
            val sArr = bObj.optJSONArray("samples")
            if (sArr != null) {
              for (k in 0 until sArr.length()) {
                val sObj = sArr.optJSONObject(k) ?: continue
                val t = sObj.optString("t", "").trim()
                val bpm = sObj.optDouble("bpm", Double.NaN)
                if (t.isNotEmpty() && bpm.isFinite()) bSamples.add(HeartRateSample(t = t, bpm = bpm))
              }
            }
            val bKcal = if (bObj.has("activeEnergyKcal") && !bObj.isNull("activeEnergyKcal")) {
              bObj.optDouble("activeEnergyKcal", Double.NaN).takeIf { it.isFinite() && it > 0.0 }
            } else null
            val bDur = if (bObj.has("durationMinutes") && !bObj.isNull("durationMinutes")) {
              bObj.optDouble("durationMinutes", Double.NaN).takeIf { it.isFinite() && it > 0.0 }
            } else null
            val bOwner = bObj.optString("ownerId", "").trim().ifEmpty { ownerId }.takeIf { it.isNotEmpty() }
            plannedBatchesMap[plannedBatchId] = PersistedPlannedBatch(
              plannedBatchId = plannedBatchId,
              localExerciseEntryId = localId,
              serverExerciseEntryId = serverId,
              contributingClientIds = contributingIds,
              batch = HeartRateBatch(
                clientId = bClientId,
                sessionId = bSessionId,
                exerciseEntryId = bEntryId,
                samples = bSamples,
                activeEnergyKcal = bKcal,
                durationMinutes = bDur,
                allowDetachedSync = bObj.optBoolean("allowDetachedSync", true),
                ownerId = bOwner
              )
            )
          }
        }
        if (pendingMap.isNotEmpty() || plannedBatchesMap.isNotEmpty()) {
          bySession[sessionId] = Entry(
            sessionId = sessionId,
            ownerId = ownerId,
            accountGen = accountGen,
            matchedServerIds = matched,
            resolvedLocalToServer = resolvedMap,
            pending = pendingMap,
            plannedBatches = plannedBatchesMap
          )
        }
      }
      while (bySession.size > maxSessions) {
        val oldest = bySession.keys.firstOrNull() ?: break
        bySession.remove(oldest)
      }
    } catch (_: Throwable) {
      bySession.clear()
    }
  }
}

/**
 * Durably holds recoverable snapshots of finished direct-started watch workouts while asynchronous
 * IO handoff (`submitDirectWatchTelemetry` and `DeferredWatchTelemetryStore.retain`) completes.
 * Survives process restarts via SharedPreferences JSON persistence, reuses each batch's original
 * stable `clientId` on retries, retires only accepted summaries, and retains unresolved items
 * until `DeferredWatchTelemetryStore.retain` durably commits (or until a plan update resolves and
 * submits them directly).
 */
internal class PendingFinishTelemetryStore(
  private val loadPersisted: () -> String? = { null },
  private val savePersisted: (String?) -> Boolean = { true },
  hydrateOnInit: Boolean = true
) {
  internal data class PendingStopIntent(
    val stopClientId: String,
    val completedSets: List<CompletedSet>,
    val finishedAtMs: Long,
    val elapsedSeconds: Int,
    val sendPresetWaiting: Boolean = false
  )

  internal data class Snapshot(
    val snapshotId: String = UUID.randomUUID().toString(),
    val sessionId: String,
    val ownerId: String,
    val accountGen: Long,
    val remainingSummaries: List<HeartRateBatch>,
    val unresolved: List<WatchExerciseTelemetryAccumulator.UnresolvedWatchExerciseTelemetry>,
    val unresolvedRetained: Boolean = false,
    val planExercises: List<PlannedExercise>,
    val baselineServerIdsByLocal: Map<String, Set<String>>,
    val alreadyMatchedServerIds: Set<String>,
    val stopIntent: PendingStopIntent? = null
  )

  private fun isSettled(snapshot: Snapshot): Boolean =
    snapshot.remainingSummaries.isEmpty() &&
      (snapshot.unresolved.isEmpty() || snapshot.unresolvedRetained) &&
      snapshot.stopIntent == null

  // Lock ordering: `ioLock` -> `lock` only (never `lock` -> `ioLock`).
  // `lock` guards fast in-memory state only; all JSON serialization/parsing and atomic
  // single-file disk commits run strictly under `ioLock` outside `lock` so main-thread
  // callers never block on disk I/O and no unaccepted snapshots are silently evicted.
  private val lock = Any()
  private val ioLock = Any()
  private val snapshots = LinkedHashMap<String, Snapshot>()
  private val enqueuedVersionById = HashMap<String, Long>()
  private var hydrated: Boolean = false
  private var mutationVersion: Long = 0L
  private var persistedVersion: Long = 0L
  private val removedSessionsBeforeHydration = HashSet<String>()
  private var prunedThroughGenerationBeforeHydration: Long? = null
  private var clearedBeforeHydration: Boolean = false

  init {
    if (hydrateOnInit) {
      ensureHydrated()
    }
  }

  fun ensureHydrated() {
    if (synchronized(lock) { hydrated }) return
    synchronized(ioLock) {
      if (synchronized(lock) { hydrated }) return
      val loaded = parseSnapshots(loadPersisted())
      synchronized(lock) {
        if (hydrated) return@synchronized
        hydrated = true
        if (clearedBeforeHydration) {
          if (loaded.isNotEmpty()) mutationVersion += 1L
          return@synchronized
        }
        val preHydration = ArrayList(snapshots.values)
        val preHydrationIds = preHydration.mapTo(HashSet()) { it.snapshotId }
        var droppedAny = false
        val merged = LinkedHashMap<String, Snapshot>()
        for (snap in loaded) {
          val prunedGen = prunedThroughGenerationBeforeHydration
          val retired = (prunedGen != null && snap.accountGen <= prunedGen) ||
            snap.sessionId in removedSessionsBeforeHydration
          if (retired) {
            droppedAny = true
            continue
          }
          if (snap.snapshotId !in preHydrationIds) {
            merged[snap.snapshotId] = snap
            enqueuedVersionById[snap.snapshotId] = 0L
          }
        }
        for (snap in preHydration) {
          merged[snap.snapshotId] = snap
        }
        snapshots.clear()
        snapshots.putAll(merged)
        enqueuedVersionById.keys.retainAll(snapshots.keys)
        if (droppedAny || preHydration.isNotEmpty()) {
          mutationVersion += 1L
        }
      }
    }
  }

  fun hasDirtyPersistence(): Boolean = synchronized(lock) {
    mutationVersion > persistedVersion
  }

  fun persistNow(): Boolean = persistDirty(forceWrite = true)

  /**
   * Forces a durable write and confirms that [snapshotId] (if still retained) has been persisted
   * to disk (`enqueuedVersion <= persistedVersion`).
   */
  fun persistSnapshot(snapshotId: String): Boolean {
    val ok = persistDirty(forceWrite = true)
    return synchronized(lock) {
      val enqVersion = enqueuedVersionById[snapshotId]
      if (enqVersion != null) {
        enqVersion <= persistedVersion
      } else {
        ok
      }
    }
  }

  fun isDurablyPersisted(snapshotId: String): Boolean = synchronized(lock) {
    val enqVersion = enqueuedVersionById[snapshotId] ?: return@synchronized false
    snapshots.containsKey(snapshotId) && enqVersion <= persistedVersion
  }

  fun retryPersistence(): Boolean {
    ensureHydrated()
    if (!hasDirtyPersistence()) return true
    return persistDirty(forceWrite = false)
  }

  private fun persistDirty(forceWrite: Boolean): Boolean {
    ensureHydrated()
    return synchronized(ioLock) {
      val targetVersion = synchronized(lock) { mutationVersion }
      var forced = forceWrite
      for (pass in 0 until 4) {
        val (items, version, needPersist) = synchronized(lock) {
          Triple(
            snapshots.values.toList(),
            mutationVersion,
            forced || mutationVersion > persistedVersion
          )
        }
        forced = false
        if (!needPersist) {
          return@synchronized true
        }
        val serialized = serializeSnapshots(items)
        if (savePersisted(serialized)) {
          synchronized(lock) {
            if (version > persistedVersion) {
              persistedVersion = version
            }
          }
        } else {
          return@synchronized false
        }
        if (!hasDirtyPersistence()) {
          return@synchronized true
        }
      }
      synchronized(lock) { persistedVersion >= targetVersion }
    }
  }

  /**
   * Records [snapshot] in memory without touching disk or acquiring [ioLock] (safe to invoke
   * synchronously on the main thread during `finishWorkout`); never evicts unaccepted snapshots.
   */
  fun enqueueInMemory(snapshot: Snapshot) = synchronized(lock) {
    if (isSettled(snapshot)) return@synchronized
    snapshots[snapshot.snapshotId] = snapshot
    mutationVersion += 1L
    enqueuedVersionById[snapshot.snapshotId] = mutationVersion
  }

  /** Convenience helper for unit tests and IO callers that enqueue and persist immediately. */
  fun enqueue(snapshot: Snapshot): Boolean {
    ensureHydrated()
    if (isSettled(snapshot)) return true
    synchronized(lock) {
      snapshots[snapshot.snapshotId] = snapshot
      mutationVersion += 1L
      enqueuedVersionById[snapshot.snapshotId] = mutationVersion
    }
    return persistDirty(forceWrite = false)
  }

  fun contains(snapshotId: String): Boolean = synchronized(lock) {
    snapshots.containsKey(snapshotId)
  }

  fun hasSession(sessionId: String): Boolean {
    ensureHydrated()
    return synchronized(lock) {
      snapshots.values.any { it.sessionId == sessionId }
    }
  }

  fun listAll(): List<Snapshot> {
    ensureHydrated()
    return synchronized(lock) {
      snapshots.values.toList()
    }
  }

  /**
   * Returns only snapshots whose enqueue version has already committed durably to disk
   * (`enqueuedVersion <= persistedVersion`), preventing concurrent retry flushes from dispatching
   * an uncommitted snapshot enqueued in memory by `finishWorkout`.
   */
  fun listDurable(): List<Snapshot> {
    ensureHydrated()
    return synchronized(lock) {
      snapshots.values.filter { snap ->
        (enqueuedVersionById[snap.snapshotId] ?: Long.MAX_VALUE) <= persistedVersion
      }
    }
  }

  fun isEmpty(): Boolean {
    ensureHydrated()
    return synchronized(lock) {
      snapshots.isEmpty()
    }
  }

  fun markSummariesAccepted(snapshotId: String, acceptedClientIds: Set<String>): Boolean {
    ensureHydrated()
    if (acceptedClientIds.isEmpty()) return true
    val changed = synchronized(lock) {
      val cur = snapshots[snapshotId] ?: return@synchronized false
      val remaining = cur.remainingSummaries.filterNot { it.clientId in acceptedClientIds }
      if (remaining.size == cur.remainingSummaries.size) return@synchronized false
      val updated = cur.copy(remainingSummaries = remaining)
      if (isSettled(updated)) {
        snapshots.remove(snapshotId)
        enqueuedVersionById.remove(snapshotId)
      } else {
        snapshots[snapshotId] = updated
      }
      mutationVersion += 1L
      true
    }
    return if (changed) persistDirty(forceWrite = false) else true
  }

  fun markUnresolvedRetained(snapshotId: String): Boolean {
    ensureHydrated()
    val changed = synchronized(lock) {
      val cur = snapshots[snapshotId] ?: return@synchronized false
      val updated = cur.copy(unresolvedRetained = true)
      if (isSettled(updated)) {
        snapshots.remove(snapshotId)
        enqueuedVersionById.remove(snapshotId)
      } else {
        snapshots[snapshotId] = updated
      }
      mutationVersion += 1L
      true
    }
    return if (changed) persistDirty(forceWrite = false) else true
  }

  /**
   * Retires [Snapshot.stopIntent] ONLY after durable workout-stop intake confirms acceptance,
   * removing the snapshot once telemetry and stop intent have both settled.
   */
  fun markStopDispatched(snapshotId: String): Boolean {
    ensureHydrated()
    val changed = synchronized(lock) {
      val cur = snapshots[snapshotId] ?: return@synchronized false
      if (cur.stopIntent == null) return@synchronized false
      val updated = cur.copy(stopIntent = null)
      if (isSettled(updated)) {
        snapshots.remove(snapshotId)
        enqueuedVersionById.remove(snapshotId)
      } else {
        snapshots[snapshotId] = updated
      }
      mutationVersion += 1L
      true
    }
    return if (changed) persistDirty(forceWrite = false) else true
  }

  /**
   * Fallback when `DeferredWatchTelemetryStore.retain` still cannot commit to disk but a plan
   * update already provides server UUIDs for unresolved items inside a pending finish snapshot.
   */
  fun markUnresolvedDirectlyAccepted(
    snapshotId: String,
    acceptedClientIds: Set<String>,
    matchedServerIds: Set<String>
  ): Boolean {
    ensureHydrated()
    if (acceptedClientIds.isEmpty()) return true
    val changed = synchronized(lock) {
      val cur = snapshots[snapshotId] ?: return@synchronized false
      val remainingUnresolved = cur.unresolved.filterNot { it.clientId in acceptedClientIds }
      if (remainingUnresolved.size == cur.unresolved.size) return@synchronized false
      val updated = cur.copy(
        unresolved = remainingUnresolved,
        alreadyMatchedServerIds = cur.alreadyMatchedServerIds + matchedServerIds
      )
      if (isSettled(updated)) {
        snapshots.remove(snapshotId)
        enqueuedVersionById.remove(snapshotId)
      } else {
        snapshots[snapshotId] = updated
      }
      mutationVersion += 1L
      true
    }
    return if (changed) persistDirty(forceWrite = false) else true
  }

  fun removeSessionInMemory(sessionId: String) = synchronized(lock) {
    if (!hydrated) removedSessionsBeforeHydration.add(sessionId)
    if (snapshots.entries.removeIf { (_, snap) -> snap.sessionId == sessionId }) {
      enqueuedVersionById.keys.retainAll(snapshots.keys)
      mutationVersion += 1L
    }
  }

  fun removeSession(sessionId: String): Boolean {
    ensureHydrated()
    val shouldPersist = synchronized(lock) {
      val removed = snapshots.entries.removeIf { (_, snap) -> snap.sessionId == sessionId }
      if (removed) {
        enqueuedVersionById.keys.retainAll(snapshots.keys)
        mutationVersion += 1L
      }
      removed || mutationVersion > persistedVersion
    }
    return if (shouldPersist) persistDirty(forceWrite = false) else true
  }

  fun pruneRetired(currentGen: Long, activeOwner: String?): Boolean {
    ensureHydrated()
    val cleanOwner = activeOwner?.trim()
    val changed = synchronized(lock) {
      val removed = snapshots.entries.removeIf { (_, snap) ->
        when {
          snap.accountGen < currentGen -> true
          snap.accountGen > currentGen -> false
          !cleanOwner.isNullOrEmpty() && snap.ownerId.isNotEmpty() && snap.ownerId != cleanOwner -> true
          else -> false
        }
      }
      if (removed) {
        enqueuedVersionById.keys.retainAll(snapshots.keys)
        mutationVersion += 1L
      }
      removed
    }
    return if (changed) persistDirty(forceWrite = false) else true
  }

  fun pruneThroughGenerationInMemory(retiredThroughGeneration: Long) = synchronized(lock) {
    if (!hydrated) {
      val prev = prunedThroughGenerationBeforeHydration
      prunedThroughGenerationBeforeHydration = if (prev == null) {
        retiredThroughGeneration
      } else {
        max(prev, retiredThroughGeneration)
      }
    }
    if (snapshots.entries.removeIf { (_, snap) -> snap.accountGen <= retiredThroughGeneration }) {
      enqueuedVersionById.keys.retainAll(snapshots.keys)
      mutationVersion += 1L
    }
  }

  fun pruneThroughGeneration(retiredThroughGeneration: Long): Boolean {
    ensureHydrated()
    val shouldPersist = synchronized(lock) {
      val removed = snapshots.entries.removeIf { (_, snap) -> snap.accountGen <= retiredThroughGeneration }
      if (removed) {
        enqueuedVersionById.keys.retainAll(snapshots.keys)
        mutationVersion += 1L
      }
      removed || mutationVersion > persistedVersion
    }
    return if (shouldPersist) persistDirty(forceWrite = false) else true
  }

  fun clearInMemory() = synchronized(lock) {
    if (!hydrated) clearedBeforeHydration = true
    snapshots.clear()
    enqueuedVersionById.clear()
    mutationVersion += 1L
  }

  fun clear(): Boolean {
    ensureHydrated()
    synchronized(lock) {
      snapshots.clear()
      enqueuedVersionById.clear()
      mutationVersion += 1L
    }
    return persistDirty(forceWrite = false)
  }

  private fun serializeSnapshots(items: Collection<Snapshot>): String? {
    if (items.isEmpty()) return null
    val arr = JSONArray()
    for (snap in items) {
      val obj = JSONObject()
      obj.put("snapshotId", snap.snapshotId)
      obj.put("sessionId", snap.sessionId)
      obj.put("ownerId", snap.ownerId)
      obj.put("accountGen", snap.accountGen)
      obj.put("unresolvedRetained", snap.unresolvedRetained)
      val sumArr = JSONArray()
      for (b in snap.remainingSummaries) {
        val bObj = JSONObject()
        bObj.put("clientId", b.clientId)
        bObj.put("sessionId", b.sessionId)
        bObj.put("exerciseEntryId", b.exerciseEntryId)
        val sArr = JSONArray()
        for (s in b.samples) sArr.put(JSONObject().put("t", s.t).put("bpm", s.bpm))
        bObj.put("samples", sArr)
        b.activeEnergyKcal?.let { bObj.put("activeEnergyKcal", it) }
        b.durationMinutes?.let { bObj.put("durationMinutes", it) }
        bObj.put("allowDetachedSync", b.allowDetachedSync)
        b.ownerId?.let { bObj.put("ownerId", it) }
        sumArr.put(bObj)
      }
      obj.put("remainingSummaries", sumArr)
      val unresArr = JSONArray()
      for (u in snap.unresolved) {
        val uObj = JSONObject()
        uObj.put("localId", u.localExerciseEntryId)
        uObj.put("clientId", u.clientId)
        val sArr = JSONArray()
        for (s in u.samples) sArr.put(JSONObject().put("t", s.t).put("bpm", s.bpm))
        uObj.put("samples", sArr)
        u.activeEnergyKcal?.let { uObj.put("activeEnergyKcal", it) }
        u.durationMinutes?.let { uObj.put("durationMinutes", it) }
        unresArr.put(uObj)
      }
      obj.put("unresolved", unresArr)
      val planArr = JSONArray()
      for (ex in snap.planExercises) {
        val pObj = JSONObject()
          .put("exerciseEntryId", ex.exerciseEntryId)
          .put("name", ex.name)
        ex.exerciseId?.trim()?.takeIf { it.isNotEmpty() }?.let { pObj.put("exerciseId", it) }
        planArr.put(pObj)
      }
      obj.put("planExercises", planArr)
      val baseObj = JSONObject()
      for ((localId, ids) in snap.baselineServerIdsByLocal) {
        val idArr = JSONArray()
        for (id in ids) idArr.put(id)
        baseObj.put(localId, idArr)
      }
      obj.put("baselineServerIdsByLocal", baseObj)
      val matchedArr = JSONArray()
      for (id in snap.alreadyMatchedServerIds) matchedArr.put(id)
      obj.put("alreadyMatchedServerIds", matchedArr)
      snap.stopIntent?.let { stop ->
        val stopObj = JSONObject()
        stopObj.put("stopClientId", stop.stopClientId)
        stopObj.put("finishedAtMs", stop.finishedAtMs)
        stopObj.put("elapsedSeconds", stop.elapsedSeconds)
        stopObj.put("sendPresetWaiting", stop.sendPresetWaiting)
        val csArr = JSONArray()
        for (cs in stop.completedSets) {
          val cObj = JSONObject()
          cObj.put("clientId", cs.clientId)
          cObj.put("sessionId", cs.sessionId)
          cObj.put("setId", cs.setId)
          cs.weightKg?.let { cObj.put("weightKg", it) }
          cs.reps?.let { cObj.put("reps", it) }
          cs.duration?.let { cObj.put("duration", it) }
          cs.distanceKm?.let { cObj.put("distanceKm", it) }
          cs.rpe?.let { cObj.put("rpe", it) }
          cObj.put("rpeOnly", cs.rpeOnly)
          cObj.put("completedAtMs", cs.completedAtMs)
          csArr.put(cObj)
        }
        stopObj.put("completedSets", csArr)
        obj.put("stopIntent", stopObj)
      }
      arr.put(obj)
    }
    return arr.toString()
  }

  private fun parseSnapshots(raw: String?): List<Snapshot> {
    if (raw.isNullOrBlank()) return emptyList()
    return try {
      val arr = JSONArray(raw)
      val result = ArrayList<Snapshot>(arr.length())
      for (i in 0 until arr.length()) {
        val obj = arr.optJSONObject(i) ?: continue
        val snapshotId = obj.optString("snapshotId", "").trim().ifEmpty { UUID.randomUUID().toString() }
        val sessionId = obj.optString("sessionId", "").trim()
        if (sessionId.isEmpty()) continue
        val ownerId = obj.optString("ownerId", "").trim()
        val accountGen = obj.optLong("accountGen", 0L)
        val unresolvedRetained = obj.optBoolean("unresolvedRetained", false)
        val summaries = mutableListOf<HeartRateBatch>()
        val sumArr = obj.optJSONArray("remainingSummaries")
        if (sumArr != null) {
          for (j in 0 until sumArr.length()) {
            val bObj = sumArr.optJSONObject(j) ?: continue
            val clientId = bObj.optString("clientId", "").trim().ifEmpty { UUID.randomUUID().toString() }
            val bSessionId = bObj.optString("sessionId", sessionId).trim()
            val entryId = bObj.optString("exerciseEntryId", "").trim()
            if (entryId.isEmpty()) continue
            val samples = mutableListOf<HeartRateSample>()
            val sArr = bObj.optJSONArray("samples")
            if (sArr != null) {
              for (k in 0 until sArr.length()) {
                val sObj = sArr.optJSONObject(k) ?: continue
                val t = sObj.optString("t", "").trim()
                val bpm = sObj.optDouble("bpm", Double.NaN)
                if (t.isNotEmpty() && bpm.isFinite()) samples.add(HeartRateSample(t = t, bpm = bpm))
              }
            }
            val kcal = if (bObj.has("activeEnergyKcal") && !bObj.isNull("activeEnergyKcal")) {
              bObj.optDouble("activeEnergyKcal", Double.NaN).takeIf { it.isFinite() && it > 0.0 }
            } else null
            val dur = if (bObj.has("durationMinutes") && !bObj.isNull("durationMinutes")) {
              bObj.optDouble("durationMinutes", Double.NaN).takeIf { it.isFinite() && it > 0.0 }
            } else null
            val bOwner = bObj.optString("ownerId", "").trim().ifEmpty { ownerId }.takeIf { it.isNotEmpty() }
            summaries.add(
              HeartRateBatch(
                clientId = clientId,
                sessionId = bSessionId,
                exerciseEntryId = entryId,
                samples = samples,
                activeEnergyKcal = kcal,
                durationMinutes = dur,
                allowDetachedSync = bObj.optBoolean("allowDetachedSync", true),
                ownerId = bOwner
              )
            )
          }
        }
        val unresolved = mutableListOf<WatchExerciseTelemetryAccumulator.UnresolvedWatchExerciseTelemetry>()
        val unresArr = obj.optJSONArray("unresolved")
        if (unresArr != null) {
          for (j in 0 until unresArr.length()) {
            val uObj = unresArr.optJSONObject(j) ?: continue
            val localId = uObj.optString("localId", "").trim()
            if (localId.isEmpty()) continue
            val clientId = uObj.optString("clientId", "").trim().ifEmpty { UUID.randomUUID().toString() }
            val samples = mutableListOf<HeartRateSample>()
            val sArr = uObj.optJSONArray("samples")
            if (sArr != null) {
              for (k in 0 until sArr.length()) {
                val sObj = sArr.optJSONObject(k) ?: continue
                val t = sObj.optString("t", "").trim()
                val bpm = sObj.optDouble("bpm", Double.NaN)
                if (t.isNotEmpty() && bpm.isFinite()) samples.add(HeartRateSample(t = t, bpm = bpm))
              }
            }
            val kcal = if (uObj.has("activeEnergyKcal") && !uObj.isNull("activeEnergyKcal")) {
              uObj.optDouble("activeEnergyKcal", Double.NaN).takeIf { it.isFinite() && it > 0.0 }
            } else null
            val dur = if (uObj.has("durationMinutes") && !uObj.isNull("durationMinutes")) {
              uObj.optDouble("durationMinutes", Double.NaN).takeIf { it.isFinite() && it > 0.0 }
            } else null
            unresolved.add(
              WatchExerciseTelemetryAccumulator.UnresolvedWatchExerciseTelemetry(
                localExerciseEntryId = localId,
                samples = samples,
                activeEnergyKcal = kcal,
                durationMinutes = dur,
                clientId = clientId
              )
            )
          }
        }
        val planExercises = mutableListOf<PlannedExercise>()
        val planArr = obj.optJSONArray("planExercises")
        if (planArr != null) {
          for (j in 0 until planArr.length()) {
            val pObj = planArr.optJSONObject(j) ?: continue
            val entryId = pObj.optString("exerciseEntryId", "").trim()
            if (entryId.isEmpty()) continue
            planExercises.add(
              PlannedExercise(
                exerciseEntryId = entryId,
                name = pObj.optString("name", ""),
                exerciseId = pObj.optString("exerciseId", "").trim().takeIf { it.isNotEmpty() },
                sets = emptyList()
              )
            )
          }
        }
        val baselines = HashMap<String, Set<String>>()
        val baseObj = obj.optJSONObject("baselineServerIdsByLocal")
        if (baseObj != null) {
          val keys = baseObj.keys()
          while (keys.hasNext()) {
            val localId = keys.next()
            val idArr = baseObj.optJSONArray(localId) ?: continue
            val set = HashSet<String>()
            for (k in 0 until idArr.length()) {
              idArr.optString(k, "").trim().takeIf { it.isNotEmpty() }?.let { set.add(it) }
            }
            baselines[localId] = set
          }
        }
        val matched = HashSet<String>()
        val matchedArr = obj.optJSONArray("alreadyMatchedServerIds")
        if (matchedArr != null) {
          for (j in 0 until matchedArr.length()) {
            matchedArr.optString(j, "").trim().takeIf { it.isNotEmpty() }?.let { matched.add(it) }
          }
        }
        val stopIntent = obj.optJSONObject("stopIntent")?.let { stopObj ->
          val stopClientId = stopObj.optString("stopClientId", "").trim()
          if (stopClientId.isEmpty()) {
            null
          } else {
            val completedSets = mutableListOf<CompletedSet>()
            val csArr = stopObj.optJSONArray("completedSets")
            if (csArr != null) {
              for (j in 0 until csArr.length()) {
                val cObj = csArr.optJSONObject(j) ?: continue
                val csClientId = cObj.optString("clientId", "").trim()
                val csSessionId = cObj.optString("sessionId", sessionId).trim()
                val csSetId = cObj.optString("setId", "").trim()
                if (csClientId.isEmpty() || csSetId.isEmpty()) continue
                val weightKg = if (cObj.has("weightKg") && !cObj.isNull("weightKg")) {
                  cObj.optDouble("weightKg", Double.NaN).takeIf { it.isFinite() }
                } else null
                val reps = if (cObj.has("reps") && !cObj.isNull("reps")) {
                  cObj.optDouble("reps", Double.NaN).takeIf { it.isFinite() }
                } else null
                val duration = if (cObj.has("duration") && !cObj.isNull("duration")) {
                  cObj.optInt("duration")
                } else null
                val distanceKm = if (cObj.has("distanceKm") && !cObj.isNull("distanceKm")) {
                  cObj.optDouble("distanceKm", Double.NaN).takeIf { it.isFinite() }
                } else null
                val rpe = if (cObj.has("rpe") && !cObj.isNull("rpe")) {
                  cObj.optDouble("rpe", Double.NaN).takeIf { it.isFinite() }
                } else null
                completedSets.add(
                  CompletedSet(
                    clientId = csClientId,
                    sessionId = csSessionId,
                    setId = csSetId,
                    weightKg = weightKg,
                    reps = reps,
                    duration = duration,
                    distanceKm = distanceKm,
                    rpe = rpe,
                    rpeOnly = cObj.optBoolean("rpeOnly", false),
                    completedAtMs = cObj.optLong("completedAtMs", 0L)
                  )
                )
              }
            }
            PendingStopIntent(
              stopClientId = stopClientId,
              completedSets = completedSets,
              finishedAtMs = stopObj.optLong("finishedAtMs", 0L),
              elapsedSeconds = stopObj.optInt("elapsedSeconds", 0),
              sendPresetWaiting = stopObj.optBoolean("sendPresetWaiting", false)
            )
          }
        }
        val parsed = Snapshot(
          snapshotId = snapshotId,
          sessionId = sessionId,
          ownerId = ownerId,
          accountGen = accountGen,
          remainingSummaries = summaries,
          unresolved = unresolved,
          unresolvedRetained = unresolvedRetained,
          planExercises = planExercises,
          baselineServerIdsByLocal = baselines,
          alreadyMatchedServerIds = matched,
          stopIntent = stopIntent
        )
        if (!isSettled(parsed)) {
          result.add(parsed)
        }
      }
      result
    } catch (_: Throwable) {
      emptyList()
    }
  }
}

/**
 * Tracks active elapsed time for HR-derived calorie accrual in the monotonic clock domain so
 * ticks, pauses (including delayed pause cutoffs from the phone), resumes, mid-interval exercise
 * transitions, flushes, and stops credit only actual active elapsed seconds to the exercise active
 * during each interval.
 */
internal class ActiveCalorieAccrualTracker {
  internal data class PauseSettlement(
    val creditExerciseId: String?,
    val creditKcal: Double,
    val trimmedByExercise: Map<String, Double>,
    val totalTrimmedKcal: Double
  )

  private data class SettledInterval(
    val exerciseEntryId: String?,
    val startMs: Long,
    var endMs: Long,
    var kcal: Double
  )

  var lastAccrualMs: Long = 0L
    private set
  var lastExerciseEntryId: String? = null
    private set
  private var isPausedState: Boolean = false
  private var appliedPauseCutoffMs: Long? = null
  private val settledIntervals = ArrayList<SettledInterval>()

  fun reset(nowMs: Long = 0L, isPaused: Boolean = false, exerciseEntryId: String? = null) {
    lastAccrualMs = if (!isPaused && nowMs > 0L) nowMs else 0L
    lastExerciseEntryId = exerciseEntryId
    isPausedState = isPaused
    appliedPauseCutoffMs = null
    settledIntervals.clear()
  }

  fun onResume(nowMs: Long, currentExerciseEntryId: String?) {
    lastAccrualMs = nowMs
    lastExerciseEntryId = currentExerciseEntryId
    isPausedState = false
    appliedPauseCutoffMs = null
  }

  /**
   * Suspends active accrual across sensor-owner preemption without clearing [settledIntervals],
   * so delayed pause cutoffs arriving while preempted can still trim pre-preemption intervals.
   */
  fun freezeForPreemption() {
    lastAccrualMs = 0L
  }

  /**
   * Clears pause state when a paused owner resumes while still preempted by another sensor owner,
   * leaving `lastAccrualMs = 0L` so nothing accrues until the owner regains hardware sensors.
   */
  fun markResumedWhilePreempted() {
    lastAccrualMs = 0L
    isPausedState = false
    appliedPauseCutoffMs = null
  }

  fun onPause(
    nowMs: Long,
    hrBpm: Double?,
    currentExerciseEntryId: String?,
    pauseCutoffMs: Long? = null
  ): PauseSettlement {
    val effectiveCutoffMs = pauseCutoffMs?.coerceAtMost(nowMs) ?: nowMs
    if (isPausedState) {
      if (
        pauseCutoffMs != null &&
        (appliedPauseCutoffMs == null || effectiveCutoffMs < appliedPauseCutoffMs!!)
      ) {
        val (trimmedByEx, totalTrimmed) = trimSettledAfter(effectiveCutoffMs)
        appliedPauseCutoffMs = effectiveCutoffMs
        return PauseSettlement(
          creditExerciseId = null,
          creditKcal = 0.0,
          trimmedByExercise = trimmedByEx,
          totalTrimmedKcal = totalTrimmed
        )
      }
      return PauseSettlement(
        creditExerciseId = null,
        creditKcal = 0.0,
        trimmedByExercise = emptyMap(),
        totalTrimmedKcal = 0.0
      )
    }

    val (creditEx, creditKcal) = if (lastAccrualMs > 0L && effectiveCutoffMs < lastAccrualMs) {
      null to 0.0
    } else {
      settle(
        nowMs = effectiveCutoffMs,
        hrBpm = hrBpm,
        isPaused = false,
        currentExerciseEntryId = currentExerciseEntryId
      )
    }
    val (trimmedByEx, totalTrimmed) = trimSettledAfter(effectiveCutoffMs)
    lastAccrualMs = 0L
    lastExerciseEntryId = currentExerciseEntryId
    isPausedState = true
    appliedPauseCutoffMs = effectiveCutoffMs
    return PauseSettlement(
      creditExerciseId = creditEx,
      creditKcal = creditKcal,
      trimmedByExercise = trimmedByEx,
      totalTrimmedKcal = totalTrimmed
    )
  }

  fun settle(
    nowMs: Long,
    hrBpm: Double?,
    isPaused: Boolean,
    currentExerciseEntryId: String?
  ): Pair<String?, Double> {
    if (isPaused) {
      lastAccrualMs = 0L
      lastExerciseEntryId = currentExerciseEntryId
      isPausedState = true
      return null to 0.0
    }
    isPausedState = false
    appliedPauseCutoffMs = null
    if (lastAccrualMs > 0L && nowMs < lastAccrualMs) {
      return null to 0.0
    }
    if (hrBpm == null || !hrBpm.isFinite()) {
      lastAccrualMs = nowMs
      lastExerciseEntryId = currentExerciseEntryId
      return null to 0.0
    }
    if (lastAccrualMs <= 0L) {
      lastAccrualMs = nowMs
      lastExerciseEntryId = currentExerciseEntryId
      return null to 0.0
    }
    val prevAccrualMs = lastAccrualMs
    val dtMs = nowMs - prevAccrualMs
    val creditExerciseId = lastExerciseEntryId ?: currentExerciseEntryId
    lastAccrualMs = nowMs
    lastExerciseEntryId = currentExerciseEntryId
    if (dtMs == 0L) return creditExerciseId to 0.0
    val dtSec = dtMs / 1000.0
    val kcalPerMin = ((hrBpm - 60.0).coerceAtLeast(25.0)) * 0.085
    val kcal = kcalPerMin * (dtSec / 60.0)
    if (kcal > 0.0) {
      settledIntervals.add(
        SettledInterval(
          exerciseEntryId = creditExerciseId,
          startMs = prevAccrualMs,
          endMs = nowMs,
          kcal = kcal
        )
      )
    }
    return creditExerciseId to kcal
  }

  private fun trimSettledAfter(cutoffMs: Long): Pair<Map<String, Double>, Double> {
    var totalTrimmed = 0.0
    val trimmedByExercise = LinkedHashMap<String, Double>()
    for (i in settledIntervals.lastIndex downTo 0) {
      val interval = settledIntervals[i]
      if (interval.endMs <= cutoffMs) break
      val trimKcal = if (interval.startMs >= cutoffMs) {
        settledIntervals.removeAt(i)
        interval.kcal
      } else {
        val totalMs = (interval.endMs - interval.startMs).toDouble()
        val overlapMs = (interval.endMs - cutoffMs).toDouble()
        val fraction = if (totalMs > 0.0) (overlapMs / totalMs).coerceIn(0.0, 1.0) else 0.0
        val part = interval.kcal * fraction
        interval.endMs = cutoffMs
        interval.kcal = (interval.kcal - part).coerceAtLeast(0.0)
        part
      }
      if (trimKcal > 0.0) {
        totalTrimmed += trimKcal
        val exId = interval.exerciseEntryId
        if (!exId.isNullOrBlank()) {
          trimmedByExercise[exId] = (trimmedByExercise[exId] ?: 0.0) + trimKcal
        }
      }
    }
    return trimmedByExercise to totalTrimmed
  }
}
