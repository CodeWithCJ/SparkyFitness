package com.sparkyapps.sparkyfitness.widget

import android.content.Context
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.state.updateAppWidgetState
import java.time.Instant
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

/** The fasting widget's snapshot (fastingWidgetSnapshot.ts). Times are epoch ms, 0 for none. */
internal data class FastingSnapshot(
    val state: String,
    val fastId: String,
    val startMs: Long,
    val targetMs: Long,
    val canEnd: Boolean,
    val startHours: Int,
    val liveTimer: Boolean,
)

internal data class MedicationDose(
    val medicationId: String,
    val scheduleId: String,
    val name: String,
    val detail: String,
    val time: String,
    val status: String,
) {
    fun key(date: String) = "$medicationId|$scheduleId|$date"
}

/**
 * What the fasting and medication widgets keep between draws: the app's
 * snapshot, the taps still being sent, the last error, and the doses the app
 * has yet to hear about. Every write moves [epoch] or the snapshot under
 * [lock]; a request that finishes after an account change is thrown away.
 */
internal object TrackerWidgetStore {
    const val STATUS_SIGN_IN = "sign_in"
    const val STATUS_EXPIRED = "expired"
    const val STATUS_UNREACHABLE = "unreachable"
    const val STATUS_FAILED = "failed"

    private const val PREFS = "SparkyTrackerWidgets"
    private const val KEY_FASTING = "fastingSnapshot"
    private const val KEY_MEDICATION = "medicationSnapshot"
    private const val KEY_FASTING_STATUS = "fastingStatus"
    private const val KEY_MEDICATION_STATUS = "medicationStatus"
    private const val KEY_PENDING_DOSES = "pendingDoses"
    private const val KEY_RESULTS = "doseResults"
    private const val KEY_EPOCH = "accountEpoch"

    /** Moved to make an active Glance session draw again. */
    val REVISION = longPreferencesKey("trackerRevision")

    val lock = Any()

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun epoch(context: Context): Long = prefs(context).getLong(KEY_EPOCH, 0L)

    fun fastingJson(context: Context): String? = prefs(context).getString(KEY_FASTING, null)

    fun fasting(context: Context): FastingSnapshot? = fastingJson(context)?.let {
        try {
            val obj = JSONObject(it)
            FastingSnapshot(
                state = obj.getString("state"),
                fastId = obj.optString("fastId"),
                startMs = obj.optLong("startMs"),
                targetMs = obj.optLong("targetMs"),
                canEnd = obj.optBoolean("canEnd"),
                startHours = obj.optInt("startHours", 16),
                liveTimer = obj.optBoolean("liveTimer"),
            )
        } catch (e: Exception) {
            null
        }
    }

    fun saveFasting(context: Context, json: String): Boolean = synchronized(lock) {
        prefs(context).edit().putString(KEY_FASTING, json).remove(KEY_FASTING_STATUS).commit()
    }

    fun setLiveTimer(context: Context, enabled: Boolean): Boolean = synchronized(lock) {
        val snapshot = try {
            JSONObject(fastingJson(context) ?: return@synchronized true)
        } catch (e: Exception) {
            return@synchronized true
        }
        prefs(context).edit().putString(KEY_FASTING, snapshot.put("liveTimer", enabled).toString()).commit()
    }

    /**
     * Whether [body] answers `/api/fasting/current`: a literal null for no fast,
     * or a fast. A proxy's error page is neither.
     */
    fun isCurrentFast(body: String): Boolean = body.trim() == "null" ||
        try {
            JSONObject(body).has("status")
        } catch (e: Exception) {
            false
        }

    /**
     * Takes the server's current fast (the body of `/api/fasting/current`) into
     * the snapshot, keeping the app's own settings.
     */
    fun applyCurrentFast(context: Context, body: String, epochAtStart: Long): Boolean = synchronized(lock) {
        if (epoch(context) != epochAtStart || !isCurrentFast(body)) return false
        val snapshot = try {
            JSONObject(fastingJson(context) ?: "{}")
        } catch (e: Exception) {
            JSONObject()
        }
        val fast = try {
            JSONObject(body)
        } catch (e: Exception) {
            null // The server answers a literal null while there is no fast.
        }
        val eating = fast?.optBoolean("is_eating_window") == true
        val startMs = parseInstant(fast, "start_time")
        val active = !eating && fast?.optString("status") == "ACTIVE" && startMs > 0
        val minutesLeft = fast?.optInt("eating_window_remaining_minutes") ?: 0
        snapshot
            .put("state", if (eating) "eating" else if (active) "fasting" else "none")
            .put("fastId", if (active) fast!!.optString("id") else "")
            .put("startMs", if (active) startMs else 0L)
            .put(
                "targetMs",
                when {
                    // The minutes left are rounded; the end time is exact.
                    active || (eating && parseInstant(fast, "target_end_time") > 0) ->
                        parseInstant(fast, "target_end_time")
                    eating && minutesLeft > 0 -> System.currentTimeMillis() + minutesLeft * 60_000L
                    else -> 0L
                },
            )
            .put("canEnd", active && fast?.optBoolean("is_auto_calculated") != true)
        prefs(context).edit().putString(KEY_FASTING, snapshot.toString()).commit()
    }

    private fun parseInstant(obj: JSONObject?, name: String): Long {
        if (obj == null || obj.isNull(name)) return 0L
        return try {
            Instant.parse(obj.getString(name)).toEpochMilli()
        } catch (e: Exception) {
            0L
        }
    }

    fun fastingStatus(context: Context): String? = prefs(context).getString(KEY_FASTING_STATUS, null)

    fun setFastingStatus(context: Context, status: String?) {
        prefs(context).edit().putString(KEY_FASTING_STATUS, status).commit()
    }

    private fun medicationObject(context: Context): JSONObject? =
        prefs(context).getString(KEY_MEDICATION, null)?.let {
            try {
                JSONObject(it)
            } catch (e: Exception) {
                null
            }
        }

    fun saveMedication(context: Context, json: String): Boolean = synchronized(lock) {
        prefs(context).edit().putString(KEY_MEDICATION, json).remove(KEY_MEDICATION_STATUS).commit()
    }

    /** The medication snapshot as it was at one moment. */
    class Medications(private val json: JSONObject?) {
        val state: String? = json?.optString("state")
        val serverId: String = json?.optString("serverId") ?: ""
        val userId: String = json?.optString("userId") ?: ""

        private fun day(date: String): JSONObject? {
            val days = json?.optJSONArray("days") ?: return null
            return (0 until days.length())
                .mapNotNull { days.optJSONObject(it) }
                .firstOrNull { it.optString("date") == date }
        }

        fun hasDay(date: String): Boolean = day(date) != null

        /** The doses of [date], or none for a day the app has not written. */
        fun doses(date: String): List<MedicationDose> {
            val doses = day(date)?.optJSONArray("doses") ?: return emptyList()
            return (0 until doses.length()).mapNotNull { index ->
                val dose = doses.optJSONObject(index) ?: return@mapNotNull null
                MedicationDose(
                    medicationId = dose.optString("medicationId"),
                    scheduleId = dose.optString("scheduleId"),
                    name = dose.optString("name"),
                    detail = dose.optString("detail"),
                    time = dose.optString("time"),
                    status = dose.optString("status", "pending"),
                )
            }
        }
    }

    fun medications(context: Context) = Medications(medicationObject(context))

    fun markDose(context: Context, date: String, medicationId: String, scheduleId: String, status: String) =
        synchronized(lock) {
            val snapshot = medicationObject(context) ?: return@synchronized
            val days = snapshot.optJSONArray("days") ?: return@synchronized
            for (i in 0 until days.length()) {
                val day = days.optJSONObject(i) ?: continue
                if (day.optString("date") != date) continue
                val doses = day.optJSONArray("doses") ?: continue
                for (j in 0 until doses.length()) {
                    val dose = doses.optJSONObject(j) ?: continue
                    if (dose.optString("medicationId") == medicationId &&
                        dose.optString("scheduleId") == scheduleId
                    ) {
                        dose.put("status", status)
                    }
                }
            }
            prefs(context).edit().putString(KEY_MEDICATION, snapshot.toString()).commit()
        }

    fun pendingDoses(context: Context): Set<String> =
        prefs(context).getStringSet(KEY_PENDING_DOSES, emptySet())?.toSet() ?: emptySet()

    fun setDosePending(context: Context, key: String, pending: Boolean) = synchronized(lock) {
        val next = pendingDoses(context).toMutableSet()
        if (pending) next.add(key) else next.remove(key)
        prefs(context).edit().putStringSet(KEY_PENDING_DOSES, next).commit()
    }

    fun medicationStatus(context: Context): String? = prefs(context).getString(KEY_MEDICATION_STATUS, null)

    fun setMedicationStatus(context: Context, status: String?) {
        prefs(context).edit().putString(KEY_MEDICATION_STATUS, status).commit()
    }

    fun results(context: Context): String = prefs(context).getString(KEY_RESULTS, null) ?: "[]"

    /** Leaves the app a note of a tap, in the shape `trackerWidgetStorage.ts` reads. */
    fun addResult(context: Context, result: JSONObject) = synchronized(lock) {
        val list = JSONArray(results(context))
        list.put(result.put("id", UUID.randomUUID().toString()))
        prefs(context).edit().putString(KEY_RESULTS, list.toString()).commit()
    }

    fun acknowledge(context: Context, ids: Set<String>) = synchronized(lock) {
        val list = JSONArray(results(context))
        val rest = JSONArray()
        for (i in 0 until list.length()) {
            val item = list.optJSONObject(i) ?: continue
            if (item.optString("id") !in ids) rest.put(item)
        }
        prefs(context).edit().putString(KEY_RESULTS, rest.toString()).commit()
    }

    /** Erases everything, medicine names included, and drops requests in flight. */
    fun clear(context: Context): Boolean = synchronized(lock) {
        val next = epoch(context) + 1
        prefs(context).edit().clear().putLong(KEY_EPOCH, next).commit()
    }

    /** Draws every placed instance of [widget] again. */
    suspend fun redraw(context: Context, widget: GlanceAppWidget) {
        GlanceAppWidgetManager(context).getGlanceIds(widget.javaClass).forEach { id ->
            updateAppWidgetState(context, id) { state -> state[REVISION] = System.nanoTime() }
            widget.update(context, id)
        }
    }
}
