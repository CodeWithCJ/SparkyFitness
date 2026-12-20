package expo.modules.ondevicenutrition

import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.common.GenAiException
import com.google.mlkit.genai.prompt.Candidate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AvailabilityStatusMapperTest {
  @Test
  fun mapsKnownFeatureStatuses() {
    assertEquals("available", AvailabilityStatusMapper.fromFeatureStatus(FeatureStatus.AVAILABLE))
    assertEquals(
      "downloadable",
      AvailabilityStatusMapper.fromFeatureStatus(FeatureStatus.DOWNLOADABLE)
    )
    assertEquals(
      "downloading",
      AvailabilityStatusMapper.fromFeatureStatus(FeatureStatus.DOWNLOADING)
    )
    assertEquals(
      "unavailable",
      AvailabilityStatusMapper.fromFeatureStatus(FeatureStatus.UNAVAILABLE)
    )
  }

  @Test
  fun mapsUnknownStatusCodesToUnavailable() {
    assertEquals("unavailable", AvailabilityStatusMapper.fromFeatureStatus(-1))
    assertEquals("unavailable", AvailabilityStatusMapper.fromFeatureStatus(99))
    assertEquals("unavailable", AvailabilityStatusMapper.fromFeatureStatus(Int.MAX_VALUE))
  }

  @Test
  fun classifiesMultimodalFallbackEligibility() {
    assertTrue(
      AvailabilityStatusMapper.shouldRetryTextOnly(
        GenAiException("not supported", null, GenAiException.ErrorCode.NOT_SUPPORTED)
      )
    )
    assertTrue(
      AvailabilityStatusMapper.shouldRetryTextOnly(
        GenAiException("bad image", null, GenAiException.ErrorCode.INVALID_INPUT_IMAGE)
      )
    )
    assertTrue(
      AvailabilityStatusMapper.shouldRetryTextOnly(
        GenAiException("too large", null, GenAiException.ErrorCode.REQUEST_TOO_LARGE)
      )
    )
    assertFalse(
      AvailabilityStatusMapper.shouldRetryTextOnly(
        GenAiException("busy", null, GenAiException.ErrorCode.BUSY)
      )
    )
    assertFalse(
      AvailabilityStatusMapper.shouldRetryTextOnly(
        GenAiException("quota", null, GenAiException.ErrorCode.PER_APP_BATTERY_USE_QUOTA_EXCEEDED)
      )
    )
    assertTrue(AvailabilityStatusMapper.shouldRetryTextOnly(IllegalStateException("generic")))
  }

  @Test
  fun classifiesUnavailableErrors() {
    assertTrue(
      AvailabilityStatusMapper.indicatesUnavailable(
        GenAiException("unavailable", null, GenAiException.ErrorCode.NOT_AVAILABLE)
      )
    )
    assertTrue(
      AvailabilityStatusMapper.indicatesUnavailable(
        GenAiException("missing", null, GenAiException.ErrorCode.FEATURE_NOT_FOUND)
      )
    )
    assertTrue(
      AvailabilityStatusMapper.indicatesUnavailable(
        GenAiException("incompatible", null, GenAiException.ErrorCode.AICORE_INCOMPATIBLE)
      )
    )
    assertFalse(
      AvailabilityStatusMapper.indicatesUnavailable(
        GenAiException("busy", null, GenAiException.ErrorCode.BUSY)
      )
    )
    assertFalse(AvailabilityStatusMapper.indicatesUnavailable(RuntimeException("other")))
  }

  @Test
  fun classifiesTruncatedFinishReason() {
    assertTrue(
      AvailabilityStatusMapper.isTruncatedFinishReason(Candidate.FinishReason.MAX_TOKENS)
    )
    assertFalse(AvailabilityStatusMapper.isTruncatedFinishReason(Candidate.FinishReason.STOP))
    assertFalse(AvailabilityStatusMapper.isTruncatedFinishReason(Candidate.FinishReason.OTHER))
    assertFalse(AvailabilityStatusMapper.isTruncatedFinishReason(null))
  }

  @Test
  fun classifiesPermanentUnavailabilityVsTransientErrors() {
    assertTrue(
      AvailabilityStatusMapper.isPermanentUnavailabilityError(
        GenAiException("not available", null, GenAiException.ErrorCode.NOT_AVAILABLE)
      )
    )
    assertTrue(
      AvailabilityStatusMapper.isPermanentUnavailabilityError(
        RuntimeException(
          "wrapped",
          GenAiException("missing feature", null, GenAiException.ErrorCode.FEATURE_NOT_FOUND)
        )
      )
    )
    assertTrue(
      AvailabilityStatusMapper.isPermanentUnavailabilityError(
        UnsupportedOperationException("unsupported device")
      )
    )
    assertTrue(
      AvailabilityStatusMapper.isPermanentUnavailabilityError(
        SecurityException("permission denied")
      )
    )
    assertTrue(
      AvailabilityStatusMapper.isPermanentUnavailabilityError(
        NoClassDefFoundError("missing play services class")
      )
    )

    assertFalse(
      AvailabilityStatusMapper.isPermanentUnavailabilityError(
        GenAiException("busy", null, GenAiException.ErrorCode.BUSY)
      )
    )
    assertFalse(
      AvailabilityStatusMapper.isPermanentUnavailabilityError(
        IllegalStateException("binder timeout")
      )
    )
    assertFalse(
      AvailabilityStatusMapper.isPermanentUnavailabilityError(
        RuntimeException("transient ipc error")
      )
    )
  }
}
