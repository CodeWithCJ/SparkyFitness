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
private const val WORK_NAME = "fasting-widget-change"
const val FASTING_START = "start"
const val FASTING_END = "end"

/** Sends one start or end; a second tap while it runs is ignored. */
fun enqueueFastingChange(context: Context, action: String) {
    val request = OneTimeWorkRequestBuilder<FastingWorker>()
        .setInputData(workDataOf(KEY_ACTION to action))
        .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
        .build()
    WorkManager.getInstance(context).enqueueUniqueWork(WORK_NAME, ExistingWorkPolicy.KEEP, request)
}

/** The fasting widget's Start and End buttons. */
class FastingChangeAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        val action = parameters[FastingWidget.ACTION_KEY] ?: return
        enqueueFastingChange(context, action)
    }
}

/** Not renamed lightly: WorkManager stores the class name of queued work. */
class FastingWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val context = applicationContext
        val epoch = TrackerWidgetStore.epoch(context)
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
        var current = current(config) ?: return TrackerWidgetStore.STATUS_UNREACHABLE
        if (!current.ok) return statusOf(current)
        val fast = try {
            current.body?.let { JSONObject(it) }
        } catch (e: Exception) {
            null
        }
        val eating = fast?.optBoolean("is_eating_window") == true
        val fasting = fast != null && !eating && fast.optString("status") == "ACTIVE"

        var sent: SparkyResponse? = null
        if (action == FASTING_START && !fasting) {
            val hours = TrackerWidgetStore.fasting(context)?.startHours ?: 16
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
        } else if (action == FASTING_END && fasting && !fast!!.optBoolean("is_auto_calculated")) {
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
        TrackerWidgetStore.applyCurrentFast(context, current.body ?: "null", epoch)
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
