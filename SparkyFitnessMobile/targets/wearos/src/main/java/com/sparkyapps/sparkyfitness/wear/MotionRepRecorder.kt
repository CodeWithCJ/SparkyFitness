package com.sparkyapps.sparkyfitness.wear

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Handler
import android.os.HandlerThread
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * Reads the wrist while a set the phone asked to count is open, and suggests the
 * number of reps (#2758). Readings stay in memory and are dropped with the set.
 */
class MotionRepRecorder(
  context: Context,
  private val store: WorkoutSessionStore,
  /** Tells the phone, which shows the same count. */
  private val onCount: (setId: String, reps: Int) -> Unit
) {
  private val sensorManager = context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
  private var thread: HandlerThread? = null
  private var listener: SensorEventListener? = null
  /** Readings of sets not logged yet, so looking away does not lose them. */
  private val listeners = mutableMapOf<Pair<String, String>, SetListener>()
  private var workout: String? = null

  fun start() {
    scope.launch { store.repCountingSetIds().collect { record(it) } }
  }

  private fun record(next: Pair<String, String>?) {
    stop()
    store.setCountingSetId(null)
    if (next == null) return
    val setId = next.first
    // A new workout reuses nothing, even when its set ids repeat.
    val current = store.plan.value?.let { "${it.sessionId}|${store.workoutStartedAtMs.value}" }
    if (current != workout) {
      workout = current
      listeners.clear()
    }
    // A logged set starts over if it is undone.
    listeners.keys.removeAll { it.first in store.completedSetIdsFlow.value }
    val manager = sensorManager ?: return
    val acceleration = manager.getDefaultSensor(Sensor.TYPE_LINEAR_ACCELERATION) ?: return
    val gyroscope = manager.getDefaultSensor(Sensor.TYPE_GYROSCOPE)
    val sensorThread = HandlerThread("rep-counting").also { it.start() }
    val handler = Handler(sensorThread.looper)
    val setListener = listeners.getOrPut(next) { SetListener(setId) }
    manager.registerListener(setListener, acceleration, SAMPLE_PERIOD_US, handler)
    gyroscope?.let { manager.registerListener(setListener, it, SAMPLE_PERIOD_US, handler) }
    store.setCountingSetId(setId)
    thread = sensorThread
    listener = setListener
  }

  private fun stop() {
    listener?.let { sensorManager?.unregisterListener(it) }
    thread?.quitSafely()
    listener = null
    thread = null
  }

  /** One per set, so a late reading can never count towards the next one. */
  private inner class SetListener(private val setId: String) : SensorEventListener {
    private val samples = ArrayList<MotionSample>()
    private var turning = floatArrayOf(0f, 0f, 0f)
    private var lastRawMs = 0.0
    private var skippedMs = 0.0

    override fun onSensorChanged(event: SensorEvent) {
      if (event.sensor.type == Sensor.TYPE_GYROSCOPE) {
        turning = event.values.copyOf()
        return
      }
      if (store.isWorkoutPaused()) return
      val rawMs = event.timestamp / 1_000_000.0
      if (lastRawMs > 0 && rawMs - lastRawMs > 500) skippedMs += rawMs - lastRawMs - 20
      lastRawMs = rawMs
      samples.add(
        MotionSample(
          timeMs = rawMs - skippedMs,
          ax = event.values[0] / GRAVITY,
          ay = event.values[1] / GRAVITY,
          az = event.values[2] / GRAVITY,
          rx = turning[0].toDouble(),
          ry = turning[1].toDouble(),
          rz = turning[2].toDouble()
        )
      )
      // The latest readings only, so a long wait before the set does not stop
      // the count.
      if (samples.size > MAX_SAMPLES) samples.subList(0, 500).clear()
      if (samples.size % ESTIMATE_EVERY != 0) return
      val estimate = MotionRepCounter.estimate(samples)
      if (!estimate.certain) return
      scope.launch {
        store.suggestReps(estimate.reps, setId)
        store.suggestedRepsFlow.value[setId]?.let { onCount(setId, it) }
      }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
  }

  private companion object {
    const val SAMPLE_PERIOD_US = 20_000
    const val ESTIMATE_EVERY = 100
    const val MAX_SAMPLES = 9000
    const val GRAVITY = 9.80665
  }
}
