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
import expo.modules.notifications.service.delegates.ExpoPresentationDelegate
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
private const val KEY_SERVER = "serverId"
private const val KEY_USER = "userId"

/** The medication widget's Taken button: shows the tap at once, then sends it. */
class MedicationTakenAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        val medicationId = parameters[MedicationWidget.MEDICATION_KEY] ?: return
        val scheduleId = parameters[MedicationWidget.SCHEDULE_KEY] ?: return
        val date = parameters[MedicationWidget.DATE_KEY] ?: return
        val serverId = parameters[MedicationWidget.SERVER_KEY] ?: return
        val userId = parameters[MedicationWidget.USER_KEY] ?: return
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
                    KEY_SERVER to serverId,
                    KEY_USER to userId,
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
        val serverId = inputData.getString(KEY_SERVER) ?: return Result.success()
        val userId = inputData.getString(KEY_USER) ?: return Result.success()
        val epoch = inputData.getLong(KEY_EPOCH, -1L)
        // Made for an account since signed out of.
        if (epoch != TrackerWidgetStore.epoch(context)) return Result.success()
        withContext(Dispatchers.IO) {
            log(context, medicationId, scheduleId, date, takenAt, serverId, userId, epoch)
        }
        // After an account change the same key may belong to a newer tap.
        synchronized(TrackerWidgetStore.lock) {
            if (TrackerWidgetStore.epoch(context) == epoch) {
                TrackerWidgetStore.setDosePending(context, "$medicationId|$scheduleId|$date", false)
            }
        }
        TrackerWidgetStore.redraw(context, MedicationWidget())
        return Result.success()
    }

    private fun log(
        context: Context,
        medicationId: String,
        scheduleId: String,
        date: String,
        takenAt: String,
        serverId: String,
        userId: String,
        epoch: Long,
    ) {
        /** Writes only while the account that was tapped for is still here. */
        fun ifCurrent(write: () -> Unit) = synchronized(TrackerWidgetStore.lock) {
            if (TrackerWidgetStore.epoch(context) == epoch) write()
        }
        fun show(status: String?) = ifCurrent { TrackerWidgetStore.setMedicationStatus(context, status) }

        val config = sparkyConfig(context) ?: return show(TrackerWidgetStore.STATUS_SIGN_IN)
        // The next account's login is only stored after the epoch has moved.
        if (TrackerWidgetStore.epoch(context) != epoch) return
        // Doses of another saved server or account are never logged with this login.
        if (serverId.isEmpty() || serverId != config.optString("serverId") ||
            serverId != TrackerWidgetStore.medications(context).serverId ||
            userId != TrackerWidgetStore.medications(context).userId
        ) {
            return show(TrackerWidgetStore.STATUS_SIGN_IN)
        }
        fun leaveToApp(logged: Boolean) = ifCurrent {
            TrackerWidgetStore.addResult(
                context,
                JSONObject()
                    .put("medicationId", medicationId)
                    .put("scheduleId", scheduleId)
                    .put("entryDate", date)
                    .put("userId", userId.ifEmpty { JSONObject.NULL })
                    .put("serverId", serverId)
                    .put("takenAt", takenAt)
                    .put("logged", logged),
            )
        }
        fun settle(status: String) {
            ifCurrent { TrackerWidgetStore.markDose(context, date, medicationId, scheduleId, status) }
            leaveToApp(logged = true)
            if (TrackerWidgetStore.epoch(context) == epoch) cancelReminders(context, date)
            show(null)
        }
        /** The press is kept for the app to send. */
        fun keep(status: String) {
            leaveToApp(logged = false)
            show(status)
        }

        val listed = sparkyRequest(
            config,
            "GET",
            "/api/v2/medications/entries?fromDate=$date&toDate=$date&medicationId=$medicationId",
        )
        if (TrackerWidgetStore.epoch(context) != epoch) return
        if (listed?.expired == true) return keep(TrackerWidgetStore.STATUS_EXPIRED)
        // Anything but a JSON array (a proxy's error page) is a failed list.
        val entries = try {
            listed?.takeIf { it.ok }?.body?.let { JSONArray(it) }
        } catch (e: Exception) {
            null
        } ?: return keep(TrackerWidgetStore.STATUS_UNREACHABLE)

        var slotless = false
        for (i in 0 until entries.length()) {
            val entry = entries.optJSONObject(i) ?: continue
            val status = entry.optString("status")
            if (status != "taken" && status != "skipped") continue
            if (entry.optString("medication_id") != medicationId) continue
            if (entry.isNull("schedule_id")) {
                slotless = true
            } else if (entry.optString("schedule_id") == scheduleId) {
                return settle(status)
            }
        }
        // Which slot an entry without one fills depends on the slot times,
        // which the app works out.
        if (slotless) return keep(TrackerWidgetStore.STATUS_FAILED)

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
            written?.ok == true -> settle("taken")
            written?.expired == true -> keep(TrackerWidgetStore.STATUS_EXPIRED)
            // The server refused the dose itself; trying again would not help.
            // A timeout or a rate limit passes, so those are kept.
            written != null && written.status in 400..499 && written.status != 408 && written.status != 429 ->
                show(TrackerWidgetStore.STATUS_FAILED)
            else -> keep(TrackerWidgetStore.STATUS_UNREACHABLE)
        }
    }

    /**
     * Cancels the reminders, repeats included, whose every dose is now logged.
     * A grouped reminder stays while one of its doses is still due.
     */
    private fun cancelReminders(context: Context, date: String) {
        try {
            val logged = TrackerWidgetStore.medications(context).doses(date)
                .filter { it.status != "pending" }
                .map { "${it.medicationId}|${it.scheduleId}" }
                .toSet()
            // A one-off reminder already shown has left the scheduled store.
            val requests = SharedPreferencesNotificationsStore(context).allNotificationRequests +
                ExpoPresentationDelegate(context).getAllPresentedNotifications()
                    .map { it.notificationRequest }
            val ids = requests
                .filter { request ->
                    val data = request.content.body ?: return@filter false
                    if (data.optString("entryDate") != date) return@filter false
                    val doses = reminderDoses(data)
                    doses.isNotEmpty() && doses.all { it in logged }
                }
                .map { it.identifier }
                .distinct()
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
