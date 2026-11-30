package expo.modules.watchconnectivity

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.KeyEvent
import android.view.ViewConfiguration
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private const val MEDIA_TAG = "PhoneMediaBridge"
private const val MEDIA_PREFS_NAME = "sparky_phone_media_bridge"
private const val KEY_SNAPSHOT_EPOCH = "snapshot_epoch"
private const val VOLUME_CHANGED_ACTION = "android.media.VOLUME_CHANGED_ACTION"
private const val EXTRA_VOLUME_STREAM_TYPE = "android.media.EXTRA_VOLUME_STREAM_TYPE"
private const val AUTO_STOP_OBSERVING_MS = 15 * 60_000L
private const val FOLLOW_UP_SYNC_DELAY_MS = 350L
private const val PLAY_PAUSE_DOUBLE_TAP_BUFFER_MS = 100L

/**
 * Bridges handset media playback state and transport/volume controls to the
 * Wear OS companion app using [AudioManager] with zero extra permissions.
 *
 * Scope & intentional Android limitations (without Notification Access or
 * `MEDIA_CONTENT_CONTROL`, which are omitted so GitHub sideload APKs are not
 * blocked by Google Play Protect Enhanced Fraud Protection):
 * - Volume adjustments and volume snapshots target local handset `STREAM_MUSIC`
 *   only; remote/Cast `VolumeProvider` routes and remote playback state are not
 *   observable without Notification Access (use Wear OS system media controls
 *   for remote Cast playback).
 * - Transport commands dispatch media key events via [AudioManager]; direct
 *   session-aware `pause()` during `STATE_BUFFERING` is unavailable without
 *   Notification Access. Rapid `playPause` taps inside Android's media-button
 *   double-tap window are suppressed so two taps never trigger `onSkipToNext()`.
 */
internal object PhoneMediaBridge {
  private val mainHandler = Handler(Looper.getMainLooper())
  private val playPauseDoubleTapGuardMs: Long
    get() = maxOf(ViewConfiguration.getDoubleTapTimeout().toLong(), 300L) +
      PLAY_PAUSE_DOUBLE_TAP_BUFFER_MS

  private var observing = false
  private var observationGeneration = 0L
  private var activeVisitEpoch = 0L
  private var activeVisitId = 0L
  private var activeVisitStopped = false
  private var snapshotEpoch = 0L
  private var snapshotSeq = 0L
  private var followUpSeq = 0L
  private var lastSnapshotTimestampMs = 0L
  private var lastPlayPauseDispatchUptimeMs = 0L
  private var observedAppContext: Context? = null
  private var volumeReceiver: BroadcastReceiver? = null
  private var autoStopRunnable: Runnable? = null

  private data class MediaSnapshotKey(
    val isPlaying: Boolean,
    val volume: Int,
    val maxVolume: Int,
    val hasSession: Boolean
  )

  private var lastSentSnapshot: MediaSnapshotKey? = null
  private var followUpJob: Job? = null

  private fun compareVisit(
    epoch: Long,
    visitId: Long,
    activeEpoch: Long,
    activeId: Long
  ): Int {
    return if (epoch != activeEpoch) {
      epoch.compareTo(activeEpoch)
    } else {
      visitId.compareTo(activeId)
    }
  }

  private fun ensureSnapshotEpochOnMain(appCtx: Context): Long {
    if (snapshotEpoch > 0L) return snapshotEpoch
    val now = System.currentTimeMillis()
    val next = try {
      val prefs = appCtx.getSharedPreferences(MEDIA_PREFS_NAME, Context.MODE_PRIVATE)
      val stored = prefs.getLong(KEY_SNAPSHOT_EPOCH, 0L)
      val computed = maxOf(stored + 1L, now)
      prefs.edit().putLong(KEY_SNAPSHOT_EPOCH, computed).apply()
      computed
    } catch (_: Throwable) {
      maxOf(1L, now)
    }
    snapshotEpoch = next
    return next
  }

  fun setWatchObserving(
    context: Context,
    active: Boolean,
    epoch: Long? = null,
    visitId: Long? = null
  ) {
    val appCtx = context.applicationContext
    mainHandler.post {
      val incomingEpoch = epoch ?: 0L
      if (active) {
        if (visitId != null) {
          val cmp = compareVisit(incomingEpoch, visitId, activeVisitEpoch, activeVisitId)
          if (cmp < 0 || (cmp == 0 && activeVisitStopped)) {
            return@post
          }
          activeVisitEpoch = incomingEpoch
          activeVisitId = visitId
          activeVisitStopped = false
        }
        val wasObserving = observing
        observedAppContext = appCtx
        if (!wasObserving) {
          observationGeneration += 1
          observing = true
          rescheduleAutoStopOnMain()
          detachVolumeReceiverOnMain(appCtx)
          attachVolumeReceiverOnMain(appCtx)
        } else {
          // Renew the lease without tearing down a healthy volume receiver.
          rescheduleAutoStopOnMain()
          if (volumeReceiver == null) {
            attachVolumeReceiverOnMain(appCtx)
          }
        }
        // Always reply to explicit requests so a dropped send during a disconnect can recover.
        pushStateSnapshot(appCtx, force = true)
      } else {
        if (visitId != null) {
          val cmp = compareVisit(incomingEpoch, visitId, activeVisitEpoch, activeVisitId)
          if (cmp < 0) {
            return@post
          }
          activeVisitEpoch = incomingEpoch
          activeVisitId = visitId
          activeVisitStopped = true
        }
        stopObservingOnMain()
      }
    }
  }

  fun handleCommand(context: Context, action: String, steps: Int = 1) {
    if (action.isBlank()) return
    val stepCount = steps.coerceIn(1, 5)
    val appCtx = context.applicationContext
    mainHandler.post {
      if (observing) {
        rescheduleAutoStopOnMain()
      }
      val audioManager = appCtx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
      var isTransport = false

      when (action) {
        "playPause", "play", "pause", "next", "previous" -> {
          isTransport = true
          if (audioManager != null) {
            if (action == "playPause") {
              val now = SystemClock.uptimeMillis()
              val elapsed = now - lastPlayPauseDispatchUptimeMs
              if (
                lastPlayPauseDispatchUptimeMs > 0L &&
                elapsed in 0L until playPauseDoubleTapGuardMs
              ) {
                return@post
              }
              if (dispatchMediaKey(audioManager, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, now)) {
                lastPlayPauseDispatchUptimeMs = now
              }
            } else {
              lastPlayPauseDispatchUptimeMs = 0L
              val keyCode = when (action) {
                "play" -> KeyEvent.KEYCODE_MEDIA_PLAY
                "pause" -> KeyEvent.KEYCODE_MEDIA_PAUSE
                "next" -> KeyEvent.KEYCODE_MEDIA_NEXT
                "previous" -> KeyEvent.KEYCODE_MEDIA_PREVIOUS
                else -> return@post
              }
              dispatchMediaKey(audioManager, keyCode)
            }
          }
        }
        "volumeUp", "volumeDown" -> {
          val direction = if (action == "volumeUp") {
            AudioManager.ADJUST_RAISE
          } else {
            AudioManager.ADJUST_LOWER
          }
          try {
            repeat(stepCount) {
              audioManager?.adjustStreamVolume(
                AudioManager.STREAM_MUSIC,
                direction,
                AudioManager.FLAG_SHOW_UI
              )
            }
          } catch (_: Throwable) {}
        }
        else -> return@post
      }

      pushStateSnapshot(appCtx, force = true)
      if (isTransport) {
        followUpJob?.cancel()
        val scheduledFollowUp = ++followUpSeq
        followUpJob = WatchConnectivityHub.scope.launch {
          delay(FOLLOW_UP_SYNC_DELAY_MS)
          mainHandler.post {
            if (scheduledFollowUp == followUpSeq) {
              followUpJob = null
              pushStateSnapshot(appCtx, force = false)
            }
          }
        }
      }
    }
  }

  private fun dispatchMediaKey(
    audioManager: AudioManager,
    keyCode: Int,
    eventTimeMs: Long = SystemClock.uptimeMillis()
  ): Boolean {
    return try {
      audioManager.dispatchMediaKeyEvent(
        KeyEvent(eventTimeMs, eventTimeMs, KeyEvent.ACTION_DOWN, keyCode, 0)
      )
      audioManager.dispatchMediaKeyEvent(
        KeyEvent(eventTimeMs, eventTimeMs, KeyEvent.ACTION_UP, keyCode, 0)
      )
      true
    } catch (e: Throwable) {
      Log.w(MEDIA_TAG, "dispatchMediaKeyEvent($keyCode) failed: ${e.message}")
      false
    }
  }

  private fun rescheduleAutoStopOnMain() {
    autoStopRunnable?.let { mainHandler.removeCallbacks(it) }
    val runnable = Runnable { stopObservingOnMain() }
    autoStopRunnable = runnable
    mainHandler.postDelayed(runnable, AUTO_STOP_OBSERVING_MS)
  }

  private fun stopObservingOnMain() {
    observationGeneration += 1
    followUpSeq += 1
    observing = false
    autoStopRunnable?.let { mainHandler.removeCallbacks(it) }
    autoStopRunnable = null
    followUpJob?.cancel()
    followUpJob = null
    val appCtx = observedAppContext
    if (appCtx != null) {
      detachVolumeReceiverOnMain(appCtx)
    }
    observedAppContext = null
    lastSentSnapshot = null
  }

  private fun attachVolumeReceiverOnMain(appCtx: Context) {
    if (volumeReceiver != null) return
    val gen = observationGeneration
    val receiver = object : BroadcastReceiver() {
      override fun onReceive(context: Context?, intent: Intent?) {
        if (!observing || gen != observationGeneration || volumeReceiver !== this) return
        if (intent?.action != VOLUME_CHANGED_ACTION) return
        val stream = intent.getIntExtra(EXTRA_VOLUME_STREAM_TYPE, -1)
        if (stream == AudioManager.STREAM_MUSIC || stream == -1) {
          pushStateSnapshot(appCtx, force = false)
        }
      }
    }
    val filter = IntentFilter(VOLUME_CHANGED_ACTION)
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        appCtx.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
      } else {
        @Suppress("DEPRECATION")
        appCtx.registerReceiver(receiver, filter)
      }
      volumeReceiver = receiver
    } catch (e: Throwable) {
      Log.w(MEDIA_TAG, "registerReceiver(VOLUME_CHANGED_ACTION) failed: ${e.message}")
    }
  }

  private fun detachVolumeReceiverOnMain(appCtx: Context) {
    val receiver = volumeReceiver ?: return
    volumeReceiver = null
    try {
      appCtx.unregisterReceiver(receiver)
    } catch (_: Throwable) {}
  }

  private fun pushStateSnapshot(appCtx: Context, force: Boolean) {
    val audioManager = appCtx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    val isPlaying = if (audioManager != null) {
      try {
        audioManager.isMusicActive
      } catch (_: Throwable) {
        false
      }
    } else {
      false
    }
    val hasSession = isPlaying

    val volume: Int
    val maxVolume: Int
    if (audioManager != null) {
      volume = try {
        audioManager.getStreamVolume(AudioManager.STREAM_MUSIC)
      } catch (_: Throwable) {
        0
      }
      maxVolume = try {
        audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
      } catch (_: Throwable) {
        0
      }
    } else {
      volume = 0
      maxVolume = 0
    }

    val snapshotKey = MediaSnapshotKey(
      isPlaying = isPlaying,
      volume = volume,
      maxVolume = maxVolume,
      hasSession = hasSession
    )

    if (!force && snapshotKey == lastSentSnapshot) return
    lastSentSnapshot = snapshotKey

    val epoch = ensureSnapshotEpochOnMain(appCtx)
    val seq = ++snapshotSeq
    val now = System.currentTimeMillis()
    val updatedAt = maxOf(lastSnapshotTimestampMs + 1L, now)
    lastSnapshotTimestampMs = updatedAt

    val payload = mapOf<String, Any?>(
      "type" to "mediaState",
      "isPlaying" to isPlaying,
      "volume" to volume,
      "maxVolume" to maxVolume,
      "hasSession" to hasSession,
      "hasMetadataAccess" to false,
      "epoch" to epoch.toDouble(),
      "seq" to seq.toDouble(),
      "updatedAt" to updatedAt.toDouble()
    )

    WatchConnectivityHub.scope.launch {
      WatchConnectivityHub.sendMessageOrTransfer(appCtx, payload, durable = false)
    }
  }
}
