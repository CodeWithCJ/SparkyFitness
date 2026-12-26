import CoreImage
import Foundation
import MediaPipeTasksVision

/// Shared setup and result packing for the camera and video paths.
enum PoseEngine {
  static func modelPath() -> String? {
    let bundle = Bundle(for: PoseTrackingModule.self)
    guard
      let url = bundle.url(forResource: "PoseTrackingAssets", withExtension: "bundle"),
      let assets = Bundle(url: url)
    else { return nil }
    return assets.path(forResource: "pose_landmarker_full", ofType: "task")
  }

  static func options(mode: RunningMode) throws -> PoseLandmarkerOptions {
    guard let path = modelPath() else {
      throw NSError(
        domain: "PoseTracking", code: 1,
        userInfo: [NSLocalizedDescriptionKey: "The body model is missing from this build."])
    }
    let options = PoseLandmarkerOptions()
    options.baseOptions.modelAssetPath = path
    options.runningMode = mode
    options.numPoses = 1
    return options
  }

  static func pack(
    _ result: PoseLandmarkerResult?, timeMs: Int, aspectRatio: Double, brightness: Double
  ) -> [String: Any] {
    var points: [Double] = []
    var world: [Double] = []
    if let person = result?.landmarks.first {
      for p in person {
        points.append(contentsOf: [
          Double(p.x), Double(p.y), Double(p.z), p.visibility?.doubleValue ?? 0,
        ])
      }
    }
    if let person = result?.worldLandmarks.first {
      for p in person {
        world.append(contentsOf: [
          Double(p.x), Double(p.y), Double(p.z), p.visibility?.doubleValue ?? 0,
        ])
      }
    }
    return [
      "timeMs": timeMs,
      "points": points,
      "worldPoints": world,
      "aspectRatio": aspectRatio,
      "brightness": brightness,
    ]
  }

  /// Mean brightness from a coarse sample of the green channel of a BGRA buffer.
  static func brightness(of buffer: CVPixelBuffer) -> Double {
    CVPixelBufferLockBaseAddress(buffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddress(buffer) else { return 0 }
    let width = CVPixelBufferGetWidth(buffer)
    let height = CVPixelBufferGetHeight(buffer)
    let row = CVPixelBufferGetBytesPerRow(buffer)
    let bytes = base.assumingMemoryBound(to: UInt8.self)
    var sum = 0
    var count = 0
    for y in stride(from: 0, to: height, by: 32) {
      for x in stride(from: 0, to: width, by: 32) {
        sum += Int(bytes[y * row + x * 4 + 1])
        count += 1
      }
    }
    return count > 0 ? Double(sum) / Double(count) : 0
  }
}
