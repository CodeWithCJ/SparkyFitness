package com.sparkyapps.sparkyfitness.wear

import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round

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
  val restBeforeSeconds: Int
)

/**
 * Mirrors `RestRule.swift` and `restSecBeforeNextSet` in `activeWorkoutStore.ts`:
 * - 0 when the next set is a drop set;
 * - 0 when the next set is another member of the same superset run in the same round;
 * - otherwise the completed set's own rest (`ownRestSeconds`), falling back to
 *   `next.restBeforeSeconds` when an older phone omitted `restAfterSeconds`.
 */
object RestRule {
  fun restAfter(completed: RestStepFacts, next: RestStepFacts): Int {
    val own = completed.ownRestSeconds ?: return next.restBeforeSeconds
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
    val durationMinutes: Double?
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
  private var activeExerciseEntryId: String? = null
  private var lastObservedMs: Long = -1L
  private var wasPaused: Boolean = false
  private var appliedPauseCutoffMs: Long? = null
  private val buckets = LinkedHashMap<String, EntryBucket>()
  private val idAliases = HashMap<String, String>()
  private val creditedIntervals = ArrayList<CreditedInterval>()

  fun startSession(
    sessionId: String,
    activeExerciseEntryId: String?,
    startedAtMs: Long,
    isPaused: Boolean = false
  ) = synchronized(lock) {
    this.sessionId = sessionId.trim().takeIf { it.isNotEmpty() }
    this.idAliases.clear()
    this.creditedIntervals.clear()
    this.activeExerciseEntryId = normalizeEntryKey(activeExerciseEntryId)
    this.lastObservedMs = startedAtMs.coerceAtLeast(0L)
    this.wasPaused = isPaused
    this.appliedPauseCutoffMs = null
    buckets.clear()
  }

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
    activeExerciseEntryId = resolveEntryKeyLocked(exerciseEntryId)
    lastObservedMs = max(lastObservedMs, nowMs)
    wasPaused = isPaused
  }

  fun recordBatch(
    exerciseEntryId: String,
    samples: List<HeartRateSample>,
    activeEnergyKcal: Double?
  ) = synchronized(lock) {
    if (sessionId == null) return@synchronized
    val cleanId = resolveEntryKeyLocked(exerciseEntryId) ?: return@synchronized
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
              durationMinutes = durationMin
            )
          )
        }
      }
      resolved to unresolved
    }

  fun clear() = synchronized(lock) {
    sessionId = null
    activeExerciseEntryId = null
    lastObservedMs = -1L
    wasPaused = false
    appliedPauseCutoffMs = null
    buckets.clear()
    idAliases.clear()
    creditedIntervals.clear()
  }

  private fun creditIntervalLocked(entryId: String, startMs: Long, endMs: Long) {
    if (endMs <= startMs) return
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
internal fun matchReconciledWatchExercises(
  prevLocal: List<Pair<String, String>>,
  newlyAddedServer: List<Pair<String, String>>
): List<Pair<String, String>> {
  if (prevLocal.isEmpty() || newlyAddedServer.isEmpty()) return emptyList()
  val remainingServer = newlyAddedServer.toMutableList()
  val unmatchedLocal = mutableListOf<Pair<String, String>>()
  val matches = mutableListOf<Pair<String, String>>()

  for (local in prevLocal) {
    val localName = local.second.trim()
    val byNameIdx = remainingServer.indexOfFirst { (_, serverName) ->
      serverName.trim().equals(localName, ignoreCase = true)
    }
    if (byNameIdx >= 0) {
      val matched = remainingServer.removeAt(byNameIdx)
      matches.add(local.first to matched.first)
    } else {
      unmatchedLocal.add(local)
    }
  }

  if (unmatchedLocal.isNotEmpty() && unmatchedLocal.size == remainingServer.size) {
    for (i in unmatchedLocal.indices) {
      matches.add(unmatchedLocal[i].first to remainingServer[i].first)
    }
  }

  return matches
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
  alreadyMatchedServerIds: Set<String> = emptySet()
): List<Pair<String, String>> {
  val nextIds = nextExercises.map { it.exerciseEntryId }.toSet()
  val prevLocal = prevExercises
    .filter { ex ->
      ex.exerciseEntryId.startsWith("watch_ex_") &&
        !nextIds.contains(ex.exerciseEntryId)
    }
    .map { it.exerciseEntryId to it.name }
  if (prevLocal.isEmpty()) return emptyList()
  val prevIds = prevExercises.map { it.exerciseEntryId }.toSet()
  val baselines = prevLocal.associate { (localId, _) ->
    localId to (baselineServerIdsByLocal[localId] ?: prevIds)
  }
  val candidateServer = nextExercises
    .filter { ex ->
      WatchTelemetryPayloadBuilder.isValidUuid(ex.exerciseEntryId) &&
        !alreadyMatchedServerIds.contains(ex.exerciseEntryId) &&
        baselines.values.any { baseline -> !baseline.contains(ex.exerciseEntryId) }
    }
    .map { it.exerciseEntryId to it.name }
  if (candidateServer.isEmpty()) return emptyList()
  return matchReconciledWatchExercisesWithBaselines(prevLocal, candidateServer, baselines)
}

/**
 * Per-item baseline-aware two-pass matcher so an overlap state (where both a `watch_ex_*`
 * placeholder and its server replacement UUID appear together in one plan snapshot) still
 * matches the replacement UUID once `watch_ex_*` disappears, while excluding server UUIDs
 * that already existed before that local exercise was added.
 */
internal fun matchReconciledWatchExercisesWithBaselines(
  prevLocal: List<Pair<String, String>>,
  candidateServer: List<Pair<String, String>>,
  baselineServerIdsByLocal: Map<String, Set<String>>
): List<Pair<String, String>> {
  if (prevLocal.isEmpty() || candidateServer.isEmpty()) return emptyList()
  val remainingServer = candidateServer.toMutableList()
  val unmatchedLocal = mutableListOf<Pair<String, String>>()
  val matches = mutableListOf<Pair<String, String>>()

  for (local in prevLocal) {
    val baseline = baselineServerIdsByLocal[local.first].orEmpty()
    val localName = local.second.trim()
    val byNameIdx = remainingServer.indexOfFirst { (serverId, serverName) ->
      !baseline.contains(serverId) &&
        serverName.trim().equals(localName, ignoreCase = true)
    }
    if (byNameIdx >= 0) {
      val matched = remainingServer.removeAt(byNameIdx)
      matches.add(local.first to matched.first)
    } else {
      unmatchedLocal.add(local)
    }
  }

  if (unmatchedLocal.isNotEmpty()) {
    val eligibleRemaining = remainingServer.filter { (serverId, _) ->
      unmatchedLocal.any { (localId, _) ->
        !baselineServerIdsByLocal[localId].orEmpty().contains(serverId)
      }
    }
    if (
      unmatchedLocal.size == eligibleRemaining.size &&
      unmatchedLocal.indices.all { i ->
        !baselineServerIdsByLocal[unmatchedLocal[i].first].orEmpty()
          .contains(eligibleRemaining[i].first)
      }
    ) {
      for (i in unmatchedLocal.indices) {
        matches.add(unmatchedLocal[i].first to eligibleRemaining[i].first)
      }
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
  private val savePersisted: (String?) -> Boolean = { true }
) {
  private data class PendingItem(
    val name: String,
    val telemetry: WatchExerciseTelemetryAccumulator.UnresolvedWatchExerciseTelemetry,
    val baselineServerIds: Set<String>
  )

  private data class Entry(
    val sessionId: String,
    val ownerId: String,
    val accountGen: Long,
    val matchedServerIds: MutableSet<String>,
    val pending: LinkedHashMap<String, PendingItem>
  )

  private val lock = Any()
  private val bySession = LinkedHashMap<String, Entry>()

  init {
    synchronized(lock) {
      hydrateLocked(loadPersisted())
    }
  }

  fun retain(
    sessionId: String,
    planExercises: List<PlannedExercise>,
    unresolved: List<WatchExerciseTelemetryAccumulator.UnresolvedWatchExerciseTelemetry>,
    baselineServerIdsByLocal: Map<String, Set<String>> = emptyMap(),
    alreadyMatchedServerIds: Set<String> = emptySet(),
    ownerId: String = "",
    accountGen: Long = 0L
  ): Boolean = synchronized(lock) {
    if (unresolved.isEmpty()) {
      val removed = bySession.remove(sessionId) != null
      return@synchronized if (removed) persistLocked() else true
    }
    val namesById = planExercises.associate { it.exerciseEntryId to it.name }
    val fallbackKnownServerIds = planExercises
      .map { it.exerciseEntryId }
      .filter { WatchTelemetryPayloadBuilder.isValidUuid(it) }
      .toSet()
    val pendingMap = LinkedHashMap<String, PendingItem>()
    for (item in unresolved) {
      val baseline = baselineServerIdsByLocal[item.localExerciseEntryId] ?: fallbackKnownServerIds
      pendingMap[item.localExerciseEntryId] = PendingItem(
        name = namesById[item.localExerciseEntryId] ?: "",
        telemetry = item,
        baselineServerIds = baseline
      )
    }
    bySession.remove(sessionId)
    bySession[sessionId] = Entry(
      sessionId = sessionId,
      ownerId = ownerId.trim(),
      accountGen = accountGen,
      matchedServerIds = HashSet(alreadyMatchedServerIds),
      pending = pendingMap
    )
    while (bySession.size > maxSessions) {
      val oldest = bySession.keys.firstOrNull() ?: break
      bySession.remove(oldest)
    }
    persistLocked()
  }

  fun resolveFromPlanUpdate(
    sessionId: String,
    nextExercises: List<PlannedExercise>,
    ownerId: String? = null,
    accountGen: Long? = null,
    acceptResolved: (List<HeartRateBatch>) -> Boolean = { true }
  ): List<HeartRateBatch> = synchronized(lock) {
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
    val entry = bySession[sessionId] ?: return@synchronized emptyList()
    if (accountGen != null && entry.accountGen != accountGen) {
      return@synchronized emptyList()
    }
    if (!cleanOwner.isNullOrEmpty() && entry.ownerId.isNotEmpty() && entry.ownerId != cleanOwner) {
      return@synchronized emptyList()
    }
    val nextIds = nextExercises.map { it.exerciseEntryId }.toSet()
    val removedLocal = entry.pending
      .filterKeys { localId -> !nextIds.contains(localId) }
      .map { (localId, item) -> localId to item.name }
    if (removedLocal.isEmpty()) return@synchronized emptyList()
    val baselines = removedLocal.associate { (localId, _) ->
      localId to (entry.pending[localId]?.baselineServerIds.orEmpty() + entry.matchedServerIds)
    }
    val candidateServer = nextExercises
      .filter { ex ->
        WatchTelemetryPayloadBuilder.isValidUuid(ex.exerciseEntryId) &&
          !entry.matchedServerIds.contains(ex.exerciseEntryId) &&
          baselines.values.any { baseline -> !baseline.contains(ex.exerciseEntryId) }
      }
      .map { it.exerciseEntryId to it.name }
    if (candidateServer.isEmpty()) return@synchronized emptyList()
    val matches = matchReconciledWatchExercisesWithBaselines(removedLocal, candidateServer, baselines)
    if (matches.isEmpty()) return@synchronized emptyList()
    val batches = ArrayList<HeartRateBatch>(matches.size)
    val resolvedLocalIds = ArrayList<Pair<String, String>>(matches.size)
    for ((localId, serverId) in matches) {
      val item = entry.pending[localId]?.telemetry ?: continue
      resolvedLocalIds.add(localId to serverId)
      batches.add(
        HeartRateBatch(
          clientId = UUID.randomUUID().toString(),
          sessionId = entry.sessionId,
          exerciseEntryId = serverId,
          samples = item.samples,
          activeEnergyKcal = item.activeEnergyKcal,
          durationMinutes = item.durationMinutes,
          allowDetachedSync = true,
          ownerId = entry.ownerId.takeIf { it.isNotEmpty() }
        )
      )
    }
    if (batches.isEmpty()) return@synchronized emptyList()
    // Retain entries until downstream durable queue intake confirms acceptance.
    if (!acceptResolved(batches)) return@synchronized emptyList()
    for ((localId, serverId) in resolvedLocalIds) {
      entry.pending.remove(localId)
      entry.matchedServerIds.add(serverId)
    }
    if (entry.pending.isEmpty()) {
      bySession.remove(sessionId)
    }
    persistLocked()
    batches
  }

  fun hasPending(sessionId: String): Boolean = synchronized(lock) {
    bySession[sessionId]?.pending?.isNotEmpty() == true
  }

  fun removeSession(sessionId: String) = synchronized(lock) {
    if (bySession.remove(sessionId) != null) {
      persistLocked()
    }
  }

  fun pruneRetired(retiredThroughGeneration: Long) = synchronized(lock) {
    val removed = bySession.entries.removeIf { (_, entry) ->
      entry.accountGen <= retiredThroughGeneration
    }
    if (removed) {
      persistLocked()
    }
  }

  fun clear() = synchronized(lock) {
    bySession.clear()
    persistLocked()
  }

  private fun persistLocked(): Boolean {
    if (bySession.isEmpty()) {
      return savePersisted(null)
    }
    val arr = JSONArray()
    for (entry in bySession.values) {
      val obj = JSONObject()
      obj.put("sessionId", entry.sessionId)
      obj.put("ownerId", entry.ownerId)
      obj.put("accountGen", entry.accountGen)
      val matchedArr = JSONArray()
      for (id in entry.matchedServerIds) matchedArr.put(id)
      obj.put("matchedServerIds", matchedArr)
      val pendingArr = JSONArray()
      for ((localId, item) in entry.pending) {
        val pObj = JSONObject()
        pObj.put("localId", localId)
        pObj.put("name", item.name)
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
      arr.put(obj)
    }
    return savePersisted(arr.toString())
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
        val pendingMap = LinkedHashMap<String, PendingItem>()
        val pendingArr = obj.optJSONArray("pending")
        if (pendingArr != null) {
          for (j in 0 until pendingArr.length()) {
            val pObj = pendingArr.optJSONObject(j) ?: continue
            val localId = pObj.optString("localId", "").trim()
            if (localId.isEmpty()) continue
            val name = pObj.optString("name", "")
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
            pendingMap[localId] = PendingItem(
              name = name,
              telemetry = WatchExerciseTelemetryAccumulator.UnresolvedWatchExerciseTelemetry(
                localExerciseEntryId = localId,
                samples = samples,
                activeEnergyKcal = kcal,
                durationMinutes = durationMin
              ),
              baselineServerIds = baselines
            )
          }
        }
        if (pendingMap.isNotEmpty()) {
          bySession[sessionId] = Entry(
            sessionId = sessionId,
            ownerId = ownerId,
            accountGen = accountGen,
            matchedServerIds = matched,
            pending = pendingMap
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
