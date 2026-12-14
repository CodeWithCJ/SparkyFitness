package com.sparkyapps.sparkyfitness.workoutnotification

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.sparkyapps.sparkyfitness.workoutnotification.WorkoutNotificationModule.Companion.NOTIFICATION_ID

/** Delivers the off-screen chime and clears the countdown while JS is suspended. */
class RestDeadlineReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        synchronized(RestChime) { finishDeadline(context, intent) }
    }

    private fun finishDeadline(context: Context, intent: Intent) {
        val expected = intent.getLongExtra("restEndsAt", 0L)
        val prefs = context.getSharedPreferences("workout-notification", Context.MODE_PRIVATE)
        val stored = prefs.getLong("restEndsAt", 0L)
        if (expected == 0L || expected != stored) return
        if (System.currentTimeMillis() < expected) {
            val alarm = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val pending = PendingIntent.getBroadcast(
                context, 1,
                Intent(context, RestDeadlineReceiver::class.java).putExtra("restEndsAt", expected),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, expected, pending)
            return
        }

        val owner = RestChime.claim(context, expected, fromJs = false, jsActive = false)
        val startedAt = prefs.getLong("startedAt", 0L)
        prefs.edit().remove("restEndsAt").remove("startedAt").remove("playChime").apply()
        if (owner == RestChime.Owner.RECEIVER) {
            val pendingResult = goAsync()
            RestChime.play(context.applicationContext) { pendingResult.finish() }
        }
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val notification = manager.activeNotifications
            .firstOrNull { it.id == NOTIFICATION_ID }?.notification ?: return
        val resumed = Notification.Builder.recoverBuilder(context, notification)
            .setWhen(startedAt)
            .setChronometerCountDown(false)
            .build()
        manager.notify(NOTIFICATION_ID, resumed)
    }
}
