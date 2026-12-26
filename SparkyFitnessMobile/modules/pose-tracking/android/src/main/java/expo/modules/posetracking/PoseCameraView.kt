package expo.modules.posetracking

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Matrix
import android.os.SystemClock
import android.util.Size
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarker
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.util.concurrent.Executors

class PoseCameraView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onPose by EventDispatcher()
  private val onCameraError by EventDispatcher()

  private val previewView = PreviewView(context).apply {
    scaleType = PreviewView.ScaleType.FIT_CENTER
    // A SurfaceView ignores React Native's layout and clipping.
    implementationMode = PreviewView.ImplementationMode.COMPATIBLE
  }
  private val executor = Executors.newSingleThreadExecutor()
  private var provider: ProcessCameraProvider? = null
  private var landmarker: PoseLandmarker? = null
  private var facing = "front"
  private var active = false
  @Volatile private var busySinceMs = 0L
  private var lastMs = 0L
  @Volatile private var aspectRatio = 0.75
  @Volatile private var brightness = 0.0

  init {
    addView(previewView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
  }

  // React Native does not lay out children added by a native view.
  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    val width = right - left
    val height = bottom - top
    previewView.measure(
      MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY),
    )
    previewView.layout(0, 0, width, height)
  }

  fun setActive(value: Boolean) {
    active = value
    if (value) start() else stop()
  }

  fun setFacing(value: String) {
    if (value == facing) return
    facing = value
    if (active) start()
  }

  fun release() {
    // A camera still opening must not bind after this.
    active = false
    stop()
    executor.execute {
      landmarker?.close()
      landmarker = null
    }
    executor.shutdown()
  }

  private fun stop() {
    provider?.unbindAll()
  }

  private fun start() {
    val owner = appContext.currentActivity as? LifecycleOwner ?: return
    val future = ProcessCameraProvider.getInstance(context)
    future.addListener({
      if (!active) return@addListener
      try {
        if (landmarker == null) {
          landmarker = PoseEngine.create(
            context,
            RunningMode.LIVE_STREAM,
            onResult = { result ->
              busySinceMs = 0
              val packed = PoseEngine.pack(result, result.timestampMs(), aspectRatio, brightness)
              post { onPose(packed) }
            },
            onError = { message ->
              busySinceMs = 0
              post { onCameraError(mapOf("message" to message)) }
            },
          )
        }
        val cameraProvider = future.get()
        provider = cameraProvider
        val preview = Preview.Builder().build()
        preview.surfaceProvider = previewView.surfaceProvider
        val analysis = ImageAnalysis.Builder()
          .setResolutionSelector(
            ResolutionSelector.Builder()
              .setResolutionStrategy(
                ResolutionStrategy(
                  Size(640, 480),
                  ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER,
                ),
              )
              .build(),
          )
          .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888)
          .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
          .build()
        analysis.setAnalyzer(executor) { image -> analyze(image) }
        val selector = if (facing == "back") CameraSelector.DEFAULT_BACK_CAMERA
          else CameraSelector.DEFAULT_FRONT_CAMERA
        cameraProvider.unbindAll()
        cameraProvider.bindToLifecycle(owner, selector, preview, analysis)
      } catch (error: Exception) {
        onCameraError(mapOf("message" to (error.message ?: "The camera could not be opened.")))
      }
    }, ContextCompat.getMainExecutor(context))
  }

  private fun analyze(image: ImageProxy) {
    image.use {
      val tracker = landmarker ?: return
      val now = SystemClock.uptimeMillis()
      // About 15 a second, and never a second frame while one is being read.
      if (busySinceMs != 0L && now - busySinceMs < 1000) return
      if (now - lastMs < 60) return
      lastMs = now
      val source = image.toBitmap()
      val matrix = Matrix().apply {
        postRotate(image.imageInfo.rotationDegrees.toFloat())
        // Mirrored like the preview, so left and right match what the person sees.
        if (facing == "front") postScale(-1f, 1f)
      }
      val upright: Bitmap =
        Bitmap.createBitmap(source, 0, 0, source.width, source.height, matrix, true)
      aspectRatio = upright.width.toDouble() / upright.height
      brightness = PoseEngine.brightness(upright)
      busySinceMs = now
      tracker.detectAsync(BitmapImageBuilder(upright).build(), now)
    }
  }
}
