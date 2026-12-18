package expo.modules.watchconnectivity

import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.CommonStatusCodes
import com.google.android.gms.common.api.Status
import kotlinx.coroutines.CoroutineExceptionHandler
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WatchConnectivityHubTest {
  @Test
  fun withoutNullsAndMapToJsonObjectDropNonFiniteNumbersWithoutThrowing() {
    val payload = mapOf<String, Any?>(
      "type" to "setTargets",
      "validDouble" to 82.5,
      "validFloat" to 12.5f,
      "validInt" to 8,
      "nanDouble" to Double.NaN,
      "posInfDouble" to Double.POSITIVE_INFINITY,
      "negInfDouble" to Double.NEGATIVE_INFINITY,
      "nanFloat" to Float.NaN,
      "posInfFloat" to Float.POSITIVE_INFINITY,
      "negInfFloat" to Float.NEGATIVE_INFINITY,
      "nestedMap" to mapOf(
        "targetWeightKg" to Double.NaN,
        "targetReps" to 10,
        "targetDistanceKm" to Double.POSITIVE_INFINITY
      ),
      "nestedList" to listOf(
        1.0,
        Double.NaN,
        Double.NEGATIVE_INFINITY,
        2.5
      ),
      "doubleArray" to doubleArrayOf(3.0, Double.NaN, Double.POSITIVE_INFINITY, 4.0),
      "floatArray" to floatArrayOf(5.0f, Float.NaN, Float.NEGATIVE_INFINITY, 6.0f)
    )

    val cleaned = WatchConnectivityHub.withoutNulls(payload)
    assertFalse(cleaned.containsKey("nanDouble"))
    assertFalse(cleaned.containsKey("posInfDouble"))
    assertFalse(cleaned.containsKey("negInfDouble"))
    assertFalse(cleaned.containsKey("nanFloat"))
    assertFalse(cleaned.containsKey("posInfFloat"))
    assertFalse(cleaned.containsKey("negInfFloat"))

    val jsonText = WatchConnectivityHub.mapToJsonObject(cleaned).toString()
    val parsed = JSONObject(jsonText)
    assertEquals("setTargets", parsed.getString("type"))
    assertEquals(82.5, parsed.getDouble("validDouble"), 0.0001)
    assertEquals(8, parsed.getInt("validInt"))
    assertFalse(parsed.has("nanDouble"))
    assertFalse(parsed.has("posInfDouble"))

    val nestedMap = parsed.getJSONObject("nestedMap")
    assertEquals(10, nestedMap.getInt("targetReps"))
    assertFalse(nestedMap.has("targetWeightKg"))
    assertFalse(nestedMap.has("targetDistanceKm"))

    val nestedList = parsed.getJSONArray("nestedList")
    assertEquals(2, nestedList.length())
    assertEquals(1.0, nestedList.getDouble(0), 0.0001)
    assertEquals(2.5, nestedList.getDouble(1), 0.0001)

    val doubleArr = parsed.getJSONArray("doubleArray")
    assertEquals(2, doubleArr.length())
    assertEquals(3.0, doubleArr.getDouble(0), 0.0001)
    assertEquals(4.0, doubleArr.getDouble(1), 0.0001)

    val floatArr = parsed.getJSONArray("floatArray")
    assertEquals(2, floatArr.length())
    assertEquals(5.0, floatArr.getDouble(0), 0.0001)
    assertEquals(6.0, floatArr.getDouble(1), 0.0001)
  }

  @Test
  fun mapToJsonObjectDirectlyDropsNonFiniteValuesEvenWithoutWithoutNulls() {
    val raw = mapOf<String, Any?>(
      "nan" to Double.NaN,
      "inf" to Double.POSITIVE_INFINITY,
      "negInf" to Float.NEGATIVE_INFINITY,
      "arr" to listOf(Double.NaN, 42.0),
      "ok" to true
    )

    val json = WatchConnectivityHub.mapToJsonObject(raw)
    val parsed = JSONObject(json.toString())
    assertFalse(parsed.has("nan"))
    assertFalse(parsed.has("inf"))
    assertFalse(parsed.has("negInf"))
    assertTrue(parsed.getBoolean("ok"))
    assertEquals(1, parsed.getJSONArray("arr").length())
    assertEquals(42.0, parsed.getJSONArray("arr").getDouble(0), 0.0001)
  }

  @Test
  fun scopeHasCoroutineExceptionHandlerInstalled() {
    assertNotNull(WatchConnectivityHub.scope.coroutineContext[CoroutineExceptionHandler])
  }

  @Test
  fun isWearableApiUnavailableMatchesDirectAndWrappedApiUnavailableStatus() {
    val apiUnavailable = ApiException(
      Status(
        ConnectionResult(ConnectionResult.API_UNAVAILABLE),
        "API: Wearable.API is not available on this device."
      )
    )
    val messageFallback = ApiException(
      Status(CommonStatusCodes.API_NOT_CONNECTED, "API: Wearable.API is not available on this device.")
    )
    val wrapped = IllegalStateException("wrapper", apiUnavailable)
    val transientNotConnected = ApiException(
      Status(CommonStatusCodes.API_NOT_CONNECTED, "GoogleApiClient is not connected yet.")
    )
    val networkError = ApiException(Status(CommonStatusCodes.NETWORK_ERROR))

    assertTrue(WatchConnectivityHub.isWearableApiUnavailable(apiUnavailable))
    assertTrue(WatchConnectivityHub.isWearableApiUnavailable(messageFallback))
    assertTrue(WatchConnectivityHub.isWearableApiUnavailable(wrapped))
    assertFalse(WatchConnectivityHub.isWearableApiUnavailable(transientNotConnected))
    assertFalse(WatchConnectivityHub.isWearableApiUnavailable(networkError))
    assertFalse(WatchConnectivityHub.isWearableApiUnavailable(RuntimeException("other")))
    assertFalse(WatchConnectivityHub.isWearableApiUnavailable(null))
  }

  @Test
  fun reconcilePairingStateClearsConfirmedRemovalAndPreservesTransientFailure() {
    assertTrue(
      WatchConnectivityHub.reconcilePairingState(
        wasPaired = false,
        connected = true,
        capabilityPaired = false
      )
    )
    assertTrue(
      WatchConnectivityHub.reconcilePairingState(
        wasPaired = false,
        connected = false,
        capabilityPaired = true
      )
    )
    assertTrue(
      WatchConnectivityHub.reconcilePairingState(
        wasPaired = true,
        connected = false,
        capabilityPaired = true
      )
    )
    assertFalse(
      WatchConnectivityHub.reconcilePairingState(
        wasPaired = true,
        connected = false,
        capabilityPaired = false
      )
    )
    assertTrue(
      WatchConnectivityHub.reconcilePairingState(
        wasPaired = true,
        connected = false,
        capabilityPaired = null
      )
    )
    assertFalse(
      WatchConnectivityHub.reconcilePairingState(
        wasPaired = false,
        connected = false,
        capabilityPaired = null
      )
    )
  }

  @Test
  fun shouldApplyNegativeRefreshSnapshotRejectsStaleEpochs() {
    assertTrue(
      WatchConnectivityHub.shouldApplyNegativeRefreshSnapshot(
        expectedEpoch = 4L,
        currentEpoch = 4L
      )
    )
    assertFalse(
      WatchConnectivityHub.shouldApplyNegativeRefreshSnapshot(
        expectedEpoch = 4L,
        currentEpoch = 5L
      )
    )
  }

  @Test
  fun shouldApplyPositiveQuerySnapshotRejectsStaleRemovalEpoch() {
    assertTrue(
      WatchConnectivityHub.shouldApplyPositiveQuerySnapshot(
        removalEpochAtStart = 2L,
        currentRemovalEpoch = 2L
      )
    )
    assertFalse(
      WatchConnectivityHub.shouldApplyPositiveQuerySnapshot(
        removalEpochAtStart = 2L,
        currentRemovalEpoch = 3L
      )
    )
  }

  @Test
  fun shouldApplyPositiveReachabilitySnapshotRejectsStaleDisconnectEpoch() {
    assertTrue(
      WatchConnectivityHub.shouldApplyPositiveReachabilitySnapshot(
        disconnectEpochAtStart = 5L,
        currentDisconnectEpoch = 5L
      )
    )
    assertFalse(
      WatchConnectivityHub.shouldApplyPositiveReachabilitySnapshot(
        disconnectEpochAtStart = 5L,
        currentDisconnectEpoch = 6L
      )
    )
  }
}
