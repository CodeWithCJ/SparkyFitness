package com.sparkyapps.sparkyfitness.wear

import java.io.File
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.assertFalse
import org.junit.Test

class MotionRepCounterTest {
  /** The fixtures shared with the TypeScript and Swift copies, found by walking up. */
  private fun fixtureDir(): File {
    var dir: File? = File(System.getProperty("user.dir") ?: ".").absoluteFile
    while (dir != null) {
      val candidate = File(dir, "shared/fixtures/repCounting/motion")
      if (candidate.isDirectory) return candidate
      dir = dir.parentFile
    }
    error("shared/fixtures/repCounting/motion not found")
  }

  @Test
  fun matchesTheSharedFixtures() {
    val files = fixtureDir().listFiles { f -> f.name.endsWith(".json") }.orEmpty()
    assertTrue(files.isNotEmpty())
    for (file in files) {
      val json = JSONObject(file.readText())
      val rows = json.getJSONArray("samples")
      val samples = (0 until rows.length()).map { i ->
        val r = rows.getJSONArray(i)
        MotionSample(
          r.getDouble(0), r.getDouble(1), r.getDouble(2), r.getDouble(3),
          r.getDouble(4), r.getDouble(5), r.getDouble(6)
        )
      }
      val expected = json.getJSONObject("expected")
      assertEquals(
        file.name,
        MotionEstimate(
          expected.getInt("reps"),
          expected.getInt("periodMs"),
          expected.getBoolean("certain")
        ),
        MotionRepCounter.estimate(samples)
      )
    }
  }

  @Test
  fun leavesOutExercisesWhereTheWristStaysStill() {
    assertTrue(watchCanCount("Dumbbell Bicep Curl"))
    assertTrue(watchCanCount("Barbell Bench Press"))
    assertFalse(watchCanCount("Leg Press"))
    assertFalse(watchCanCount("Diamond Push-Up"))
    assertFalse(watchCanCount("Standing Calf Raise"))
  }

  @Test
  fun readsTheRepCountingSwitchForMobileOnly() {
    val api = WearDirectApiClient
    assertTrue(api.repCountingChosen("""{"feature_choices":{"mobile":{"repCounting":true}}}"""))
    assertFalse(api.repCountingChosen("""{"feature_choices":{"web":{"repCounting":true}}}"""))
    assertFalse(api.repCountingChosen(null))
  }
}
