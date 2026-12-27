package com.sparkyapps.sparkyfitness.wear

import java.util.Locale
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

// Line-for-line copy of shared/src/repCounting/motionCounter.ts. All copies run the
// fixtures in shared/fixtures/repCounting/motion, so change them together.

/** One reading: acceleration without gravity in g, turning speed in radians a second. */
data class MotionSample(
  val timeMs: Double,
  val ax: Double,
  val ay: Double,
  val az: Double,
  val rx: Double,
  val ry: Double,
  val rz: Double
)

data class MotionEstimate(
  val reps: Int,
  /** Usual time for one rep, or 0 when none was found. */
  val periodMs: Int,
  /** False: show the planned reps instead. */
  val certain: Boolean
)

object MotionRepCounter {
  const val STEP_MS = 40
  private const val SMOOTH_STEPS = 6
  private const val TREND_STEPS = 150
  private const val MIN_LAG = 20
  private const val MAX_LAG = 200
  private const val MIN_REPS = 3
  private const val MIN_CORRELATION = 0.45

  /** Below these a channel is only noise. */
  private const val MIN_ACCEL_SPREAD = 0.04
  private const val MIN_TURN_SPREAD = 0.15
  private const val STILL_GAP_MS = 4000.0
  private const val STILL_ACCEL = 0.08
  private const val STILL_TURN = 0.5

  private val NONE = MotionEstimate(0, 0, false)

  private val CHANNELS: List<Pair<(MotionSample) -> Double, Double>> = listOf(
    Pair({ s: MotionSample -> s.ax }, MIN_ACCEL_SPREAD),
    Pair({ s: MotionSample -> s.ay }, MIN_ACCEL_SPREAD),
    Pair({ s: MotionSample -> s.az }, MIN_ACCEL_SPREAD),
    Pair({ s: MotionSample -> s.rx }, MIN_TURN_SPREAD),
    Pair({ s: MotionSample -> s.ry }, MIN_TURN_SPREAD),
    Pair({ s: MotionSample -> s.rz }, MIN_TURN_SPREAD)
  )

  /** One value every 40 ms: the average of what arrived in that slot. */
  private fun resample(samples: List<MotionSample>, value: (MotionSample) -> Double): DoubleArray {
    val start = samples[0].timeMs
    val out = ArrayList<Double>()
    var sum = 0.0
    var n = 0
    var slot = 0
    for (sample in samples) {
      val at = floor((sample.timeMs - start) / STEP_MS).toInt()
      while (at > slot) {
        out.add(if (n > 0) sum / n else (out.lastOrNull() ?: 0.0))
        sum = 0.0
        n = 0
        slot += 1
      }
      sum += value(sample)
      n += 1
    }
    if (n > 0) out.add(sum / n)
    return out.toDoubleArray()
  }

  private fun movingAverage(values: DoubleArray, width: Int): DoubleArray {
    val half = width shr 1
    return DoubleArray(values.size) { i ->
      val from = max(0, i - half)
      val to = min(values.size - 1, i + half)
      var sum = 0.0
      for (j in from..to) sum += values[j]
      sum / (to - from + 1)
    }
  }

  /** Removes jitter, then slow drift. */
  private fun clean(values: DoubleArray): DoubleArray {
    val smooth = movingAverage(values, SMOOTH_STEPS)
    val trend = movingAverage(smooth, TREND_STEPS)
    return DoubleArray(smooth.size) { smooth[it] - trend[it] }
  }

  private fun spread(values: DoubleArray): Double {
    var sum = 0.0
    for (v in values) sum += v * v
    return sqrt(sum / values.size)
  }

  private fun correlation(values: DoubleArray, lag: Int): Double {
    var dot = 0.0
    var a = 0.0
    var b = 0.0
    var i = 0
    while (i + lag < values.size) {
      dot += values[i] * values[i + lag]
      a += values[i] * values[i]
      b += values[i + lag] * values[i + lag]
      i += 1
    }
    return if (a > 0 && b > 0) dot / sqrt(a * b) else 0.0
  }

  /** The repeat length: the first strong peak, so two reps are not read as one. */
  private fun repeatLag(values: DoubleArray): Pair<Int, Double> {
    val top = min(MAX_LAG, values.size / 2)
    val scores = DoubleArray(top + 2) { lag -> if (lag < MIN_LAG - 1) 0.0 else correlation(values, lag) }
    val peaks = ArrayList<Int>()
    for (lag in MIN_LAG..top) {
      if (scores[lag] >= scores[lag - 1] && scores[lag] > scores[lag + 1]) peaks.add(lag)
    }
    if (peaks.isEmpty()) return Pair(0, 0.0)
    val best = peaks.maxOf { scores[it] }
    val lag = peaks.first { scores[it] >= best * 0.85 }
    return Pair(lag, scores[lag])
  }

  /** Peaks at least most of a rep apart and clearly above the middle. */
  private fun countPeaks(values: DoubleArray, lag: Int): Int {
    val floorValue = spread(values) * 0.5
    val apart = floor(lag * 0.6).toInt()
    val peaks = ArrayList<Int>()
    var i = 1
    while (i + 1 < values.size) {
      val value = values[i]
      if (!(value < floorValue || value < values[i - 1] || value <= values[i + 1])) {
        val last = peaks.lastOrNull()
        if (last == null || i - last >= apart) peaks.add(i)
        else if (value > values[last]) peaks[peaks.size - 1] = i
      }
      i += 1
    }
    return peaks.size
  }

  /** The part of the set where the wrist is really moving. */
  private fun activeSpan(values: DoubleArray): Pair<Int, Int> {
    val level = movingAverage(DoubleArray(values.size) { abs(values[it]) }, TREND_STEPS / 2)
    val floorValue = (level.maxOrNull() ?: 0.0) * 0.3
    var from = 0
    var to = level.size - 1
    while (from < to && level[from] < floorValue) from += 1
    while (to > from && level[to] < floorValue) to -= 1
    return Pair(from, to + 1)
  }

  /** Reps in everything recorded since the set began. */
  /** Stretches of movement, split wherever the wrist was still for a while. */
  private fun movingBlocks(samples: List<MotionSample>): List<IntRange> {
    val blocks = mutableListOf<IntRange>()
    var first = 0
    var last = -1
    samples.forEachIndexed { i, s ->
      val still = sqrt(s.ax * s.ax + s.ay * s.ay + s.az * s.az) < STILL_ACCEL &&
        sqrt(s.rx * s.rx + s.ry * s.ry + s.rz * s.rz) < STILL_TURN
      if (still) return@forEachIndexed
      if (last >= 0 && s.timeMs - samples[last].timeMs >= STILL_GAP_MS) {
        blocks.add(first..last)
        first = i
      }
      last = i
    }
    blocks.add(first..samples.lastIndex)
    return blocks
  }

  /**
   * Reps in the latest steady stretch since the set began, so a later jolt or
   * the walk before it is not added to the set.
   */
  fun estimate(samples: List<MotionSample>): MotionEstimate {
    val blocks = movingBlocks(samples)
    var latest = NONE
    for (i in blocks.indices.reversed()) {
      val found = estimateBlock(samples.subList(blocks[i].first, blocks[i].last + 1))
      if (found.certain) return found
      if (i == blocks.lastIndex) latest = found
    }
    return latest
  }

  private fun estimateBlock(samples: List<MotionSample>): MotionEstimate {
    if (samples.size < 2) return NONE
    var bestValues: DoubleArray? = null
    var bestLag = 0
    var bestScore = 0.0
    for ((channel, minSpread) in CHANNELS) {
      val cleaned = clean(resample(samples, channel))
      if (cleaned.size < MIN_LAG * MIN_REPS) return NONE
      val (from, to) = activeSpan(cleaned)
      val values = cleaned.copyOfRange(from, to)
      if (values.size < MIN_LAG * MIN_REPS || spread(values) < minSpread) continue
      val (lag, score) = repeatLag(values)
      if (lag > 0 && (bestValues == null || score > bestScore + 1e-9)) {
        bestValues = values
        bestLag = lag
        bestScore = score
      }
    }
    val values = bestValues ?: return NONE
    if (bestScore < MIN_CORRELATION) return NONE
    val reps = countPeaks(values, bestLag)
    if (reps < MIN_REPS) return NONE
    return MotionEstimate(
      reps = reps,
      periodMs = bestLag * STEP_MS,
      certain = abs(reps - values.size.toDouble() / bestLag) <= 1.25
    )
  }
}

/** Kept the same as `watchCanCount` in shared/src/repCounting/exerciseDefaults.ts. */
private val WRIST_STAYS_STILL = Regex(
  "\\b(leg (press(es)?|extensions?|curls?|raises?)|hamstring curls?|calf|push[\\s-]?ups?|press[\\s-]?ups?|" +
    "planks?|hip thrusts?|glute bridges?|ankle|neck|hold|walk|run|cycling|bike)\\b"
)

/** False where the wrist barely moves, so the watch must not guess a number. */
fun watchCanCount(exerciseName: String): Boolean =
  !WRIST_STAYS_STILL.containsMatchIn(exerciseName.lowercase(Locale.ROOT))
