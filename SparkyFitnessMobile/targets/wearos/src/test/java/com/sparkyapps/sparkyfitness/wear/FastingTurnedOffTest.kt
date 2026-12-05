package com.sparkyapps.sparkyfitness.wear

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Locale

/** Fasting turned off in the phone app (Settings → Features, #3487): what the Wear OS watch shows. */
class FastingTurnedOffTest {

    private fun names(vararg keys: String) = JSONArray().apply { keys.forEach { put(it) } }

    private val nowMs = 1_800_000_000_000L
    private val today = CheckInDate.today()
    private val fast = WatchFast(
        startedAtMs = nowMs - 3 * 3_600_000L,
        targetEndAtMs = nowMs + 13 * 3_600_000L,
        label = "16-8"
    )

    private fun context(offFeatures: List<String>?) = WatchContext.empty.copy(
        fast = fast,
        fastSynced = true,
        steps = StepsSnapshot(day = today, count = 4200),
        stepGoal = 10_000,
        offFeatures = offFeatures
    )

    @Test
    fun `the Fasting page leaves through offFeatures even when hiddenPages does not name it`() {
        assertEquals("fasting", WatchPage.FASTING.feature)
        val off = ContextPayloadMapper.parseContext(JSONObject().apply {
            put("hiddenPages", names())
            put("offFeatures", names("fasting"))
        }, WatchContext.empty)
        assertFalse(off.visiblePages(workoutActive = false).contains(WatchPage.FASTING))
        assertTrue(off.visiblePages(workoutActive = false).contains(WatchPage.WATER))

        // Kept while a push leaves offFeatures out; an empty list brings the page back.
        val carried = ContextPayloadMapper.parseContext(JSONObject().put("today", today), off)
        assertFalse(carried.visiblePages(workoutActive = false).contains(WatchPage.FASTING))
        val backOn = ContextPayloadMapper.parseContext(JSONObject().put("offFeatures", names()), off)
        assertTrue(backOn.visiblePages(workoutActive = false).contains(WatchPage.FASTING))
    }

    @Test
    fun `a custom fasting value reads Off with no clock or ring while fasting is off`() {
        val metrics = CustomComplicationEngine.buildMetrics(
            context(listOf("fasting")),
            useLiveFast = true,
            liveFast = fast
        )
        for (format in listOf("value", "remaining", "percent")) {
            val shown = CustomComplicationEngine.formatMetric("fasting", format, metrics["fasting"], nowMs, today, Locale.US)
            assertEquals("Off", shown.text)
            assertNull(shown.detail)
            assertNull(shown.progress)
        }

        val single = CustomComplicationDefinition(
            id = "fast",
            name = "Fast",
            source = "fasting",
            format = "remaining",
            gauge = true,
            color = "fasting",
            icon = "timer"
        )
        val singleSpec = CustomComplicationEngine.buildRenderSpec(single, metrics, nowMs, today, Locale.US)
        assertEquals("Off", singleSpec.shortText)
        assertEquals("Off", singleSpec.longText)
        assertNull(singleSpec.fastingLiveClock)
        assertNull(singleSpec.activeFastingStartedAtMs)
        assertNull(singleSpec.progress)
        assertEquals(WatchPage.FASTING.key, singleSpec.tapPageKey)

        // The other values of a multi-value complication keep working; fasting adds no ring.
        val mixed = CustomComplicationDefinition(
            id = "mix",
            name = "Mix",
            source = "steps",
            format = "value",
            extras = listOf(CustomComplicationItem(source = "fasting", format = "value", color = "fasting"))
        )
        val mixedSpec = CustomComplicationEngine.buildRenderSpec(mixed, metrics, nowMs, today, Locale.US)
        assertEquals("4,200 · Off", mixedSpec.longText)
        assertEquals("Off", mixedSpec.shortTitle)
        assertEquals(1, mixedSpec.rings.size)
        assertNull(mixedSpec.activeFastingStartedAtMs)

        // The label comes from the caller (the watch's string resource).
        val labelled = CustomComplicationEngine.buildRenderSpec(single, metrics, nowMs, today, Locale.US, offLabel = "Aus")
        assertEquals("Aus", labelled.shortText)
    }

    @Test
    fun `a custom fasting value keeps its clock while fasting is on or the choices are unknown`() {
        for (offFeatures in listOf(null, emptyList(), listOf("medications"))) {
            val metrics = CustomComplicationEngine.buildMetrics(context(offFeatures), useLiveFast = true, liveFast = fast)
            val shown = CustomComplicationEngine.formatMetric("fasting", "value", metrics["fasting"], nowMs, today, Locale.US)
            assertEquals("3:00", shown.text)
            val spec = CustomComplicationEngine.buildRenderSpec(
                CustomComplicationDefinition(id = "f", name = "Fast", source = "fasting"),
                metrics,
                nowMs,
                today,
                Locale.US
            )
            assertNotNull(spec.fastingLiveClock)
            assertEquals(fast.startedAtMs, spec.activeFastingStartedAtMs)
        }
    }

    @Test
    fun `the built-in Fasting complication draws Off while fasting is off`() {
        assertNull(ComplicationModels.buildFastingTurnedOffSpec(turnedOff = false))
        val off = ComplicationModels.buildFastingTurnedOffSpec(turnedOff = true)!!
        assertEquals("Off", off.shortText)
        assertNull(off.shortTitle)
        assertEquals("Fasting · Turned off", off.longText)
        assertEquals("Fasting turned off", off.contentDescription)
        assertEquals(0f, off.progressValue, 0f)
        assertNull(off.validUntil)
        assertNull(off.longComplicationTextOverride)
    }

    @Test
    fun `a direct refresh does not bring a fast back while fasting is off`() {
        val refreshed = DirectLiveSnapshot(ownerId = "srv-1", day = today, fast = fast, fastKnown = true)
        val (keptFast, applied) = CheckInStore.resolveFastForLiveRefresh(
            currentFast = null,
            snapshot = refreshed,
            pendingFastOps = emptyList(),
            fastingOff = true
        )
        assertFalse(applied)
        assertNull(keptFast)

        val (onFast, appliedOn) = CheckInStore.resolveFastForLiveRefresh(
            currentFast = null,
            snapshot = refreshed,
            pendingFastOps = emptyList()
        )
        assertTrue(appliedOn)
        assertEquals(fast, onFast)
    }
}
