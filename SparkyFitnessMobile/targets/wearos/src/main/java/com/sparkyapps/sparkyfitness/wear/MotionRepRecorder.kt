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
class MotionRepRecorder(context: Context, private val store: WorkoutSessionStore) {
  private val sensorManager = context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
  private var thread: HandlerThread? = null
  private var listener: SensorEventListener? = null
  private val recorded = mutableSetOf<String>()

  fun start() {
    scope.launch { store.repCountingSetIds().collect { record(it) } }
  }

  private fun record(setId: String?) {
    stop()
    if (setId == null) return
    // Coming back to a set would count only what follows, so offer none.
    if (!recorded.add(setId)) {
      store.clearSuggestedReps(setId)
      return
    }
    val manager = sensorManager ?: return
    val acceleration = manager.getDefaultSensor(Sensor.TYPE_LINEAR_ACCELERATION) ?: return
    val gyroscope = manager.getDefaultSensor(Sensor.TYPE_GYROSCOPE)
    val sensorThread = HandlerThread("rep-counting").also { it.start() }
    val handler = Handler(sensorThread.looper)
    val setListener = SetListener(setId)
    manager.registerListener(setListener, acceleration, SAMPLE_PERIOD_US, handler)
    gyroscope?.let { manager.registerListener(setListener, it, SAMPLE_PERIOD_US, handler) }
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
    private var dropped = false

    override fun onSensorChanged(event: SensorEvent) {
      if (event.sensor.type == Sensor.TYPE_GYROSCOPE) {
        turning = event.values.copyOf()
        return
      }
      // Past the limit a count would cover only part of the set.
      if (samples.size >= MAX_SAMPLES) {
        if (!dropped) scope.launch { store.clearSuggestedReps(setId) }
        dropped = true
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
      if (samples.size % ESTIMATE_EVERY != 0) return
      val estimate = MotionRepCounter.estimate(samples)
      if (estimate.certain) scope.launch { store.suggestReps(estimate.reps, setId) }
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
