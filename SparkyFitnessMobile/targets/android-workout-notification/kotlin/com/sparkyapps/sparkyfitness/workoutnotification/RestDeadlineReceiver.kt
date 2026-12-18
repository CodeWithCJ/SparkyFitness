package com.sparkyapps.sparkyfitness.workoutnotification

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import com.sparkyapps.sparkyfitness.workoutnotification.WorkoutNotificationModule.Companion.NOTIFICATION_ID

/** Delivers the off-screen chime and clears the countdown while JS is suspended. */
class RestDeadlineReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) = synchronized(RestChime) {
        val expected = intent.getLongExtra("restEndsAt", 0L)
        val prefs = restDeadlinePreferences(context)
        if (expected == 0L || expected != prefs.getLong("restEndsAt", 0L)) return@synchronized
        if (System.currentTimeMillis() < expected) {
            val alarm = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val pending = PendingIntent.getBroadcast(
                context, 1,
                Intent(context, RestDeadlineReceiver::class.java).putExtra("restEndsAt", expected),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, expected, pending)
            return@synchronized
        }

        val owner = RestChime.claim(context, expected, fromJs = false)
        val startedAt = prefs.getLong("startedAt", 0L)
        prefs.clearRestDeadline()
        if (owner == RestChime.Owner.NATIVE) {
            val pendingResult = goAsync()
            RestChime.play(context.applicationContext) { pendingResult.finish() }
        }
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val notification = manager.activeNotifications
            .firstOrNull { it.id == NOTIFICATION_ID }?.notification ?: return@synchronized
        val resumed = Notification.Builder.recoverBuilder(context, notification)
            .setWhen(startedAt)
            .setChronometerCountDown(false)
            .build()
        manager.notify(NOTIFICATION_ID, resumed)
    }
}

internal fun restDeadlinePreferences(context: Context): SharedPreferences =
    context.getSharedPreferences("workout-notification", Context.MODE_PRIVATE)

internal fun SharedPreferences.clearRestDeadline() {
    edit().remove("restEndsAt").remove("startedAt").remove("playChime").apply()
}
