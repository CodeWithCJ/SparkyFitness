package com.sparkyapps.sparkyfitness.widget

import android.appwidget.AppWidgetManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/**
 * Redraws a fasting or medication widget on a language change and on the
 * periodic update, which also moves the medication widget to the new day.
 */
abstract class TrackerWidgetReceiver : GlanceAppWidgetReceiver() {

    /** Run before each redraw. */
    protected open fun beforeRedraw(context: Context) {}

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_LOCALE_CHANGED) {
            redrawNow(context) { WidgetLocale.refreshEffectiveRenderLocaleFromBroadcast(context, intent) }
            return
        }
        super.onReceive(context, intent)
    }

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        super.onUpdate(context, appWidgetManager, appWidgetIds)
        redrawNow(context) {}
    }

    private fun redrawNow(context: Context, prepare: suspend () -> Unit) {
        // Null on an update: Glance's own `onUpdate` has already taken the
        // broadcast's one async result.
        val pending: BroadcastReceiver.PendingResult? = goAsync()
        CoroutineScope(Dispatchers.Default).launch {
            try {
                prepare()
                beforeRedraw(context)
                TrackerWidgetStore.redraw(context, glanceAppWidget)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // A system broadcast must not crash the receiver.
            } finally {
                pending?.finish()
            }
        }
    }
}
