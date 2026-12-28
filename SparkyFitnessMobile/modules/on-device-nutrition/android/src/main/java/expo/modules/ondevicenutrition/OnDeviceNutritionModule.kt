package expo.modules.ondevicenutrition

import android.graphics.Bitmap
import android.util.Log
import com.google.mlkit.genai.common.DownloadStatus
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.prompt.Generation
import com.google.mlkit.genai.prompt.GenerativeModel
import com.google.mlkit.genai.prompt.ImagePart
import com.google.mlkit.genai.prompt.TextPart
import com.google.mlkit.genai.prompt.generateContentRequest
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizer
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.tasks.await
import java.util.concurrent.atomic.AtomicBoolean

private const val TAG = "OnDeviceNutrition"
private const val EVENT_DOWNLOAD_PROGRESS = "onDownloadProgress"
private const val MAX_OUTPUT_TOKENS = 1024

/**
 * Android on-device Nutrition Facts and Supplement Facts label scanning backed
 * by ML Kit Text Recognition v2 (Play Services) and ML Kit GenAI Prompt API
 * (Gemini Nano via Android AICore).
 *
 * Structured output (`com.google.mlkit:genai-schema` + KSP) is intentionally
 * omitted here: `Feature.STRUCTURED_OUTPUT` is device-gated anyway, and adding
 * a pinned KSP plugin into an Expo Groovy local module conflicts with Expo's
 * dynamic Kotlin/AGP prebuild setup (`android.builtInKotlin=false`). Instead,
 * we use deterministic greedy decoding (`temperature = 0.0f`, `topK = 1`) with
 * an explicit JSON prompt and strict validation in [NutritionResponseParser],
 * paired with JS-side OCR grounding checks.
 */
class OnDeviceNutritionModule : Module() {
  private val availableCache = AtomicBoolean(false)
  private val clientLock = Any()
  private val downloadLock = Any()
  private val inferenceMutex = Mutex()

  @Volatile
  private var moduleScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private var destroyed = false
  private var generativeModel: GenerativeModel? = null
  private var textRecognizer: TextRecognizer? = null
  private var activeDownload: Deferred<String>? = null

  override fun definition() = ModuleDefinition {
    Name("OnDeviceNutrition")

    Events(EVENT_DOWNLOAD_PROGRESS)

    OnCreate {
      synchronized(clientLock) {
        destroyed = false
        if (!moduleScope.coroutineContext.isActiveSafe()) {
          moduleScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        }
      }
    }

    OnDestroy {
      val scopeToCancel: CoroutineScope
      val modelToClose: GenerativeModel?
      val recognizerToClose: TextRecognizer?
      synchronized(clientLock) {
        destroyed = true
        scopeToCancel = moduleScope
        modelToClose = generativeModel
        generativeModel = null
        recognizerToClose = textRecognizer
        textRecognizer = null
      }
      synchronized(downloadLock) {
        activeDownload?.cancel()
        activeDownload = null
      }
      scopeToCancel.cancel()
      try {
        modelToClose?.close()
      } catch (_: Throwable) {}
      try {
        recognizerToClose?.close()
      } catch (_: Throwable) {}
    }

    Function("isAvailable") {
      availableCache.get()
    }

    AsyncFunction("getAvailabilityStatus") { promise: Promise ->
      moduleScope.launch {
        try {
          val statusInt = getOrCreateGenerativeModel().checkStatus()
          val status = AvailabilityStatusMapper.fromFeatureStatus(statusInt)
          availableCache.set(status == AvailabilityStatusMapper.STATUS_AVAILABLE)
          promise.resolve(status)
        } catch (e: CancellationException) {
          promise.reject(CodedException("ERR_CANCELLED", "Availability check cancelled", e))
          throw e
        } catch (t: Throwable) {
          if (AvailabilityStatusMapper.isPermanentUnavailabilityError(t)) {
            Log.d(TAG, "On-device model unavailable: ${t.message}")
            availableCache.set(false)
            promise.resolve(AvailabilityStatusMapper.STATUS_UNAVAILABLE)
          } else {
            Log.w(TAG, "Transient failure checking on-device model status: ${t.message}")
            promise.reject(
              CodedException(
                "ERR_STATUS_CHECK",
                t.message ?: "Failed to check on-device model status",
                t
              )
            )
          }
        }
      }
    }

    AsyncFunction("downloadModel") { promise: Promise ->
      val scope = moduleScope
      val deferred =
        synchronized(downloadLock) {
          val existing = activeDownload
          if (existing != null && existing.isActive) {
            existing
          } else {
            val created = scope.async { runDownload() }
            activeDownload = created
            created.invokeOnCompletion {
              synchronized(downloadLock) {
                if (activeDownload === created) {
                  activeDownload = null
                }
              }
            }
            created
          }
        }

      scope.launch {
        try {
          promise.resolve(deferred.await())
        } catch (e: CancellationException) {
          promise.reject(CodedException("ERR_CANCELLED", "Model download cancelled", e))
          throw e
        } catch (t: Throwable) {
          Log.w(TAG, "downloadModel await failed: ${t.message}", t)
          availableCache.set(false)
          promise.resolve(AvailabilityStatusMapper.STATUS_UNAVAILABLE)
        }
      }
    }

    AsyncFunction("scanLabel") { base64: String, promise: Promise ->
      moduleScope.launch {
        try {
          val result = scanInternal(base64, isSupplement = false)
          promise.resolve(result)
        } catch (e: CancellationException) {
          promise.reject(CodedException("ERR_CANCELLED", "Label scan cancelled", e))
          throw e
        } catch (e: CodedException) {
          promise.reject(e)
        } catch (t: Throwable) {
          Log.w(TAG, "scanLabel failed: ${t.message}", t)
          promise.reject(
            CodedException("ERR_GENERATION_FAILED", t.message ?: "Label scan failed", t)
          )
        }
      }
    }

    AsyncFunction("scanSupplementLabel") { base64: String, promise: Promise ->
      moduleScope.launch {
        try {
          val result = scanInternal(base64, isSupplement = true)
          promise.resolve(result)
        } catch (e: CancellationException) {
          promise.reject(CodedException("ERR_CANCELLED", "Supplement scan cancelled", e))
          throw e
        } catch (e: CodedException) {
          promise.reject(e)
        } catch (t: Throwable) {
          Log.w(TAG, "scanSupplementLabel failed: ${t.message}", t)
          promise.reject(
            CodedException(
              "ERR_GENERATION_FAILED",
              t.message ?: "Supplement label scan failed",
              t
            )
          )
        }
      }
    }
  }

  private fun getOrCreateGenerativeModel(): GenerativeModel =
    synchronized(clientLock) {
      if (destroyed) {
        throw CancellationException("Module destroyed")
      }
      generativeModel ?: Generation.getClient().also { generativeModel = it }
    }

  private fun getOrCreateTextRecognizer(): TextRecognizer =
    synchronized(clientLock) {
      if (destroyed) {
        throw CancellationException("Module destroyed")
      }
      textRecognizer
        ?: TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS).also {
          textRecognizer = it
        }
    }

  private suspend fun runDownload(): String {
    return try {
      val model = getOrCreateGenerativeModel()
      val currentStatus = AvailabilityStatusMapper.fromFeatureStatus(model.checkStatus())
      if (currentStatus == AvailabilityStatusMapper.STATUS_AVAILABLE) {
        availableCache.set(true)
        return AvailabilityStatusMapper.STATUS_AVAILABLE
      }
      if (
        currentStatus != AvailabilityStatusMapper.STATUS_DOWNLOADABLE &&
          currentStatus != AvailabilityStatusMapper.STATUS_DOWNLOADING
      ) {
        availableCache.set(false)
        return AvailabilityStatusMapper.STATUS_UNAVAILABLE
      }

      var totalBytes = 0L
      var downloadedBytes = 0L
      var completed = false
      var failed = false

      model.download().collect { status ->
        when (status) {
          is DownloadStatus.DownloadStarted -> {
            totalBytes = status.bytesToDownload
            downloadedBytes = 0L
            emitDownloadProgress("started", downloadedBytes, totalBytes)
          }
          is DownloadStatus.DownloadProgress -> {
            downloadedBytes = status.totalBytesDownloaded
            emitDownloadProgress("progress", downloadedBytes, totalBytes)
          }
          DownloadStatus.DownloadCompleted -> {
            completed = true
            emitDownloadProgress("completed", totalBytes, totalBytes)
          }
          is DownloadStatus.DownloadFailed -> {
            failed = true
            Log.w(TAG, "AICore model download failed: ${status.e.message}", status.e)
            emitDownloadProgress("failed", downloadedBytes, totalBytes)
          }
        }
      }

      if (completed && !failed) {
        val verifiedStatus = AvailabilityStatusMapper.fromFeatureStatus(model.checkStatus())
        val isReady = verifiedStatus == AvailabilityStatusMapper.STATUS_AVAILABLE
        availableCache.set(isReady)
        if (isReady) {
          AvailabilityStatusMapper.STATUS_AVAILABLE
        } else {
          AvailabilityStatusMapper.STATUS_UNAVAILABLE
        }
      } else {
        availableCache.set(false)
        AvailabilityStatusMapper.STATUS_UNAVAILABLE
      }
    } catch (e: CancellationException) {
      throw e
    } catch (t: Throwable) {
      Log.w(TAG, "Model download threw: ${t.message}", t)
      availableCache.set(false)
      emitDownloadProgress("failed", 0L, 0L)
      AvailabilityStatusMapper.STATUS_UNAVAILABLE
    }
  }

  private fun emitDownloadProgress(
    status: String,
    bytesDownloaded: Long,
    totalBytesToDownload: Long
  ) {
    try {
      sendEvent(
        EVENT_DOWNLOAD_PROGRESS,
        mapOf(
          "status" to status,
          "bytesDownloaded" to bytesDownloaded.toDouble(),
          "totalBytesToDownload" to totalBytesToDownload.toDouble()
        )
      )
    } catch (_: Throwable) {}
  }

  private suspend fun scanInternal(
    base64: String,
    isSupplement: Boolean
  ): Map<String, Any?> =
    inferenceMutex.withLock {
      val model =
        try {
          getOrCreateGenerativeModel()
        } catch (e: CancellationException) {
          throw e
        } catch (t: Throwable) {
          availableCache.set(false)
          throw CodedException("ERR_UNAVAILABLE", "On-device model client unavailable", t)
        }

      val status =
        try {
          AvailabilityStatusMapper.fromFeatureStatus(model.checkStatus())
        } catch (e: CancellationException) {
          throw e
        } catch (t: Throwable) {
          availableCache.set(false)
          throw CodedException("ERR_UNAVAILABLE", "On-device model status check failed", t)
        }
      val isReady = status == AvailabilityStatusMapper.STATUS_AVAILABLE
      availableCache.set(isReady)
      if (!isReady) {
        throw CodedException("ERR_UNAVAILABLE", "On-device model is not available ($status)", null)
      }

      val ocrBitmap =
        try {
          LabelImageDecoder.decodeForOcr(base64)
        } catch (e: BadImageException) {
          throw CodedException("ERR_BAD_IMAGE", e.message ?: "Invalid image data", e)
        }

      var modelBitmap: Bitmap? = null
      try {
        val ocrText = recognizeLabelText(ocrBitmap)
        modelBitmap =
          try {
            LabelImageDecoder.scaleForModel(ocrBitmap)
          } catch (e: BadImageException) {
            throw CodedException("ERR_BAD_IMAGE", e.message ?: "Failed to scale image", e)
          }
        if (modelBitmap !== ocrBitmap && !ocrBitmap.isRecycled) {
          ocrBitmap.recycle()
        }
        val prompt =
          if (isSupplement) {
            LabelPrompts.supplementPrompt(ocrText)
          } else {
            LabelPrompts.nutritionPrompt(ocrText)
          }
        val responseText = generateResponseText(model, modelBitmap, prompt, ocrText)
        try {
          if (isSupplement) {
            NutritionResponseParser.parseSupplementLabel(responseText, ocrText)
          } else {
            NutritionResponseParser.parseNutritionLabel(responseText, ocrText)
          }
        } catch (e: NutritionParseException) {
          Log.w(TAG, "Failed to parse on-device model JSON: ${e.cause?.message ?: e.message}")
          throw CodedException("ERR_PARSE_FAILED", e.message ?: "Failed to parse label JSON", e)
        }
      } finally {
        if (modelBitmap != null && modelBitmap !== ocrBitmap && !modelBitmap.isRecycled) {
          modelBitmap.recycle()
        }
        if (!ocrBitmap.isRecycled) {
          ocrBitmap.recycle()
        }
      }
    }

  private suspend fun recognizeLabelText(bitmap: Bitmap): String {
    return try {
      val recognizer = getOrCreateTextRecognizer()
      val inputImage = InputImage.fromBitmap(bitmap, 0)
      val visionText = recognizer.process(inputImage).await()
      val boxes = mutableListOf<OcrLineBox>()
      for (block in visionText.textBlocks) {
        for (line in block.lines) {
          val rect = line.boundingBox ?: continue
          boxes.add(
            OcrLineBox(
              text = line.text,
              left = rect.left,
              top = rect.top,
              right = rect.right,
              bottom = rect.bottom
            )
          )
        }
      }
      OcrLayoutFormatter.format(boxes)
    } catch (e: CancellationException) {
      throw e
    } catch (t: Throwable) {
      Log.w(TAG, "ML Kit text recognition failed: ${t.message}", t)
      ""
    }
  }

  private suspend fun generateResponseText(
    model: GenerativeModel,
    bitmap: Bitmap,
    prompt: String,
    ocrText: String
  ): String {
    val multimodalResponse =
      try {
        val request =
          generateContentRequest(ImagePart(bitmap), TextPart(prompt)) {
            temperature = 0.0f
            topK = 1
            candidateCount = 1
            maxOutputTokens = MAX_OUTPUT_TOKENS
          }
        model.generateContent(request)
      } catch (e: CancellationException) {
        throw e
      } catch (multimodalError: Throwable) {
        if (AvailabilityStatusMapper.indicatesUnavailable(multimodalError)) {
          availableCache.set(false)
          throw CodedException(
            "ERR_UNAVAILABLE",
            multimodalError.message ?: "On-device model is unavailable",
            multimodalError
          )
        }
        if (ocrText.isBlank() || !AvailabilityStatusMapper.shouldRetryTextOnly(multimodalError)) {
          throw CodedException(
            "ERR_GENERATION_FAILED",
            multimodalError.message ?: "Multimodal generation failed",
            multimodalError
          )
        }
        Log.d(
          TAG,
          "Multimodal generation failed (${multimodalError.message}); retrying text-only with OCR"
        )
        try {
          val textOnlyRequest =
            generateContentRequest(TextPart(prompt)) {
              temperature = 0.0f
              topK = 1
              candidateCount = 1
              maxOutputTokens = MAX_OUTPUT_TOKENS
            }
          model.generateContent(textOnlyRequest)
        } catch (e: CancellationException) {
          throw e
        } catch (textOnlyError: Throwable) {
          if (AvailabilityStatusMapper.indicatesUnavailable(textOnlyError)) {
            availableCache.set(false)
            throw CodedException(
              "ERR_UNAVAILABLE",
              textOnlyError.message ?: "On-device model is unavailable",
              textOnlyError
            )
          }
          throw CodedException(
            "ERR_GENERATION_FAILED",
            textOnlyError.message ?: multimodalError.message ?: "On-device generation failed",
            textOnlyError
          )
        }
      }

    val candidate = multimodalResponse.candidates.firstOrNull()
    if (AvailabilityStatusMapper.isTruncatedFinishReason(candidate?.finishReason)) {
      Log.w(TAG, "On-device model response truncated at MAX_TOKENS")
      throw CodedException(
        "ERR_TRUNCATED",
        "Model response was truncated at token limit",
        null
      )
    }
    val text = candidate?.text?.trim().orEmpty()
    if (text.isEmpty()) {
      throw CodedException("ERR_GENERATION_FAILED", "Model returned an empty response", null)
    }
    return text
  }
}

private fun kotlin.coroutines.CoroutineContext.isActiveSafe(): Boolean =
  this[kotlinx.coroutines.Job]?.isActive == true
