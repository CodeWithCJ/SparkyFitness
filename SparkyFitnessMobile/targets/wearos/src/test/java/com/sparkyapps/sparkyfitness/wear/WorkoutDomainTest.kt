package com.sparkyapps.sparkyfitness.wear

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.ceil
import kotlin.math.round
import kotlin.math.sqrt

class WorkoutDomainTest {

    private val kgPlates = WatchPlateConfig(
        unit = "kg",
        barWeight = 20.0,
        collarWeight = 0.0,
        plates = listOf(25.0, 20.0, 15.0, 10.0, 5.0, 2.5, 1.25, 0.5).map { WatchPlateConfig.Plate(it, 2) }
    )

    private val kgStepPlates = WatchPlateConfig(
        unit = "kg",
        barWeight = 20.0,
        collarWeight = 0.0,
        plates = listOf(20.0, 10.0, 5.0, 2.5, 1.25).map { WatchPlateConfig.Plate(it, 2) }
    )

    private fun requireExact(result: WatchPlates.Result): WatchPlates.Load {
        assertTrue("Expected Exact, got $result", result is WatchPlates.Result.Exact)
        return (result as WatchPlates.Result.Exact).load
    }

    // ---- WatchPlates ----

    @Test
    fun `owned plates decide the breakdown`() {
        val config = WatchPlateConfig(
            unit = "kg",
            barWeight = 20.0,
            collarWeight = 0.0,
            plates = listOf(20.0, 10.0, 5.0, 2.5, 1.25).map { WatchPlateConfig.Plate(it, 2) }
        )
        val load = requireExact(WatchPlates.calculate(82.5, config))
        assertEquals("20+10+1.25", WatchPlates.summary(load.plates))
    }

    @Test
    fun `fewest plates heaviest first`() {
        val load = requireExact(WatchPlates.calculate(82.5, kgPlates))
        assertEquals(31.25, load.perSide, 1e-6)
        assertEquals(82.5, load.total, 1e-6)
        assertEquals("25+5+1.25", WatchPlates.summary(load.plates))
    }

    @Test
    fun `bar only is exact with no plates`() {
        val load = requireExact(WatchPlates.calculate(20.0, kgPlates))
        assertTrue(load.plates.isEmpty())
    }

    @Test
    fun `limited plates do not go greedy`() {
        val config = WatchPlateConfig(
            unit = "kg",
            barWeight = 20.0,
            collarWeight = 0.0,
            plates = listOf(WatchPlateConfig.Plate(20.0, 1), WatchPlateConfig.Plate(15.0, 2))
        )
        val load = requireExact(WatchPlates.calculate(80.0, config))
        assertEquals("15+15", WatchPlates.summary(load.plates))
    }

    @Test
    fun `unloadable weight names nearest loadable either side`() {
        val res = WatchPlates.calculate(80.25, kgPlates)
        assertTrue(res is WatchPlates.Result.Inexact)
        val inexact = res as WatchPlates.Result.Inexact
        assertEquals(80.0, inexact.below!!.total, 1e-6)
        assertEquals(81.0, inexact.above!!.total, 1e-6)
    }

    @Test
    fun `under the bar has nothing below`() {
        val res = WatchPlates.calculate(15.0, kgPlates)
        assertTrue(res is WatchPlates.Result.Inexact)
        val inexact = res as WatchPlates.Result.Inexact
        assertNull(inexact.below)
        assertEquals(20.0, inexact.above!!.total, 1e-6)
    }

    @Test
    fun `pounds config converts kg weight`() {
        val lbs = WatchPlateConfig(
            unit = "lbs",
            barWeight = 45.0,
            collarWeight = 0.0,
            plates = listOf(45.0, 25.0, 10.0, 5.0, 2.5).map { WatchPlateConfig.Plate(it, 2) }
        )
        val load = requireExact(WatchPlates.calculate(135.0 * WeightRounding.KG_PER_LB, lbs))
        assertEquals("45", WatchPlates.summary(load.plates))
    }

    @Test
    fun `collars count toward the total`() {
        val collars = kgPlates.copy(collarWeight = 2.5)
        val load = requireExact(WatchPlates.calculate(65.0, collars))
        assertEquals(20.0, load.perSide, 1e-6)
    }

    @Test
    fun `plate number formatting strips trailing zeroes`() {
        assertEquals("20", WatchPlates.number(20.0))
        assertEquals("1.25", WatchPlates.number(1.25))
        assertEquals("0.5", WatchPlates.number(0.5))
    }

    @Test
    fun `nextLoadable steps up, down, handles inexact targets, and stops at bounds`() {
        assertEquals(85.0, WatchPlates.nextLoadable(82.5, up = true, config = kgStepPlates)!!, 1e-6)
        assertEquals(80.0, WatchPlates.nextLoadable(82.5, up = false, config = kgStepPlates)!!, 1e-6)
        assertEquals(85.0, WatchPlates.nextLoadable(83.0, up = true, config = kgStepPlates)!!, 1e-6)
        assertEquals(82.5, WatchPlates.nextLoadable(83.0, up = false, config = kgStepPlates)!!, 1e-6)
        assertNull(WatchPlates.nextLoadable(20.0, up = false, config = kgStepPlates))
        assertEquals(175.0, WatchPlates.nextLoadable(172.5, up = true, config = kgStepPlates)!!, 1e-6)
        assertNull(WatchPlates.nextLoadable(175.0, up = true, config = kgStepPlates))

        val lbs = WatchPlateConfig(
            unit = "lbs",
            barWeight = 45.0,
            collarWeight = 0.0,
            plates = listOf(45.0, 25.0, 10.0, 5.0, 2.5).map { WatchPlateConfig.Plate(it, 2) }
        )
        val next = WatchPlates.nextLoadable(135.0 * WeightRounding.KG_PER_LB, up = true, config = lbs)
        assertNotNull(next)
        assertEquals(140.0 * WeightRounding.KG_PER_LB, next!!, 1e-6)
    }

    @Test
    fun `enormous and overflowing plate values return invalid safely`() {
        assertEquals(WatchPlates.Result.Invalid, WatchPlates.calculate(1e300, kgStepPlates))
        assertEquals(WatchPlates.Result.Invalid, WatchPlates.calculate(Double.MAX_VALUE, kgStepPlates))
        assertEquals(WatchPlates.Result.Invalid, WatchPlates.calculate(1e18, kgStepPlates))
        assertNull(WatchPlates.nextLoadable(1e300, up = true, config = kgStepPlates))
        assertNull(WatchPlates.nextLoadable(1e300, up = false, config = kgStepPlates))

        val hugePlate = WatchPlateConfig("kg", 20.0, 0.0, listOf(WatchPlateConfig.Plate(1e300, 2)))
        assertEquals(WatchPlates.Result.Invalid, WatchPlates.calculate(100.0, hugePlate))

        val hugeBar = WatchPlateConfig("kg", 1e300, 0.0, listOf(WatchPlateConfig.Plate(20.0, 2)))
        assertEquals(WatchPlates.Result.Invalid, WatchPlates.calculate(100.0, hugeBar))

        val heavy = WatchPlateConfig("kg", 20.0, 0.0, listOf(WatchPlateConfig.Plate(10_000.0, 1000)))
        assertEquals(WatchPlates.Result.Invalid, WatchPlates.calculate(100.0, heavy))
        assertNull(WatchPlates.nextLoadable(100.0, up = true, config = heavy))

        val many = WatchPlateConfig(
            "kg",
            20.0,
            0.0,
            (1..3).map { WatchPlateConfig.Plate(1000.0 + it, 1000) }
        )
        assertEquals(WatchPlates.Result.Invalid, WatchPlates.calculate(100.0, many))
    }

    @Test
    fun `stored kg round-trip of pounds stays exact and steps cleanly`() {
        val lbs = WatchPlateConfig(
            unit = "lbs",
            barWeight = 45.0,
            collarWeight = 0.0,
            plates = listOf(45.0, 35.0, 25.0, 10.0, 5.0, 2.5).map { WatchPlateConfig.Plate(it, 2) }
        )
        for (kg in listOf(105.0 * WeightRounding.KG_PER_LB, 47.63)) {
            val load = requireExact(WatchPlates.calculate(kg, lbs))
            assertEquals(30.0, load.perSide, 1e-6)
            assertEquals(105.0, load.total, 1e-6)
            assertEquals("25+5", WatchPlates.summary(load.plates))
            assertEquals(105.0, WatchPlates.inUnit(kg, lbs), 1e-6)
        }
        val up = WatchPlates.nextLoadable(47.63, up = true, config = lbs)!!
        assertEquals(110.0, WatchPlates.inUnit(up, lbs), 1e-6)
        val down = WatchPlates.nextLoadable(47.63, up = false, config = lbs)!!
        assertEquals(100.0, WatchPlates.inUnit(down, lbs), 1e-6)
    }

    // ---- WeightRounding ----

    @Test
    fun `weight rounding preserves pounds through 2-decimal kg storage and 2-decimal kilos`() {
        for (pounds in listOf(5.0, 45.0, 90.0, 105.0, 135.0, 225.0, 312.5)) {
            val storedKg = round(pounds * WeightRounding.KG_PER_LB * 100.0) / 100.0
            assertEquals(pounds, WeightRounding.displayed(storedKg, lbs = true), 1e-6)
        }
        assertEquals(105.0, WeightRounding.displayed(47.63, lbs = true), 1e-6)
        assertEquals(105.0, WeightRounding.displayed(47.627, lbs = true), 1e-6)
        assertEquals(82.5, WeightRounding.displayed(82.5, lbs = false), 1e-6)
        assertEquals(20.0, WeightRounding.displayed(20.004, lbs = false), 1e-6)
        assertEquals(1.26, WeightRounding.displayed(1.256, lbs = false), 1e-6)
        assertEquals(102.5, WeightRounding.displayed(102.5 * WeightRounding.KG_PER_LB, lbs = true), 1e-6)
    }

    // ---- RestRule ----

    private fun facts(
        entry: String,
        set: Int,
        own: Int?,
        before: Int = 0,
        run: Int? = null,
        drop: Boolean = false
    ) = RestStepFacts(entry, run, set, drop, own, before)

    @Test
    fun restRuleSkipsTheRestOnlyWhenTheNextSetIsTheOtherSide() {
        val left = RestStepFacts("a", null, 1, false, 90, 90, "a-1", "a-2")
        val right = RestStepFacts("a", null, 2, false, 90, 0, "a-2", null)
        val nextLeft = RestStepFacts("a", null, 3, false, 90, 90, "a-3", "a-4")
        assertEquals(0, RestRule.restAfter(left, right))
        // The partner was already logged: the next set is the following round.
        assertEquals(90, RestRule.restAfter(left, nextLeft))
    }

    @Test
    fun `rest rule covers plain sets, exercise transitions, warmups, supersets, drops, fallback, and nextIndex`() {
        assertEquals(90, RestRule.restAfter(facts("a", 1, 90, 90), facts("a", 2, 120, 90)))
        assertEquals(90, RestRule.restAfter(facts("dips", 3, 90, 90), facts("raise", 1, 60, 60)))
        assertEquals(45, RestRule.restAfter(facts("a", 1, 45, 45), facts("a", 2, 120, 45)))
        assertEquals(0, RestRule.restAfter(facts("a", 1, 120, 120, run = 0), facts("b", 1, 120, 0, run = 0)))
        assertEquals(100, RestRule.restAfter(facts("b", 1, 100, 0, run = 0), facts("a", 2, 120, 100, run = 0)))
        assertEquals(100, RestRule.restAfter(facts("b", 2, 100, 0, run = 0), facts("c", 1, 60, 100)))
        assertEquals(80, RestRule.restAfter(facts("a", 1, 80, run = 0), facts("b", 1, 80, run = 1)))
        assertEquals(0, RestRule.restAfter(facts("a", 1, 90), facts("a", 2, 0, drop = true)))
        assertEquals(60, RestRule.restAfter(facts("a", 1, null), facts("b", 1, null, before = 60)))

        assertEquals(2, RestRule.nextIndex(0, listOf(false, true, false)))
        assertEquals(0, RestRule.nextIndex(2, listOf(false, true, false)))
        assertNull(RestRule.nextIndex(1, listOf(true, false, true)))
        assertNull(RestRule.nextIndex(0, listOf(false)))
    }

    // ---- StaleRest ----

    @Test
    fun `stale rest detects phone rest started before watch skip`() {
        val tick = 1_000_000L
        val skipped = tick + 2_000L
        assertTrue(StaleRest.isStale(tick + 90_000L, 90, skipped))
        val next = tick + 30_000L
        assertFalse(StaleRest.isStale(next + 60_000L, 60, skipped))
        assertFalse(StaleRest.isStale(tick + 90_000L, 90, null))
    }

    // ---- WatchHeartRateZone ----

    @Test
    fun `heart rate zone boundaries and floor validation`() {
        val floors = listOf(95.0, 114.0, 133.0, 152.0, 171.0)
        assertEquals(0, WatchHeartRateZone.zone(94.0, floors))
        assertEquals(1, WatchHeartRateZone.zone(95.0, floors))
        assertEquals(1, WatchHeartRateZone.zone(113.9, floors))
        assertEquals(2, WatchHeartRateZone.zone(114.0, floors))
        assertEquals(3, WatchHeartRateZone.zone(141.0, floors))
        assertEquals(4, WatchHeartRateZone.zone(152.0, floors))
        assertEquals(5, WatchHeartRateZone.zone(171.0, floors))
        assertEquals(5, WatchHeartRateZone.zone(210.0, floors))

        assertNull(WatchHeartRateZone.zone(140.0, null))
        assertNull(WatchHeartRateZone.zone(140.0, emptyList()))
        assertNull(WatchHeartRateZone.zone(140.0, listOf(95.0, 114.0)))

        assertEquals(floors, WatchHeartRateZone.normalized(floors))
        assertNull(WatchHeartRateZone.normalized(null))
        assertNull(WatchHeartRateZone.normalized(listOf(95.0, 114.0, 133.0, 152.0)))
        assertNull(WatchHeartRateZone.normalized(listOf(95.0, 133.0, 114.0, 152.0, 171.0)))
        assertNull(WatchHeartRateZone.normalized(listOf(0.0, 114.0, 133.0, 152.0, 171.0)))
    }

    // ---- LoggedSetOrder ----

    @Test
    fun `logged set order tracks log sequence, drops unlogged sets, and navigates older and newer`() {
        val plan = listOf("a1", "a2", "b1", "b2")
        var order = emptyList<String>()
        for (done in listOf(setOf("a1"), setOf("a1", "b1"), setOf("a1", "b1", "a2"))) {
            order = LoggedSetOrder.synced(order, done, plan)
        }
        assertEquals(listOf("a1", "b1", "a2"), order)

        val plan3 = listOf("a1", "a2", "b1")
        var order2 = LoggedSetOrder.synced(emptyList(), setOf("a1", "a2", "b1"), plan3)
        order2 = LoggedSetOrder.synced(order2, setOf("a2", "b1"), plan3)
        assertEquals(listOf("a2", "b1"), order2)
        order2 = LoggedSetOrder.synced(order2, setOf("a1", "a2", "b1"), plan3)
        assertEquals(listOf("a2", "b1", "a1"), order2)

        assertNull(LoggedSetOrder.older(0))
        assertEquals(1, LoggedSetOrder.older(2))
        assertEquals(LoggedSetOrder.Newer.SetIndex(1), LoggedSetOrder.newer(0, 3))
        assertEquals(LoggedSetOrder.Newer.Current, LoggedSetOrder.newer(2, 3))
    }

    // ---- ExerciseDemoFiles ----

    @Test
    fun `exercise demo file naming and LRU pruning protect active plan keys`() {
        assertEquals("abc-123-0.jpg", ExerciseDemoFiles.fileName("abc-123", 0))
        assertEquals("___x_y-1.jpg", ExerciseDemoFiles.fileName("../x y", 1))
        assertNull(ExerciseDemoFiles.fileName("abc", 2))
        assertNull(ExerciseDemoFiles.fileName("", 0))
        assertNull(ExerciseDemoFiles.fileName("a".repeat(81), 0))

        assertEquals("abc-123", ExerciseDemoFiles.keyOfFileName("abc-123-1.jpg"))
        assertNull(ExerciseDemoFiles.keyOfFileName("junk.txt"))

        val files = (0 until 6).map { "k$it-0.jpg" to (1000L + it * 1000L) }
        assertEquals(listOf("k0-0.jpg", "k1-0.jpg"), ExerciseDemoFiles.filesToDelete(files, emptySet(), 4))
        assertEquals(listOf("k1-0.jpg", "k2-0.jpg"), ExerciseDemoFiles.filesToDelete(files, setOf("k0"), 4))
        assertEquals(emptyList<String>(), ExerciseDemoFiles.filesToDelete(files, emptySet(), 6))
    }

    // ---- Context & Outbound Payload Parity for PR #3557 ----

    @Test
    fun `context and workout plan parse new workout view fields and build new outbound payloads`() {
        val rawCtx = JSONObject().apply {
            put("today", "2026-11-16")
            put("newWorkout", true)
            put("workoutCountdown", 5)
            put("holdCountdown", false)
            put("workoutTopLine", "metrics")
            put("exerciseDoNow", true)
            put("heartRateZoneFloors", JSONArray().apply {
                put(95.0); put(114.0); put(133.0); put(152.0); put(171.0)
            })
        }
        val ctx = ContextPayloadMapper.parseContext(rawCtx, WatchContext.empty)
        assertTrue(ctx.effectiveNewWorkout)
        assertEquals(5, ctx.effectiveWorkoutCountdown)
        assertFalse(ctx.effectiveHoldCountdown)
        assertTrue(ctx.effectiveWorkoutTopLineIsMetrics)
        assertTrue(ctx.effectiveExerciseDoNow)
        assertEquals(listOf(95.0, 114.0, 133.0, 152.0, 171.0), ctx.heartRateZoneFloors)

        // Defaults when newWorkout is enabled without explicit countdown flags
        val defaultOnCtx = ContextPayloadMapper.parseContext(JSONObject().put("newWorkout", true), WatchContext.empty)
        assertTrue(defaultOnCtx.effectiveNewWorkout)
        assertEquals(3, defaultOnCtx.effectiveWorkoutCountdown)
        assertTrue(defaultOnCtx.effectiveHoldCountdown)

        // When newWorkout is off, countdown & holdCountdown are effectively disabled
        val offCtx = ContextPayloadMapper.parseContext(JSONObject().put("newWorkout", false), ctx)
        assertFalse(offCtx.effectiveNewWorkout)
        assertEquals(0, offCtx.effectiveWorkoutCountdown)
        assertFalse(offCtx.effectiveHoldCountdown)

        val planJson = JSONObject().apply {
            put("sessionId", "sess-new")
            put("workoutName", "Upper A")
            put("exercises", JSONArray().apply {
                put(JSONObject().apply {
                    put("exerciseEntryId", "we-barbell")
                    put("name", "Bench Press")
                    put("equipment", "Barbell")
                    put("muscle", "Chest")
                    put("imageKey", "bench-press")
                    put("imageCount", 2)
                    put("plates", JSONObject().apply {
                        put("unit", "kg")
                        put("barWeight", 20.0)
                        put("collarWeight", 2.5)
                        put("plates", JSONArray().apply {
                            put(JSONObject().put("weight", 20.0).put("pairs", 2))
                            put(JSONObject().put("weight", 10.0).put("pairs", 2))
                        })
                    })
                    put("sets", JSONArray().apply {
                        put(JSONObject().apply {
                            put("setId", "s-1")
                            put("targetReps", 8.0)
                            put("targetWeightKg", 85.0)
                            put("restSeconds", 60)
                            put("restAfterSeconds", 90)
                        })
                    })
                })
            })
        }
        val plan = ContextPayloadMapper.parseWorkoutPlan(planJson)!!
        val ex = plan.exercises.first()
        assertEquals("Barbell", ex.equipment)
        assertEquals("Chest", ex.muscle)
        assertEquals("bench-press", ex.imageKey)
        assertEquals(2, ex.imageCount)
        assertNotNull(ex.plates)
        assertEquals("kg", ex.plates!!.unit)
        assertEquals(20.0, ex.plates!!.barWeight, 1e-6)
        assertEquals(2.5, ex.plates!!.collarWeight, 1e-6)
        assertEquals(2, ex.plates!!.plates.size)
        assertEquals(90, ex.sets.first().restAfterSeconds)

        // Outbound payloads: DoExerciseNow, SetValuesEdit, presetUpdateAnswer(waiting=true), workoutEffort
        val doNow = OutboundPayloads.workoutEdit(
            "sess-new",
            "c-1",
            WorkoutEditAction.DoExerciseNow("we-2", "we-barbell")
        )
        assertEquals("doExerciseNow", doNow.getString("action"))
        assertEquals("we-2", doNow.getString("exerciseEntryId"))
        assertEquals("we-barbell", doNow.getString("anchorEntryId"))

        val editVals = OutboundPayloads.workoutEdit(
            "sess-new",
            "c-2",
            WorkoutEditAction.SetValuesEdit(
                setId = "s-1",
                weightKg = 90.0,
                reps = 6.0,
                distanceKm = null,
                atMs = 5_000L,
                armedAtMs = 4_000L
            )
        )
        assertEquals("setValues", editVals.getString("action"))
        assertEquals("s-1", editVals.getString("setId"))
        assertEquals(90.0, editVals.getDouble("weightKg"), 1e-6)
        assertEquals(6.0, editVals.getDouble("reps"), 1e-6)
        assertEquals(5_000.0, editVals.getDouble("at"), 1e-6)
        assertEquals(4_000.0, editVals.getDouble("armedAt"), 1e-6)

        val waitingAns = OutboundPayloads.presetUpdateAnswer("sess-new", update = false, waiting = true)
        assertEquals("presetUpdateAnswer", waitingAns.getString("type"))
        assertFalse(waitingAns.getBoolean("update"))
        assertTrue(waitingAns.getBoolean("waiting"))

        val effort = OutboundPayloads.workoutEffort("sess-new", 8)
        assertEquals("workoutEffort", effort.getString("type"))
        assertEquals("sess-new", effort.getString("sessionId"))
        assertEquals(8, effort.getInt("rating"))
    }

    @Test
    fun `set completion reconciliation preserves a new wrist log when phone acknowledges an earlier undo`() {
        // Set A was confirmed by phone, then undone and re-logged on wrist before phone reports the undo.
        val synced = SetCompletionSync.reconcile(
            phoneDone = emptySet(),
            prevPhoneConfirmed = setOf("set-a", "set-b"),
            prevWristLogged = setOf("set-a"),
            prevPendingUnlogs = emptySet()
        )
        // set-a has an unconfirmed new wrist log so it must stay completed,
        // while set-b (removed by phone with no new wrist log) must be dropped.
        assertTrue(synced.completed.contains("set-a"))
        assertFalse(synced.completed.contains("set-b"))
        assertTrue(synced.wristLogged.contains("set-a"))
        assertFalse(synced.phoneConfirmed.contains("set-a"))
    }

    @Test
    fun `formatNumberClean respects the active locale decimal separator`() {
        assertEquals("12.5", formatNumberClean(12.5, java.util.Locale.US))
        assertEquals("12,5", formatNumberClean(12.5, java.util.Locale.GERMANY))
        assertEquals("185", formatNumberClean(185.0, java.util.Locale.GERMANY))
        assertEquals("–", formatNumberClean(null, java.util.Locale.US))
    }

    @Test
    fun `workoutStop omits completedSets when empty and bundles pending completions in order`() {
        val bare = OutboundPayloads.workoutStop("sess-1")
        assertEquals("workoutStop", bare.getString("type"))
        assertEquals("sess-1", bare.getString("sessionId"))
        assertFalse(bare.has("completedSets"))

        val c1 = CompletedSet(
            clientId = "cid-1",
            sessionId = "sess-1",
            setId = "set-1",
            weightKg = 60.0,
            reps = 8.0,
            rpe = 7.5,
            completedAtMs = 1_700_000_001_000L
        )
        val c2 = CompletedSet(
            clientId = "cid-2",
            sessionId = "sess-1",
            setId = "set-2",
            duration = 45,
            rpe = 8.5,
            rpeOnly = true,
            completedAtMs = 1_700_000_060_000L
        )
        val bundled = OutboundPayloads.workoutStop("sess-1", listOf(c1, c2))
        val arr = bundled.getJSONArray("completedSets")
        assertEquals(2, arr.length())
        assertEquals("cid-1", arr.getJSONObject(0).getString("clientId"))
        assertEquals("set-1", arr.getJSONObject(0).getString("setId"))
        assertEquals(60.0, arr.getJSONObject(0).getDouble("weightKg"), 0.001)
        assertEquals(7.5, arr.getJSONObject(0).getDouble("rpe"), 0.001)
        assertFalse(arr.getJSONObject(0).has("rpeOnly"))
        assertEquals("cid-2", arr.getJSONObject(1).getString("clientId"))
        assertEquals("set-2", arr.getJSONObject(1).getString("setId"))
        assertEquals(45, arr.getJSONObject(1).getInt("duration"))
        assertTrue(arr.getJSONObject(1).getBoolean("rpeOnly"))
    }

    @Test
    fun `remote workoutStop preserves watch finish summary and handles phone finish or discard`() {
        // Watch already showing summary / effort / preset prompt -> ignore echoed stop
        assertEquals(
            RemoteWorkoutStop.Action.IGNORE,
            RemoteWorkoutStop.decide(
                activeSessionId = "sess-1",
                incomingSessionId = "sess-1",
                isWorkoutActive = false,
                discarded = false
            )
        )
        // Stale stop for a previous session must not affect the new live session
        assertEquals(
            RemoteWorkoutStop.Action.IGNORE,
            RemoteWorkoutStop.decide(
                activeSessionId = "sess-2",
                incomingSessionId = "sess-1",
                isWorkoutActive = true,
                discarded = true
            )
        )
        // Phone-initiated finish transitions active watch workout to summary without echoing stop
        assertEquals(
            RemoteWorkoutStop.Action.FINISH,
            RemoteWorkoutStop.decide(
                activeSessionId = "sess-1",
                incomingSessionId = "sess-1",
                isWorkoutActive = true,
                discarded = false
            )
        )
        // Phone-initiated discard tears down active watch workout without summary
        assertEquals(
            RemoteWorkoutStop.Action.DISCARD,
            RemoteWorkoutStop.decide(
                activeSessionId = "sess-1",
                incomingSessionId = "sess-1",
                isWorkoutActive = true,
                discarded = true
            )
        )
    }

    @Test
    fun `flattenSteps interleaves superset exercises round-robin and preserves local watch additions`() {
        fun makeSet(id: String, rest: Int = 90) = PlannedSet(
            setId = id,
            targetReps = 10.0,
            targetWeightKg = 60.0,
            restSeconds = rest,
            restAfterSeconds = rest
        )

        val squat = PlannedExercise(
            exerciseEntryId = "ex-squat",
            name = "Squat",
            supersetRun = 0,
            sets = listOf(makeSet("sq-1"), makeSet("sq-2"), makeSet("sq-3"))
        )
        val bench = PlannedExercise(
            exerciseEntryId = "ex-bench",
            name = "Bench Press",
            supersetRun = 0,
            sets = listOf(makeSet("bp-1"), makeSet("bp-2"), makeSet("bp-3"))
        )
        val rows = PlannedExercise(
            exerciseEntryId = "ex-rows",
            name = "Rows",
            supersetRun = 0,
            sets = listOf(makeSet("rw-1"), makeSet("rw-2"), makeSet("rw-3"))
        )
        val curl = PlannedExercise(
            exerciseEntryId = "ex-curl",
            name = "Bicep Curl",
            supersetRun = null,
            sets = listOf(makeSet("cu-1"), makeSet("cu-2"))
        )

        // Fallback when setOrder is empty (e.g. older phone payload) still interleaves round-robin
        val withoutSetOrder = ActiveWorkoutPlan(
            sessionId = "sess-ss",
            workoutName = "Full Body Superset",
            exercises = listOf(squat, bench, rows, curl),
            setOrder = emptyList()
        ).flattenSteps()
        assertEquals(
            listOf("sq-1", "bp-1", "rw-1", "sq-2", "bp-2", "rw-2", "sq-3", "bp-3", "rw-3", "cu-1", "cu-2"),
            withoutSetOrder.map { it.setId }
        )
        assertEquals("Bench Press, Rows", withoutSetOrder[0].supersetWith)
        // 0s rest within a superset round, 90s rest at the round boundary
        assertEquals(0, RestRule.restAfter(withoutSetOrder[0].toRestStepFacts(), withoutSetOrder[1].toRestStepFacts()))
        assertEquals(0, RestRule.restAfter(withoutSetOrder[1].toRestStepFacts(), withoutSetOrder[2].toRestStepFacts()))
        assertEquals(90, RestRule.restAfter(withoutSetOrder[2].toRestStepFacts(), withoutSetOrder[3].toRestStepFacts()))
        assertEquals(90, RestRule.restAfter(withoutSetOrder[8].toRestStepFacts(), withoutSetOrder[9].toRestStepFacts()))

        // Adding a 4th set on the watch to Squat while setOrder has only the initial IDs places sq-4 before Curl
        val initialOrder = withoutSetOrder.map { it.setId }
        val squatWithAddedSet = squat.copy(sets = squat.sets + makeSet("watch_set_sq4"))
        val withLocalAdd = ActiveWorkoutPlan(
            sessionId = "sess-ss",
            workoutName = "Full Body Superset",
            exercises = listOf(squatWithAddedSet, bench, rows, curl),
            setOrder = initialOrder
        ).flattenSteps()
        assertEquals(
            listOf("sq-1", "bp-1", "rw-1", "sq-2", "bp-2", "rw-2", "sq-3", "bp-3", "rw-3", "watch_set_sq4", "cu-1", "cu-2"),
            withLocalAdd.map { it.setId }
        )

        // Dissolving a 2-exercise superset down to 1 exercise clears supersetRun and supersetWith
        val dissolved = ActiveWorkoutPlan(
            sessionId = "sess-ss",
            workoutName = "Dissolved",
            exercises = listOf(squat, curl),
            setOrder = emptyList()
        ).flattenSteps()
        assertEquals(listOf("sq-1", "sq-2", "sq-3", "cu-1", "cu-2"), dissolved.map { it.setId })
        assertEquals(null, dissolved[0].supersetRun)
        assertEquals(null, dissolved[0].supersetWith)
    }

    // ---- Round display top-row chord inset (#3902) ----

    @Test
    fun `roundScreenChordExtraInsetDp keeps top row inside circular bezel across round watch sizes`() {
        // Pre-fix Pixel Watch 3 45mm geometry (456x456 px @ 320 dpi = 228 dp):
        // ScreenScaffoldDefaults top = ceil(10%) = 23 dp, horiz = ceil(5.2%) + 10 dp = 22 dp.
        val pw3Radius = 114f
        val preFixDx = 22f - pw3Radius
        val preFixDy = 23f - pw3Radius
        assertTrue(
            "Expected pre-fix corner (22, 23) to fall outside the 228 dp circle",
            preFixDx * preFixDx + preFixDy * preFixDy > pw3Radius * pw3Radius
        )

        val diameters = listOf(192f, 204f, 227f, 228f, 240f)
        val margin = 4f
        for (d in diameters) {
            val radius = d / 2f
            val baseTop = ceil(d * 0.10f)
            val baseHoriz = ceil(d * 0.052f)

            for ((columnPad, extraTop, minSafeWidth) in listOf(
                Triple(10f, 4f, 118f), // ActiveWorkoutView
                Triple(6f, 0f, 108f)   // WatchRunActiveView
            )) {
                val y = baseTop + extraTop
                val existing = baseHoriz + columnPad
                val extra = roundScreenChordExtraInsetDp(
                    screenWidthDp = d,
                    screenHeightDp = d,
                    topOffsetDp = y,
                    existingHorizontalInsetDp = existing,
                    edgeMarginDp = margin
                )
                assertTrue("Expected positive extra inset for d=$d, y=$y", extra > 0f)

                val x = existing + extra
                val chordInset = radius - sqrt(y * (d - y))
                assertTrue(
                    "Expected x=$x >= chordInset($chordInset) + margin($margin) for d=$d, y=$y",
                    x >= chordInset + margin - 1e-3f
                )
                val dx = x - radius
                val dy = y - radius
                assertTrue(
                    "Expected corner ($x, $y) inside circle for d=$d",
                    dx * dx + dy * dy < radius * radius
                )
                val rightDx = (d - x) - radius
                assertTrue(
                    "Expected right corner (${d - x}, $y) inside circle for d=$d",
                    rightDx * rightDx + dy * dy < radius * radius
                )
                val safeWidth = d - 2f * x
                assertTrue(
                    "Expected safeWidth=$safeWidth >= $minSafeWidth for d=$d, y=$y",
                    safeWidth >= minSafeWidth
                )
            }
        }
    }

    @Test
    fun `roundScreenChordExtraInsetDp returns zero at equator and for already-safe insets`() {
        // Equator (y = R) only needs edgeMarginDp (4 dp), already covered by 22 dp.
        assertEquals(
            0f,
            roundScreenChordExtraInsetDp(
                screenWidthDp = 228f,
                screenHeightDp = 228f,
                topOffsetDp = 114f,
                existingHorizontalInsetDp = 22f
            ),
            1e-4f
        )
        // Existing inset larger than required inset returns 0.
        assertEquals(
            0f,
            roundScreenChordExtraInsetDp(
                screenWidthDp = 228f,
                screenHeightDp = 228f,
                topOffsetDp = 27f,
                existingHorizontalInsetDp = 60f
            ),
            1e-4f
        )
    }

    @Test
    fun `roundScreenChordExtraInsetDp clamps extreme and invalid bounds safely`() {
        assertEquals(0f, roundScreenChordExtraInsetDp(0f, 228f, 23f, 22f), 1e-4f)
        assertEquals(0f, roundScreenChordExtraInsetDp(228f, -10f, 23f, 22f), 1e-4f)
        assertEquals(0f, roundScreenChordExtraInsetDp(Float.NaN, 228f, 23f, 22f), 1e-4f)
        assertEquals(0f, roundScreenChordExtraInsetDp(228f, 228f, Float.POSITIVE_INFINITY, 22f), 1e-4f)

        // At top edge (y = 0) required inset clamps to half width so start + end never exceeds screen width.
        val extraAtTop = roundScreenChordExtraInsetDp(
            screenWidthDp = 228f,
            screenHeightDp = 228f,
            topOffsetDp = 0f,
            existingHorizontalInsetDp = 22f
        )
        assertEquals(114f - 22f, extraAtTop, 1e-3f)

        // Non-square bounds with centered inscribed circle (240 x 200 -> diameter 200, x offset 20).
        val wideExtra = roundScreenChordExtraInsetDp(
            screenWidthDp = 240f,
            screenHeightDp = 200f,
            topOffsetDp = 20f,
            existingHorizontalInsetDp = 20f,
            edgeMarginDp = 4f
        )
        // At y = 20 on D = 200 (R = 100): chord inset = 100 - sqrt(3600) = 40; +20 center offset +4 margin = 64.
        assertEquals(44f, wideExtra, 1e-3f)
    }

    // ---- Bezel and crown input ----

    @Test
    fun `set value wheels keep the Apple Watch crown's steps and limits`() {
        val kg = setValueWheel("weight", lbs = false, bodyweight = false)
        assertEquals(WheelRange(0.0, 700.0, 0.5), kg)
        assertEquals(1401, kg.count)
        assertEquals(3001, setValueWheel("weight", lbs = true, bodyweight = false).count)
        val assisted = setValueWheel("weight", lbs = false, bodyweight = true)
        assertEquals(-700.0, assisted.valueAt(0), 1e-9)
        assertEquals(2801, assisted.count)
        assertEquals(WheelRange(0.0, 200.0, 1.0), setValueWheel("reps", lbs = true, bodyweight = true))
        assertEquals(1001, setValueWheel("distance", lbs = false, bodyweight = false).count)
    }

    @Test
    fun `the keypad keeps a typed zero only for a carry distance or a bodyweight weight`() {
        assertTrue(setValueAllowsZero("distance", bodyweight = false))
        assertTrue(setValueAllowsZero("weight", bodyweight = true))
        assertFalse(setValueAllowsZero("weight", bodyweight = false))
        assertFalse(setValueAllowsZero("reps", bodyweight = true))
    }

    @Test
    fun `wheel options land on whole steps without float dust`() {
        val treadmill = WheelRange(0.05, 100.0, 0.05)
        assertEquals(2000, treadmill.count)
        assertEquals(0.15, treadmill.valueAt(2), 0.0)
        assertEquals(100.0, treadmill.valueAt(treadmill.count - 1), 0.0)
        val bodyFat = WheelRange(2.0, 65.0, 0.1)
        assertEquals(631, bodyFat.count)
        assertEquals(20.7, bodyFat.valueAt(187), 0.0)
    }

    @Test
    fun `a value opens on its nearest option, clamped into the range`() {
        val kg = setValueWheel("weight", lbs = false, bodyweight = false)
        // 47.63 kg (105 lb typed on the phone) opens on 47.5.
        assertEquals(47.5, kg.valueAt(kg.indexOf(47.63)), 1e-9)
        assertEquals(0, kg.indexOf(-3.0))
        assertEquals(kg.count - 1, kg.indexOf(750.0))
        val assisted = setValueWheel("weight", lbs = false, bodyweight = true)
        assertEquals(-1.0, assisted.valueAt(assisted.indexOf(-1.0)), 1e-9)
        val reps = setValueWheel("reps", lbs = false, bodyweight = false)
        assertEquals(8.0, reps.valueAt(reps.indexOf(8.0)), 0.0)
    }

    @Test
    fun `a wheel never turned keeps a value between steps`() {
        val pick = WheelPick(setValueWheel("weight", lbs = false, bodyweight = false), 47.63)
        pick.onSelected(pick.initialIndex)
        assertEquals(47.63, pick.value(pick.initialIndex), 0.0)
    }

    @Test
    fun `a wheel turned away and back gives the option shown`() {
        val pick = WheelPick(setValueWheel("weight", lbs = false, bodyweight = false), 47.63)
        pick.onSelected(pick.initialIndex + 1) // 48.0
        assertEquals(48.0, pick.value(pick.initialIndex + 1), 0.0)
        pick.onSelected(pick.initialIndex) // back to 47.5
        assertEquals(47.5, pick.value(pick.initialIndex), 0.0)
    }

    @Test
    fun `set values open on the keypad unless the wheel is chosen`() {
        fun keypadFirst(style: String?) = ContextPayloadMapper.parseContext(
            JSONObject().apply { if (style != null) put("setInputStyle", style) },
            WatchContext.empty
        ).effectiveSetInputIsKeypad
        assertTrue(keypadFirst(null))
        assertTrue(keypadFirst("keypad"))
        // What a phone app from before the Wear OS choice always sends.
        assertTrue(keypadFirst("crown"))
        assertFalse(keypadFirst("wheel"))
    }

    @Test
    fun `only a bodyweight set's weight goes below zero`() {
        // An assisted −10 kg nudged up one bezel step stays assisted.
        assertEquals(-8.75, clampSetWeight(-10.0 + 1.25, bodyweight = true), 0.0)
        assertEquals(0.0, clampSetWeight(-1.25, bodyweight = false), 0.0)
        assertEquals(47.63, clampSetWeight(47.6299, bodyweight = false), 0.0)
    }

    @Test
    fun `a bezel click is one step whatever its size`() {
        val bezel = RotaryStepAccumulator(lowRes = true)
        assertEquals(1, bezel.steps(96f, 24f))
        assertEquals(1, bezel.steps(3f, 24f))
        assertEquals(-1, bezel.steps(-180f, 24f))
        assertEquals(0, bezel.steps(0f, 24f))
    }

    @Test
    fun `a crown adds up small turns and starts afresh when turned back`() {
        val crown = RotaryStepAccumulator(lowRes = false)
        assertEquals(0, crown.steps(10f, 24f))
        assertEquals(0, crown.steps(10f, 24f))
        assertEquals(1, crown.steps(10f, 24f)) // 30 px: one step, 6 px left over
        assertEquals(2, crown.steps(50f, 24f)) // 56 px: two steps, 8 px left over
        // The 8 px left over clockwise is dropped, so the first step back needs a full 24 px.
        assertEquals(0, crown.steps(-20f, 24f))
        assertEquals(-1, crown.steps(-4f, 24f))
        crown.steps(12f, 24f)
        crown.reset()
        assertEquals(0, crown.steps(12f, 24f))
    }

    @Test
    fun `turning up at the top of a list leaves it only after a pause`() {
        val edge = RotaryTopEdge(pauseMs = 300L)
        // The first turn up at the top leaves.
        assertTrue(edge.leavesTop(eventMs = 1_000L, deltaPx = -20f, atTop = true))
        // A spin still going reaches the top and stops there.
        assertFalse(edge.leavesTop(eventMs = 2_000L, deltaPx = -20f, atTop = false))
        assertFalse(edge.leavesTop(eventMs = 2_100L, deltaPx = -20f, atTop = true))
        assertFalse(edge.leavesTop(eventMs = 2_200L, deltaPx = -20f, atTop = true))
        // A new turn after a pause leaves.
        assertTrue(edge.leavesTop(eventMs = 2_600L, deltaPx = -20f, atTop = true))
        // Turning down never leaves.
        assertFalse(edge.leavesTop(eventMs = 5_000L, deltaPx = 20f, atTop = true))
    }
}
