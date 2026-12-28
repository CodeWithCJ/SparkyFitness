package expo.modules.posetracking

import android.content.Context
import android.graphics.Bitmap
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarker
import com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarkerResult

/** Shared setup and result packing for the camera and video paths. */
object PoseEngine {
  private const val MODEL = "pose_landmarker_full.task"

  fun create(
    context: Context,
    mode: RunningMode,
    onResult: ((PoseLandmarkerResult) -> Unit)? = null,
    onError: ((String) -> Unit)? = null,
  ): PoseLandmarker {
    val builder = PoseLandmarker.PoseLandmarkerOptions.builder()
      .setBaseOptions(BaseOptions.builder().setModelAssetPath(MODEL).build())
      .setRunningMode(mode)
      .setNumPoses(1)
    if (onResult != null) builder.setResultListener { result, _ -> onResult(result) }
    if (onError != null) builder.setErrorListener { error -> onError(error.message ?: "Tracking failed") }
    return PoseLandmarker.createFromOptions(context, builder.build())
  }

  fun pack(
    result: PoseLandmarkerResult?,
    timeMs: Long,
    aspectRatio: Double,
    brightness: Double,
  ): Map<String, Any> {
    val points = ArrayList<Double>()
    val world = ArrayList<Double>()
    result?.landmarks()?.firstOrNull()?.forEach { p ->
      points.add(p.x().toDouble())
      points.add(p.y().toDouble())
      points.add(p.z().toDouble())
      points.add(p.visibility().orElse(0f).toDouble())
    }
    result?.worldLandmarks()?.firstOrNull()?.forEach { p ->
      world.add(p.x().toDouble())
      world.add(p.y().toDouble())
      world.add(p.z().toDouble())
      world.add(p.visibility().orElse(0f).toDouble())
    }
    return mapOf(
      "timeMs" to timeMs.toDouble(),
      "points" to points,
      "worldPoints" to world,
      "aspectRatio" to aspectRatio,
      "brightness" to brightness,
    )
  }

  /** Mean brightness from a coarse sample of the green channel. */
  fun brightness(bitmap: Bitmap): Double {
    var sum = 0L
    var count = 0
    var y = 0
    while (y < bitmap.height) {
      var x = 0
      while (x < bitmap.width) {
        sum += (bitmap.getPixel(x, y) shr 8) and 0xff
        count += 1
        x += 32
      }
      y += 32
    }
    return if (count > 0) sum.toDouble() / count else 0.0
  }
}
