import AVFoundation
import ExpoModulesCore
import MediaPipeTasksVision

public class PoseTrackingModule: Module, @unchecked Sendable {
  private let videoQueue = DispatchQueue(label: "sparky.pose.video", qos: .userInitiated)
  // Each analysis has its own number; cancelling or starting moves it on.
  private var latestRun = 0
  private let runLock = NSLock()

  private func nextRun() -> Int {
    runLock.lock()
    defer { runLock.unlock() }
    latestRun += 1
    return latestRun
  }

  private func isCurrent(_ run: Int) -> Bool {
    runLock.lock()
    defer { runLock.unlock() }
    return latestRun == run
  }

  public func definition() -> ModuleDefinition {
    Name("PoseTracking")
    Events("onProgress")

    AsyncFunction("analyzeVideo") { (uri: String, fps: Double, promise: Promise) in
      let run = self.nextRun()
      guard let url = URL(string: uri) else {
        promise.reject("ERR_POSE_VIDEO", "That video cannot be opened.")
        return
      }
      let asset = AVURLAsset(url: url)
      Task {
        do {
          guard try await !asset.loadTracks(withMediaType: .video).isEmpty else {
            throw self.failure("That file has no video.")
          }
          let seconds = CMTimeGetSeconds(try await asset.load(.duration))
          let durationMs = Int(seconds * 1000)
          if durationMs > 120_000 { throw self.failure("too_long") }
          // Tracking is long, blocking work, so it runs on its own queue.
          self.videoQueue.async {
            do {
              promise.resolve(try self.analyze(asset: asset, durationMs: durationMs, fps: fps, run: run))
            } catch {
              promise.reject("ERR_POSE_VIDEO", error.localizedDescription)
            }
          }
        } catch {
          promise.reject("ERR_POSE_VIDEO", error.localizedDescription)
        }
      }
    }

    Function("cancelAnalysis") { _ = self.nextRun() }

    View(PoseCameraView.self) {
      Events("onPose", "onCameraError")
      Prop("active") { (view: PoseCameraView, active: Bool) in view.setActive(active) }
      Prop("facing") { (view: PoseCameraView, facing: String) in view.setFacing(facing) }
      // Only Android has to set the camera up differently for recording.
      Prop("recordVideo") { (_: PoseCameraView, _: Bool) in }
      AsyncFunction("startRecording") { (view: PoseCameraView) in view.startRecording() }
      AsyncFunction("stopRecording") { (view: PoseCameraView, promise: Promise) in
        view.stopRecording(promise)
      }
    }
  }

  private func failure(_ message: String) -> NSError {
    NSError(domain: "PoseTracking", code: 2, userInfo: [NSLocalizedDescriptionKey: message])
  }

  private func analyze(asset: AVURLAsset, durationMs: Int, fps: Double, run: Int) throws -> [String: Any] {
    // The generator applies the video's rotation, so frames arrive upright.
    let generator = AVAssetImageGenerator(asset: asset)
    generator.appliesPreferredTrackTransform = true
    generator.maximumSize = CGSize(width: 640, height: 640)
    let step = 1000 / max(1, min(30, fps))
    let tolerance = CMTime(value: CMTimeValue(step / 2), timescale: 1000)
    generator.requestedTimeToleranceBefore = tolerance
    generator.requestedTimeToleranceAfter = tolerance

    let landmarker = try PoseLandmarker(options: PoseEngine.options(mode: .video))
    var frames: [[String: Any]] = []
    let total = Int(Double(durationMs) / step)
    for index in 0..<total {
      if !isCurrent(run) { throw failure("cancelled") }
      let timeMs = Int(Double(index) * step) + 1
      try autoreleasepool {
        let time = CMTime(value: CMTimeValue(timeMs), timescale: 1000)
        guard let image = try? generator.copyCGImage(at: time, actualTime: nil) else { return }
        let result = try landmarker.detect(
          videoFrame: MPImage(uiImage: UIImage(cgImage: image)),
          timestampInMilliseconds: timeMs)
        frames.append(
          PoseEngine.pack(
            result, timeMs: timeMs,
            aspectRatio: Double(image.width) / Double(image.height), brightness: 128))
      }
      if index % 10 == 0 {
        sendEvent("onProgress", ["done": index, "total": total])
      }
    }
    if !isCurrent(run) { throw failure("cancelled") }
    return ["frames": frames, "durationMs": durationMs]
  }
}
