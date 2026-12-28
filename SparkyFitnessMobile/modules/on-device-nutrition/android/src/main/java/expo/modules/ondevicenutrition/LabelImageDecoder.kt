package expo.modules.ondevicenutrition

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.os.Build
import android.util.Base64
import java.nio.ByteBuffer

internal class BadImageException(message: String, cause: Throwable? = null) :
  Exception(message, cause)

internal data class TargetDimensions(
  val width: Int,
  val height: Int,
  val inSampleSize: Int
)

/**
 * Decodes base64 label photos into software ARGB_8888 [Bitmap] instances:
 * - [decodeForOcr] preserves full resolution up to [MAX_OCR_SIDE] (so
 *   `prepareLabelPhoto`'s 1600px image is never shrunk before ML Kit OCR,
 *   matching iOS Vision OCR).
 * - [scaleForModel] downscales to <= 1024px long / <= 768px short side to keep
 *   multimodal vision input well inside Gemini Nano's token budget.
 */
internal object LabelImageDecoder {
  const val MAX_OCR_SIDE = 2048
  const val MAX_MODEL_LONG_SIDE = 1024
  const val MAX_MODEL_SHORT_SIDE = 768

  internal fun computeOcrDimensions(srcWidth: Int, srcHeight: Int): TargetDimensions =
    computeTargetDimensions(srcWidth, srcHeight, MAX_OCR_SIDE, MAX_OCR_SIDE)

  internal fun computeModelDimensions(srcWidth: Int, srcHeight: Int): TargetDimensions =
    computeTargetDimensions(srcWidth, srcHeight, MAX_MODEL_LONG_SIDE, MAX_MODEL_SHORT_SIDE)

  internal fun computeTargetDimensions(
    srcWidth: Int,
    srcHeight: Int,
    maxLongSide: Int = MAX_MODEL_LONG_SIDE,
    maxShortSide: Int = MAX_MODEL_SHORT_SIDE
  ): TargetDimensions {
    require(srcWidth > 0 && srcHeight > 0) {
      "Invalid image dimensions: ${srcWidth}x${srcHeight}"
    }
    val longSide = maxOf(srcWidth, srcHeight)
    val shortSide = minOf(srcWidth, srcHeight)
    val scale =
      minOf(
        1.0,
        maxLongSide.toDouble() / longSide.toDouble(),
        maxShortSide.toDouble() / shortSide.toDouble()
      )
    val targetWidth = (srcWidth * scale).toInt().coerceAtLeast(1)
    val targetHeight = (srcHeight * scale).toInt().coerceAtLeast(1)

    var inSampleSize = 1
    while (
      (srcWidth / (inSampleSize * 2)) >= targetWidth &&
        (srcHeight / (inSampleSize * 2)) >= targetHeight
    ) {
      inSampleSize *= 2
    }
    return TargetDimensions(targetWidth, targetHeight, inSampleSize)
  }

  internal fun stripDataUriPrefix(base64: String): String {
    val trimmed = base64.trim()
    val commaIdx = trimmed.indexOf(',')
    return if (trimmed.startsWith("data:", ignoreCase = true) && commaIdx >= 0) {
      trimmed.substring(commaIdx + 1)
    } else {
      trimmed
    }
  }

  fun decodeForOcr(base64: String): Bitmap {
    val payload = stripDataUriPrefix(base64)
    if (payload.isEmpty()) {
      throw BadImageException("Image base64 payload is empty")
    }
    val bytes =
      try {
        Base64.decode(payload, Base64.DEFAULT)
      } catch (e: IllegalArgumentException) {
        throw BadImageException("Invalid base64 image data", e)
      }
    if (bytes.isEmpty()) {
      throw BadImageException("Decoded image bytes are empty")
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      return decodeWithImageDecoder(bytes, MAX_OCR_SIDE, MAX_OCR_SIDE)
    }
    return decodeWithBitmapFactory(bytes, MAX_OCR_SIDE, MAX_OCR_SIDE)
  }

  /**
   * Scales an OCR bitmap down to Gemini Nano's vision bounds. Returns the
   * input [ocrBitmap] directly when it already fits within bounds; callers must
   * check identity (`!==`) before recycling both references.
   */
  fun scaleForModel(ocrBitmap: Bitmap): Bitmap {
    val target = computeModelDimensions(ocrBitmap.width, ocrBitmap.height)
    if (target.width == ocrBitmap.width && target.height == ocrBitmap.height) {
      return ocrBitmap
    }
    return try {
      val scaled = Bitmap.createScaledBitmap(ocrBitmap, target.width, target.height, true)
      if (scaled === ocrBitmap) {
        ocrBitmap
      } else {
        ensureArgb8888(scaled)
      }
    } catch (t: Throwable) {
      throw BadImageException("Failed to scale bitmap for on-device model", t)
    }
  }

  @androidx.annotation.RequiresApi(Build.VERSION_CODES.P)
  private fun decodeWithImageDecoder(
    bytes: ByteArray,
    maxLongSide: Int,
    maxShortSide: Int
  ): Bitmap {
    return try {
      val source = ImageDecoder.createSource(ByteBuffer.wrap(bytes))
      val decoded =
        ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
          // Software-backed bitmap is required for ML Kit / Gemini Nano pixel access.
          decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
          val srcW = info.size.width
          val srcH = info.size.height
          if (srcW > 0 && srcH > 0) {
            val target = computeTargetDimensions(srcW, srcH, maxLongSide, maxShortSide)
            if (target.width != srcW || target.height != srcH) {
              decoder.setTargetSize(target.width, target.height)
            }
          }
        }
      ensureArgb8888(decoded)
    } catch (e: Throwable) {
      // Fall back to BitmapFactory if ImageDecoder rejects an unusual container.
      decodeWithBitmapFactory(bytes, maxLongSide, maxShortSide)
    }
  }

  private fun decodeWithBitmapFactory(
    bytes: ByteArray,
    maxLongSide: Int,
    maxShortSide: Int
  ): Bitmap {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    val srcW = bounds.outWidth
    val srcH = bounds.outHeight
    if (srcW <= 0 || srcH <= 0) {
      throw BadImageException("Could not decode image bounds")
    }

    val target = computeTargetDimensions(srcW, srcH, maxLongSide, maxShortSide)
    val decodeOpts =
      BitmapFactory.Options().apply {
        inSampleSize = target.inSampleSize
        inPreferredConfig = Bitmap.Config.ARGB_8888
      }
    val sampled =
      BitmapFactory.decodeByteArray(bytes, 0, bytes.size, decodeOpts)
        ?: throw BadImageException("Could not decode image bitmap")

    if (sampled.width <= target.width && sampled.height <= target.height) {
      return ensureArgb8888(sampled)
    }
    val exactTarget =
      computeTargetDimensions(sampled.width, sampled.height, maxLongSide, maxShortSide)
    if (exactTarget.width == sampled.width && exactTarget.height == sampled.height) {
      return ensureArgb8888(sampled)
    }
    return try {
      val scaled = Bitmap.createScaledBitmap(sampled, exactTarget.width, exactTarget.height, true)
      if (scaled !== sampled) {
        sampled.recycle()
      }
      ensureArgb8888(scaled)
    } catch (t: Throwable) {
      if (!sampled.isRecycled) {
        sampled.recycle()
      }
      throw BadImageException("Failed to scale decoded bitmap", t)
    }
  }

  private fun ensureArgb8888(bitmap: Bitmap): Bitmap {
    if (bitmap.config == Bitmap.Config.ARGB_8888) {
      return bitmap
    }
    val copy = bitmap.copy(Bitmap.Config.ARGB_8888, false)
    bitmap.recycle()
    return copy ?: throw BadImageException("Failed to convert decoded bitmap to ARGB_8888")
  }
}
