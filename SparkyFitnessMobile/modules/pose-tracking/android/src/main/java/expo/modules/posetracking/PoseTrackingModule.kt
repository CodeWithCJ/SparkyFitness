package expo.modules.posetracking

import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.net.Uri
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.vision.core.RunningMode
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.Executors

class PoseTrackingModule : Module() {
  private val videoExecutor = Executors.newSingleThreadExecutor()
  @Volatile private var cancelled = false

  override fun definition() = ModuleDefinition {
    Name("PoseTracking")
    Events("onProgress")

    AsyncFunction("analyzeVideo") { uri: String, fps: Double, promise: Promise ->
      cancelled = false
      videoExecutor.execute {
        try {
          promise.resolve(analyze(uri, fps))
        } catch (error: Exception) {
          promise.reject("ERR_POSE_VIDEO", error.message ?: "The video could not be read.", error)
        }
      }
    }

    Function("cancelAnalysis") { cancelled = true }

    View(PoseCameraView::class) {
      Events("onPose", "onCameraError")
      Prop("active") { view: PoseCameraView, active: Boolean -> view.setActive(active) }
      Prop("facing") { view: PoseCameraView, facing: String -> view.setFacing(facing) }
      OnViewDestroys { view: PoseCameraView -> view.release() }
    }
  }

  private fun analyze(uri: String, fps: Double): Map<String, Any> {
    val context = requireNotNull(appContext.reactContext) { "The app is not ready." }
    val retriever = MediaMetadataRetriever()
    try {
      retriever.setDataSource(context, Uri.parse(uri))
      val durationMs = retriever
        .extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()
        ?: throw IllegalStateException("That file has no video.")
      if (durationMs > 120_000) throw IllegalStateException("too_long")
      val step = 1000.0 / fps.coerceIn(1.0, 30.0)
      val total = (durationMs / step).toInt()
      val frames = ArrayList<Map<String, Any>>()
      PoseEngine.create(context, RunningMode.VIDEO).use { landmarker ->
        for (index in 0 until total) {
          if (cancelled) throw IllegalStateException("cancelled")
          val timeMs = (index * step).toLong() + 1
          // Scaled frames arrive already rotated upright.
          val frame = retriever.getScaledFrameAtTime(
            timeMs * 1000, MediaMetadataRetriever.OPTION_CLOSEST, 640, 640,
          ) ?: continue
          val bitmap = if (frame.config == Bitmap.Config.ARGB_8888) frame
            else frame.copy(Bitmap.Config.ARGB_8888, false)
          val result = landmarker.detectForVideo(BitmapImageBuilder(bitmap).build(), timeMs)
          frames.add(
            PoseEngine.pack(result, timeMs, bitmap.width.toDouble() / bitmap.height, 128.0),
          )
          if (index % 10 == 0) {
            sendEvent("onProgress", mapOf("done" to index, "total" to total))
          }
        }
      }
      return mapOf("frames" to frames, "durationMs" to durationMs.toDouble())
    } finally {
      retriever.release()
    }
  }
}
