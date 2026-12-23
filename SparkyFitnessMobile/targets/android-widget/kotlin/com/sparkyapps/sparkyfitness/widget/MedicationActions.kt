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
import com.sparkyapps.sparkyfitness.backgroundwater.sparkyConfig
import com.sparkyapps.sparkyfitness.backgroundwater.sparkyRequest
import expo.modules.notifications.service.NotificationsService
import expo.modules.notifications.service.delegates.SharedPreferencesNotificationsStore
import java.time.Instant
import java.time.LocalDate
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

private const val WORK_NAME = "medication-widget-taken"
private const val KEY_MEDICATION = "medicationId"
private const val KEY_SCHEDULE = "scheduleId"
private const val KEY_DATE = "date"
private const val KEY_TAKEN_AT = "takenAt"
private const val KEY_EPOCH = "epoch"

/** The medication widget's Taken button: shows the tap at once, then sends it. */
class MedicationTakenAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        val medicationId = parameters[MedicationWidget.MEDICATION_KEY] ?: return
        val scheduleId = parameters[MedicationWidget.SCHEDULE_KEY] ?: return
        val date = parameters[MedicationWidget.DATE_KEY] ?: return
        // A widget not yet redrawn after midnight must not log yesterday.
        if (date != LocalDate.now().toString()) {
            TrackerWidgetStore.redraw(context, MedicationWidget())
            return
        }
        val key = "$medicationId|$scheduleId|$date"
        if (key in TrackerWidgetStore.pendingDoses(context)) return
        TrackerWidgetStore.setDosePending(context, key, true)
        val request = OneTimeWorkRequestBuilder<MedicationWorker>()
            .setInputData(
                workDataOf(
                    KEY_MEDICATION to medicationId,
                    KEY_SCHEDULE to scheduleId,
                    KEY_DATE to date,
                    KEY_TAKEN_AT to Instant.now().toString(),
                    KEY_EPOCH to TrackerWidgetStore.epoch(context),
                ),
            )
            .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
            .build()
        // Chained, so two writes never list the day at the same time.
        WorkManager.getInstance(context)
            .enqueueUniqueWork(WORK_NAME, ExistingWorkPolicy.APPEND_OR_REPLACE, request)
        TrackerWidgetStore.redraw(context, MedicationWidget())
    }
}

/**
 * Logs one tapped dose. The day is listed first, so a dose already logged is
 * not written again; anything it cannot settle is left to the app's retry
 * queue, which knows how entries without a slot match. Not renamed lightly:
 * WorkManager stores the class name of queued work.
 */
class MedicationWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val context = applicationContext
        val medicationId = inputData.getString(KEY_MEDICATION) ?: return Result.success()
        val scheduleId = inputData.getString(KEY_SCHEDULE) ?: return Result.success()
        val date = inputData.getString(KEY_DATE) ?: return Result.success()
        val takenAt = inputData.getString(KEY_TAKEN_AT) ?: return Result.success()
        // Made for an account since signed out of.
        if (inputData.getLong(KEY_EPOCH, -1L) != TrackerWidgetStore.epoch(context)) return Result.success()
        withContext(Dispatchers.IO) { log(context, medicationId, scheduleId, date, takenAt) }
        TrackerWidgetStore.setDosePending(context, "$medicationId|$scheduleId|$date", false)
        TrackerWidgetStore.redraw(context, MedicationWidget())
        return Result.success()
    }

    private fun log(context: Context, medicationId: String, scheduleId: String, date: String, takenAt: String) {
        val config = sparkyConfig(context)
            ?: return TrackerWidgetStore.setMedicationStatus(context, TrackerWidgetStore.STATUS_SIGN_IN)
        val serverId = TrackerWidgetStore.medicationServerId(context)
        // Doses of another saved server are never logged with this login.
        if (serverId.isEmpty() || serverId != config.optString("serverId")) {
            return TrackerWidgetStore.setMedicationStatus(context, TrackerWidgetStore.STATUS_SIGN_IN)
        }
        fun leaveToApp(logged: Boolean) = TrackerWidgetStore.addResult(
            context,
            JSONObject()
                .put("medicationId", medicationId)
                .put("scheduleId", scheduleId)
                .put("entryDate", date)
                .put("userId", TrackerWidgetStore.medicationUserId(context).ifEmpty { JSONObject.NULL })
                .put("serverId", serverId)
                .put("takenAt", takenAt)
                .put("logged", logged),
        )

        val listed = sparkyRequest(
            config,
            "GET",
            "/api/v2/medications/entries?fromDate=$date&toDate=$date&medicationId=$medicationId",
        )
        if (listed?.expired == true) {
            return TrackerWidgetStore.setMedicationStatus(context, TrackerWidgetStore.STATUS_EXPIRED)
        }
        // Anything but a JSON array (a proxy's error page) is a failed list.
        val entries = try {
            listed?.takeIf { it.ok }?.body?.let { JSONArray(it) }
        } catch (e: Exception) {
            null
        }
        if (entries == null) {
            leaveToApp(logged = false)
            return TrackerWidgetStore.setMedicationStatus(context, TrackerWidgetStore.STATUS_UNREACHABLE)
        }

        var slotless = false
        for (i in 0 until entries.length()) {
            val entry = entries.optJSONObject(i) ?: continue
            val status = entry.optString("status")
            if (status != "taken" && status != "skipped") continue
            if (entry.optString("medication_id") != medicationId) continue
            if (entry.isNull("schedule_id")) {
                slotless = true
            } else if (entry.optString("schedule_id") == scheduleId) {
                TrackerWidgetStore.markDose(context, date, medicationId, scheduleId, status)
                leaveToApp(logged = true)
                cancelReminders(context, date)
                return TrackerWidgetStore.setMedicationStatus(context, null)
            }
        }
        // Which slot an entry without one fills depends on the slot times,
        // which the app works out.
        if (slotless) {
            leaveToApp(logged = false)
            return TrackerWidgetStore.setMedicationStatus(context, TrackerWidgetStore.STATUS_FAILED)
        }

        val written = sparkyRequest(
            config,
            "POST",
            "/api/v2/medications/entries",
            JSONObject()
                .put("medication_id", medicationId)
                .put("schedule_id", scheduleId)
                .put("status", "taken")
                .put("entry_date", date)
                .put("taken_at", takenAt),
        )
        when {
            written?.ok == true -> {
                TrackerWidgetStore.markDose(context, date, medicationId, scheduleId, "taken")
                leaveToApp(logged = true)
                cancelReminders(context, date)
                TrackerWidgetStore.setMedicationStatus(context, null)
            }
            written?.expired == true ->
                TrackerWidgetStore.setMedicationStatus(context, TrackerWidgetStore.STATUS_EXPIRED)
            // The server refused the dose itself; trying again would not help.
            written != null && written.status in 400..499 ->
                TrackerWidgetStore.setMedicationStatus(context, TrackerWidgetStore.STATUS_FAILED)
            else -> {
                leaveToApp(logged = false)
                TrackerWidgetStore.setMedicationStatus(context, TrackerWidgetStore.STATUS_UNREACHABLE)
            }
        }
    }

    /**
     * Cancels the reminders, repeats included, whose every dose is now logged.
     * A grouped reminder stays while one of its doses is still due.
     */
    private fun cancelReminders(context: Context, date: String) {
        try {
            val logged = TrackerWidgetStore.doses(context, date)
                .filter { it.status != "pending" }
                .map { "${it.medicationId}|${it.scheduleId}" }
                .toSet()
            val ids = SharedPreferencesNotificationsStore(context).allNotificationRequests
                .filter { request ->
                    val data = request.content.body ?: return@filter false
                    if (data.optString("entryDate") != date) return@filter false
                    val doses = reminderDoses(data)
                    doses.isNotEmpty() && doses.all { it in logged }
                }
                .map { it.identifier }
            if (ids.isNotEmpty()) {
                NotificationsService.removeScheduledNotifications(context, ids)
                NotificationsService.dismiss(context, ids.toTypedArray())
            }
        } catch (e: Exception) {
            // The app cancels them when it next runs.
        }
    }

    private fun reminderDoses(data: JSONObject): List<String> {
        val grouped = try {
            data.optString("doses").takeIf { it.isNotEmpty() }?.let { JSONArray(it) }
        } catch (e: Exception) {
            null
        }
        if (grouped != null) {
            return (0 until grouped.length()).mapNotNull { index ->
                val dose = grouped.optJSONObject(index) ?: return@mapNotNull null
                "${dose.optString("medicationId")}|${dose.optString("scheduleId")}"
            }
        }
        val medicationId = data.optString("medicationId")
        if (medicationId.isEmpty()) return emptyList()
        return listOf("$medicationId|${data.optString("scheduleId")}")
    }
}
