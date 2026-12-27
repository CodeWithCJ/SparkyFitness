package com.sparkyapps.sparkyfitness.widget

import android.content.Context
import androidx.glance.GlanceId
import androidx.glance.action.ActionParameters
import androidx.glance.appwidget.action.ActionCallback
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import com.sparkyapps.sparkyfitness.backgroundwater.SparkyResponse
import com.sparkyapps.sparkyfitness.backgroundwater.sparkyConfig
import com.sparkyapps.sparkyfitness.backgroundwater.sparkyRequest
import java.time.Instant
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

private const val KEY_ACTION = "action"
private const val KEY_EPOCH = "epoch"
private const val KEY_FAST = "fastId"
private const val KEY_HOURS = "startHours"
private const val WORK_NAME = "fasting-widget-change"
const val FASTING_START = "start"
const val FASTING_END = "end"

/**
 * Sends one start or end; a second tap while it runs is ignored. With
 * [fastId], an end applies only to that fast (the one the widget shows).
 * [epoch] is the account a widget button was drawn for. The start's length is
 * taken now, before an account change can replace the stored one.
 */
fun enqueueFastingChange(
    context: Context,
    action: String,
    fastId: String? = null,
    epoch: Long = TrackerWidgetStore.epoch(context),
) {
    val request = OneTimeWorkRequestBuilder<FastingWorker>()
        .setInputData(
            workDataOf(
                KEY_ACTION to action,
                KEY_FAST to fastId,
                KEY_EPOCH to epoch,
                KEY_HOURS to (TrackerWidgetStore.fasting(context)?.startHours ?: 16),
            ),
        )
        .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
        .build()
    WorkManager.getInstance(context).enqueueUniqueWork(WORK_NAME, ExistingWorkPolicy.KEEP, request)
}

/** The fasting widget's Start and End buttons. */
class FastingChangeAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        val action = parameters[FastingWidget.ACTION_KEY] ?: return
        val drawnFor = parameters[FastingWidget.EPOCH_KEY] ?: return
        enqueueFastingChange(context, action, parameters[FastingWidget.FAST_KEY], drawnFor)
    }
}

/** Not renamed lightly: WorkManager stores the class name of queued work. */
class FastingWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val context = applicationContext
        val epoch = TrackerWidgetStore.epoch(context)
        // Tapped for an account since signed out of.
        if (inputData.getLong(KEY_EPOCH, -1L) != epoch) return Result.success()
        val status = withContext(Dispatchers.IO) { change(context, inputData.getString(KEY_ACTION), epoch) }
        if (TrackerWidgetStore.epoch(context) == epoch) {
            TrackerWidgetStore.setFastingStatus(context, status)
        }
        TrackerWidgetStore.redraw(context, FastingWidget())
        FastingNotification.sync(context)
        return Result.success()
    }

    /** The status to show, or null when the widget now shows the server's fast. */
    private fun change(context: Context, action: String?, epoch: Long): String? {
        val config = sparkyConfig(context) ?: return TrackerWidgetStore.STATUS_SIGN_IN
        // The next account's login is only stored after the epoch has moved.
        if (TrackerWidgetStore.epoch(context) != epoch) return null
        var current = current(config) ?: return TrackerWidgetStore.STATUS_UNREACHABLE
        if (!current.ok) return statusOf(current)
        // An unread body says nothing; only a literal null means no fast.
        val body = current.body?.takeIf(TrackerWidgetStore::isCurrentFast)
            ?: return TrackerWidgetStore.STATUS_UNREACHABLE
        val fast = try {
            JSONObject(body)
        } catch (e: Exception) {
            null
        }
        val eating = fast?.optBoolean("is_eating_window") == true
        val fasting = fast != null && !eating && fast.optString("status") == "ACTIVE"

        // The widget was behind: show what is running and end nothing.
        val expected = inputData.getString(KEY_FAST)
        val outdated = action == FASTING_END && expected != null && fast?.optString("id") != expected

        var sent: SparkyResponse? = null
        if (action == FASTING_START && !fasting) {
            val hours = inputData.getInt(KEY_HOURS, 16)
            val now = Instant.now()
            sent = sparkyRequest(
                config,
                "POST",
                "/api/fasting/start",
                JSONObject()
                    .put("start_time", now.toString())
                    .put("target_end_time", now.plusSeconds(hours * 3600L).toString())
                    .put("fasting_type", "$hours:${maxOf(0, 24 - hours)}")
                    .put("client_id", UUID.randomUUID().toString()),
            ) ?: return TrackerWidgetStore.STATUS_UNREACHABLE
        } else if (
            action == FASTING_END && !outdated && fasting && !fast!!.optBoolean("is_auto_calculated")
        ) {
            sent = sparkyRequest(
                config,
                "POST",
                "/api/fasting/end",
                JSONObject()
                    .put("id", fast.getString("id"))
                    .put("start_time", fast.getString("start_time"))
                    .put("end_time", Instant.now().toString()),
            ) ?: return TrackerWidgetStore.STATUS_UNREACHABLE
        }
        // Read again, so the widget shows what the server holds, also after
        // "there is already an active fast".
        if (sent != null) current = current(config) ?: return TrackerWidgetStore.STATUS_UNREACHABLE
        if (!current.ok) return statusOf(current)
        val latest = current.body?.takeIf(TrackerWidgetStore::isCurrentFast)
            ?: return TrackerWidgetStore.STATUS_UNREACHABLE
        TrackerWidgetStore.applyCurrentFast(context, latest, epoch)
        // A 400 on start means a fast was already running, which now shows.
        if (sent != null && !sent.ok && !(action == FASTING_START && sent.status == 400)) {
            return statusOf(sent)
        }
        return null
    }

    private fun current(config: JSONObject) = sparkyRequest(config, "GET", "/api/fasting/current")

    private fun statusOf(response: SparkyResponse) =
        if (response.expired) TrackerWidgetStore.STATUS_EXPIRED else TrackerWidgetStore.STATUS_FAILED
}
