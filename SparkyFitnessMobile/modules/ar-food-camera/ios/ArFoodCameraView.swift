import UIKit
import ARKit
import SceneKit
import CoreImage
import simd
import ExpoModulesCore

/// Holds a weak reference to the view showing the AR camera so the module's
/// `capture` function can take the current frame from JavaScript.
final class ArFoodCameraRegistry {
  static weak var activeView: ArFoodCameraView?
}

/// Real-world measurements of the camera frame at the detected horizontal
/// table plane. Distances are centimetres; tilt is degrees from looking
/// straight down at the plane (0 = perpendicular, 90 = level).
struct ArScaleMetadata: Equatable {
  var available: Bool
  var planeDetected: Bool
  var cameraDistanceCm: Double?
  var frameWidthCm: Double?
  var frameHeightCm: Double?
  var tiltDegrees: Double?

  func dictionary() -> [String: Any] {
    return [
      "available": available,
      "planeDetected": planeDetected,
      "cameraDistanceCm": cameraDistanceCm ?? NSNull(),
      "frameWidthCm": frameWidthCm ?? NSNull(),
      "frameHeightCm": frameHeightCm ?? NSNull(),
      "tiltDegrees": tiltDegrees ?? NSNull(),
    ]
  }

  /// Ignores small measurement jitter so the bridge only hears real changes.
  func approximatelyEquals(_ other: ArScaleMetadata) -> Bool {
    guard available == other.available, planeDetected == other.planeDetected else {
      return false
    }
    return close(cameraDistanceCm, other.cameraDistanceCm, tolerance: 0.5)
      && close(frameWidthCm, other.frameWidthCm, tolerance: 1.0)
      && close(frameHeightCm, other.frameHeightCm, tolerance: 1.0)
      && close(tiltDegrees, other.tiltDegrees, tolerance: 1.0)
  }

  private func close(_ a: Double?, _ b: Double?, tolerance: Double) -> Bool {
    switch (a, b) {
    case (nil, nil):
      return true
    case let (left?, right?):
      return abs(left - right) <= tolerance
    default:
      return false
    }
  }
}

enum ArFoodCameraError: Error {
  case notRunning
  case noFrame
  case captureFailed
}

private func round1(_ value: Double) -> Double {
  return (value * 10).rounded() / 10
}

public class ArFoodCameraView: ExpoView, ARSCNViewDelegate {
  let onScaleStatus = EventDispatcher()

  private let arView = ARSCNView(frame: .zero)
  private let arSession = ARSession()
  private var isRunning = false
  private var hasEmitted = false
  private var latestMetadata = ArScaleMetadata(
    available: true,
    planeDetected: false,
    cameraDistanceCm: nil,
    frameWidthCm: nil,
    frameHeightCm: nil,
    tiltDegrees: nil
  )
  private var lastEmissionTime: CFTimeInterval = 0
  /// At most four scale updates per second reach JavaScript.
  private let emissionInterval: CFTimeInterval = 0.25

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    backgroundColor = .black
    arView.frame = bounds
    arView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    // ARSCNView needs a non-nil scene to draw the camera feed and run its
    // render delegate. Without it the view stays black and emits no scale
    // updates, so the badge stays on "Detecting table..." forever.
    arView.scene = SCNScene()
    arView.session = arSession
    arView.delegate = self
    arView.automaticallyUpdatesLighting = true
    arView.showsStatistics = false
    addSubview(arView)
    isUserInteractionEnabled = false
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    arView.frame = bounds
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil {
      startSession()
    } else {
      stopSession()
    }
  }

  deinit {
    arSession.pause()
    if ArFoodCameraRegistry.activeView === self {
      ArFoodCameraRegistry.activeView = nil
    }
  }

  // MARK: - Session lifecycle

  private func startSession() {
    guard arFoodCameraSupported else {
      publishUnavailable()
      return
    }
    guard !isRunning else { return }
    let configuration = ARWorldTrackingConfiguration()
    configuration.planeDetection = [.horizontal]
    configuration.environmentTexturing = .none
    arSession.run(configuration, options: [.resetTracking, .removeExistingAnchors])
    isRunning = true
    hasEmitted = false
    latestMetadata = ArScaleMetadata(
      available: true,
      planeDetected: false,
      cameraDistanceCm: nil,
      frameWidthCm: nil,
      frameHeightCm: nil,
      tiltDegrees: nil
    )
    ArFoodCameraRegistry.activeView = self
  }

  private func stopSession() {
    guard isRunning else { return }
    arSession.pause()
    isRunning = false
    if ArFoodCameraRegistry.activeView === self {
      ArFoodCameraRegistry.activeView = nil
    }
  }

  private func publishUnavailable() {
    let metadata = ArScaleMetadata(
      available: false,
      planeDetected: false,
      cameraDistanceCm: nil,
      frameWidthCm: nil,
      frameHeightCm: nil,
      tiltDegrees: nil
    )
    latestMetadata = metadata
    onScaleStatus(metadata.dictionary())
  }

  // MARK: - ARKit callbacks

  public func renderer(_ renderer: SCNSceneRenderer, updateAtTime time: TimeInterval) {
    let now = CACurrentMediaTime()
    guard now - lastEmissionTime >= emissionInterval else { return }
    lastEmissionTime = now
    DispatchQueue.main.async { [weak self] in
      self?.emitCurrentStatus()
    }
  }

  public func session(_ session: ARSession, didFailWithError error: Error) {
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.isRunning = false
      if ArFoodCameraRegistry.activeView === self {
        ArFoodCameraRegistry.activeView = nil
      }
      self.publishUnavailable()
    }
  }

  // MARK: - Measurement

  private func emitCurrentStatus() {
    guard isRunning, let frame = arSession.currentFrame else { return }
    let metadata = measureScale(frame: frame)
    if hasEmitted && metadata.approximatelyEquals(latestMetadata) {
      return
    }
    hasEmitted = true
    latestMetadata = metadata
    onScaleStatus(metadata.dictionary())
  }

  private func raycast(at point: CGPoint) -> ARRaycastResult? {
    guard let query = arView.raycastQuery(
      from: point,
      allowing: .estimatedPlane,
      alignment: .horizontal
    ) else {
      return nil
    }
    return arSession.raycast(query).first
  }

  /// Centre crop that makes the captured ARKit image match the aspect-fill
  /// preview the user sees in `arView`.
  private func previewCropRect(
    for imageExtent: CGRect,
    orientation: UIImage.Orientation
  ) -> CGRect {
    guard
      imageExtent.width > 0, imageExtent.height > 0,
      bounds.width > 0, bounds.height > 0
    else {
      return imageExtent
    }
    let isPortraitOutput = orientation == .right || orientation == .left
    let targetPixelAspect = isPortraitOutput
      ? bounds.height / bounds.width
      : bounds.width / bounds.height
    let currentAspect = imageExtent.width / imageExtent.height
    var crop = imageExtent
    if currentAspect > targetPixelAspect {
      let width = imageExtent.height * targetPixelAspect
      crop = CGRect(
        x: imageExtent.midX - width / 2,
        y: imageExtent.minY,
        width: width,
        height: imageExtent.height
      )
    } else if currentAspect < targetPixelAspect {
      let height = imageExtent.width / targetPixelAspect
      crop = CGRect(
        x: imageExtent.minX,
        y: imageExtent.midY - height / 2,
        width: imageExtent.width,
        height: height
      )
    }
    let clamped = crop.integral.intersection(imageExtent)
    return clamped.isNull || clamped.isEmpty ? imageExtent : clamped
  }

  private func currentImageOrientation() -> UIImage.Orientation {
    let interfaceOrientation = window?.windowScene?.interfaceOrientation ?? .portrait
    switch interfaceOrientation {
    case .portrait:
      return .right
    case .portraitUpsideDown:
      return .left
    case .landscapeLeft:
      return .down
    case .landscapeRight:
      return .up
    case .unknown:
      return .right
    @unknown default:
      return .right
    }
  }

  private func measureScale(frame: ARFrame) -> ArScaleMetadata {
    let viewBounds = arView.bounds
    guard viewBounds.width > 0, viewBounds.height > 0 else {
      return ArScaleMetadata(
        available: true,
        planeDetected: false,
        cameraDistanceCm: nil,
        frameWidthCm: nil,
        frameHeightCm: nil,
        tiltDegrees: nil
      )
    }

    let cameraTransform = frame.camera.transform
    let forward = simd_normalize(
      simd_float3(
        -cameraTransform.columns.2.x,
        -cameraTransform.columns.2.y,
        -cameraTransform.columns.2.z
      )
    )
    let vertical = simd_float3(0, 1, 0)
    let facingUp = Double(min(1, max(0, abs(simd_dot(forward, vertical)))))
    let tilt = acos(facingUp) * 180 / .pi

    let center = CGPoint(x: viewBounds.midX, y: viewBounds.midY)
    guard let centerHit = raycast(at: center) else {
      return ArScaleMetadata(
        available: true,
        planeDetected: false,
        cameraDistanceCm: nil,
        frameWidthCm: nil,
        frameHeightCm: nil,
        tiltDegrees: round1(Double(tilt))
      )
    }

    let hitTranslation = centerHit.worldTransform.columns.3
    let hitPosition = simd_float3(hitTranslation.x, hitTranslation.y, hitTranslation.z)
    let cameraTranslation = cameraTransform.columns.3
    let cameraPosition = simd_float3(
      cameraTranslation.x,
      cameraTranslation.y,
      cameraTranslation.z
    )
    let distanceMeters = max(Double(simd_distance(hitPosition, cameraPosition)), 0.05)
    let distanceCm = distanceMeters * 100

    // Raycast the four midpoints of the preview edges against the table plane
    // so the measured span follows the plane even when the phone is tilted.
    let left = raycast(at: CGPoint(x: 0, y: viewBounds.midY))
    let right = raycast(at: CGPoint(x: viewBounds.width, y: viewBounds.midY))
    let top = raycast(at: CGPoint(x: viewBounds.midX, y: 0))
    let bottom = raycast(at: CGPoint(x: viewBounds.midX, y: viewBounds.height))

    var widthCm: Double?
    var heightCm: Double?
    if let left, let right {
      widthCm = simdDistanceCm(left.worldTransform, right.worldTransform)
    }
    if let top, let bottom {
      heightCm = simdDistanceCm(top.worldTransform, bottom.worldTransform)
    }

    // Edges may miss a small table while the centre hits it; estimate the span
    // at that depth from the camera intrinsics instead.
    let intrinsics = frame.camera.intrinsics
    let resolution = frame.camera.imageResolution
    let fx = Double(intrinsics.columns.0.x)
    let fy = Double(intrinsics.columns.1.y)
    let orientation = currentImageOrientation()
    let isPortrait = orientation == .right || orientation == .left
    if fx > 0, fy > 0, resolution.width > 0, resolution.height > 0 {
      let crop = previewCropRect(
        for: CGRect(origin: .zero, size: resolution),
        orientation: orientation
      )
      let visibleWidthFraction = Double(crop.width) / Double(resolution.width)
      let visibleHeightFraction = Double(crop.height) / Double(resolution.height)
      if widthCm == nil {
        let sensorSpan = isPortrait
          ? (Double(resolution.height) / fy) * visibleHeightFraction
          : (Double(resolution.width) / fx) * visibleWidthFraction
        widthCm = distanceMeters * sensorSpan * 100
      }
      if heightCm == nil {
        let sensorSpan = isPortrait
          ? (Double(resolution.width) / fx) * visibleWidthFraction
          : (Double(resolution.height) / fy) * visibleHeightFraction
        heightCm = distanceMeters * sensorSpan * 100
      }
    }

    return ArScaleMetadata(
      available: true,
      planeDetected: true,
      cameraDistanceCm: round1(distanceCm),
      frameWidthCm: widthCm.map(round1),
      frameHeightCm: heightCm.map(round1),
      tiltDegrees: round1(Double(tilt))
    )
  }

  private func simdDistanceCm(_ a: simd_float4x4, _ b: simd_float4x4) -> Double {
    let pa = simd_float3(a.columns.3.x, a.columns.3.y, a.columns.3.z)
    let pb = simd_float3(b.columns.3.x, b.columns.3.y, b.columns.3.z)
    return Double(simd_distance(pa, pb)) * 100
  }

  // MARK: - Capture

  static func captureActiveView() throws -> [String: Any?] {
    guard let view = ArFoodCameraRegistry.activeView else {
      throw ArFoodCameraError.notRunning
    }
    return try view.capturePhoto()
  }

  func capturePhoto() throws -> [String: Any?] {
    guard isRunning, let frame = arSession.currentFrame else {
      throw ArFoodCameraError.noFrame
    }
    let metadata = measureScale(frame: frame)
    latestMetadata = metadata

    let pixelBuffer = frame.capturedImage
    let ciImage = CIImage(cvPixelBuffer: pixelBuffer)
    let context = CIContext(options: nil)
    let orientation = currentImageOrientation()
    let cropRect = previewCropRect(for: ciImage.extent, orientation: orientation)
    guard let cgImage = context.createCGImage(ciImage, from: cropRect) else {
      throw ArFoodCameraError.captureFailed
    }
    let image = UIImage(cgImage: cgImage, scale: 1.0, orientation: orientation)
    guard let jpegData = image.jpegData(compressionQuality: 0.85) else {
      throw ArFoodCameraError.captureFailed
    }
    let fileURL = FileManager.default.temporaryDirectory
      .appendingPathComponent("ar-food-\(UUID().uuidString).jpg")
    try jpegData.write(to: fileURL, options: .atomic)

    return [
      "imageUri": fileURL.absoluteString,
      "scaleMetadata": metadata.dictionary(),
    ]
  }
}
