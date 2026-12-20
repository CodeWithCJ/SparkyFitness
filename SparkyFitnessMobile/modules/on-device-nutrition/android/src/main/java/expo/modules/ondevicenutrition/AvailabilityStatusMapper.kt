package expo.modules.ondevicenutrition

import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.common.GenAiException

/**
 * Maps ML Kit GenAI [FeatureStatus] integer constants into the JS-facing
 * availability strings shared across Android and TypeScript callers, and
 * classifies [GenAiException] error codes for multimodal fallback handling.
 */
internal object AvailabilityStatusMapper {
  const val STATUS_AVAILABLE = "available"
  const val STATUS_DOWNLOADABLE = "downloadable"
  const val STATUS_DOWNLOADING = "downloading"
  const val STATUS_UNAVAILABLE = "unavailable"

  fun fromFeatureStatus(status: Int): String =
    when (status) {
      FeatureStatus.AVAILABLE -> STATUS_AVAILABLE
      FeatureStatus.DOWNLOADABLE -> STATUS_DOWNLOADABLE
      FeatureStatus.DOWNLOADING -> STATUS_DOWNLOADING
      else -> STATUS_UNAVAILABLE
    }

  fun indicatesUnavailable(error: Throwable): Boolean {
    val genAi = error as? GenAiException ?: return false
    return when (genAi.errorCode) {
      GenAiException.ErrorCode.NOT_AVAILABLE,
      GenAiException.ErrorCode.FEATURE_NOT_FOUND,
      GenAiException.ErrorCode.AICORE_INCOMPATIBLE,
      GenAiException.ErrorCode.NEEDS_SYSTEM_UPDATE -> true
      else -> false
    }
  }

  fun shouldRetryTextOnly(error: Throwable): Boolean {
    val genAi = error as? GenAiException ?: return true
    return when (genAi.errorCode) {
      GenAiException.ErrorCode.NOT_SUPPORTED,
      GenAiException.ErrorCode.INVALID_INPUT_IMAGE,
      GenAiException.ErrorCode.REQUEST_TOO_LARGE,
      GenAiException.ErrorCode.REQUEST_PROCESSING_ERROR -> true
      else -> false
    }
  }
}
