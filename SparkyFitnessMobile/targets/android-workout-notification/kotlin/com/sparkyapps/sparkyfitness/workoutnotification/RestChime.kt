package com.sparkyapps.sparkyfitness.workoutnotification

import android.app.KeyguardManager
import android.app.NotificationManager
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.common.LifecycleState
import java.lang.ref.WeakReference

/** Coordinates the OS wake-up and the React timer, which can fire in either order. */
internal object RestChime {
    private const val TAG = "SparkyRestChime"
    private const val CHANNEL = "workout-rest-alert"
    private const val MAX_DELAY_MS = 2500L
    private const val PLAYBACK_TIMEOUT_MS = 4000L
    private val handler = Handler(Looper.getMainLooper())
    private var lastClaimed = 0L
    @Volatile private var host = WeakReference<ReactApplicationContext>(null)

    fun attach(context: ReactApplicationContext) {
        host = WeakReference(context)
    }

    private fun foreground(context: Context): Boolean =
        host.get()?.lifecycleState == LifecycleState.RESUMED &&
            context.getSystemService(PowerManager::class.java).isInteractive &&
            !context.getSystemService(KeyguardManager::class.java).isKeyguardLocked

    /** Only the JS timer may claim the in-app sound. A screen-off alarm can
     * start the process without a React context or an activity. */
    @Synchronized
    fun claim(context: Context, deadline: Long, fromJs: Boolean, jsActive: Boolean = false): Owner {
        if (deadline == lastClaimed || System.currentTimeMillis() - deadline !in 0..MAX_DELAY_MS) {
            return Owner.NONE
        }
        val visible = foreground(context)
        if (!fromJs && visible) return Owner.NONE
        val owner = if (fromJs && visible && jsActive) Owner.JAVASCRIPT else Owner.NATIVE
        if (owner == Owner.NATIVE && !isArmed(context, deadline)) return Owner.NONE
        lastClaimed = deadline
        return owner
    }

    private fun isArmed(context: Context, deadline: Long): Boolean {
        val prefs = restDeadlinePreferences(context)
        return prefs.getLong("restEndsAt", 0L) == deadline && prefs.getBoolean("playChime", false)
    }

    enum class Owner { NONE, JAVASCRIPT, NATIVE }

    private fun canPlay(context: Context): Boolean {
        val manager = context.getSystemService(NotificationManager::class.java)
        if (!manager.areNotificationsEnabled()) return false
        val channel = manager.getNotificationChannel(CHANNEL) ?: return false
        if (channel.importance < NotificationManager.IMPORTANCE_DEFAULT) return false
        val audio = context.getSystemService(AudioManager::class.java)
        if (audio.isStreamMute(AudioManager.STREAM_ALARM) ||
            audio.getStreamVolume(AudioManager.STREAM_ALARM) == 0) return false
        // Android applies the user's alarm policy to USAGE_ALARM playback.
        return manager.currentInterruptionFilter != NotificationManager.INTERRUPTION_FILTER_NONE
    }

    fun play(context: Context, finished: () -> Unit) {
        handler.post {
            var player: MediaPlayer? = null
            var ended = false
            val finish = object : Runnable {
                override fun run() {
                    if (ended) return
                    ended = true
                    handler.removeCallbacks(this)
                    try {
                        player?.release()
                    } finally {
                        finished()
                    }
                }
            }
            try {
                if (!canPlay(context)) return@post finish.run()
                val resource = context.resources.getIdentifier("workout_rest_chime", "raw", context.packageName)
                val attributes = AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
                val sound = requireNotNull(MediaPlayer.create(
                    context, resource, attributes, AudioManager.AUDIO_SESSION_ID_GENERATE
                ))
                player = sound
                sound.setWakeMode(context, PowerManager.PARTIAL_WAKE_LOCK)
                // The bundled chime is 322 ms. Repeat it once in the same
                // player so a cold speaker route has time to open.
                var secondNote = false
                sound.setOnCompletionListener { current ->
                    if (secondNote || ended) return@setOnCompletionListener finish.run()
                    secondNote = true
                    try {
                        current.start()
                    } catch (error: IllegalStateException) {
                        Log.w(TAG, "Unable to repeat the rest chime", error)
                        finish.run()
                    }
                }
                sound.setOnErrorListener { _, what, extra ->
                    Log.w(TAG, "Rest chime playback failed: $what/$extra")
                    finish.run()
                    true
                }
                handler.postDelayed(finish, PLAYBACK_TIMEOUT_MS)
                sound.start()
            } catch (error: RuntimeException) {
                Log.e(TAG, "Unable to play native rest chime", error)
                finish.run()
            }
        }
    }
}
