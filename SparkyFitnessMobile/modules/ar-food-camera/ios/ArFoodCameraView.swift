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
  /// Latest world heights of the mapped table, oldest first. They are kept
  /// when ARKit misses, which it often does on plain surfaces.
  private var tableHeights: [Float] = []
  private var tableHeightSeen: TimeInterval = 0
  /// Short misses are normal; after this the readings may be of another surface.
  private let tableHeightLifetime: TimeInterval = 1
  /// Recently tracked surface details by ARKit id, for tables too plain for
  /// ARKit to map as a plane.
  private var detailHeights: [UInt64: (height: Float, seen: TimeInterval)] = [:]
  private let detailLifetime: TimeInterval = 4
  private let minDetailCount = 15
  /// Food is photographed from well within this; the floor is further away.
  private let maxTableDistanceMetres: Float = 0.8
  /// Box around every camera position since tracking became normal. ARKit only
  /// learns real-world size from movement, so a still phone is not trusted.
  private var cameraMin: simd_float3?
  private var cameraMax: simd_float3?
  /// About 1.5 seconds of readings at the emission rate.
  private let steadySampleCount = 6
  private let steadySpreadMetres: Float = 0.01
  private let minCameraTravelMetres: Float = 0.08
  /// Beyond this angle from straight down the far edge of the frame runs off
  /// towards the horizon and the measured size stops meaning anything.
  private let maxTiltDegrees: Float = 65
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
    tableHeights = []
    detailHeights = [:]
    cameraMin = nil
    cameraMax = nil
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

  /// World height of the mapped plane in view, or nil when there is none.
  /// Only mapped planes count: ARKit's single-frame estimate can land on top
  /// of the food, which makes everything measure too small.
  private func mappedPlaneHeight(in size: CGSize, below cameraHeight: Float) -> Float? {
    var hits: [UUID: (count: Int, plane: ARPlaneAnchor, height: Float)] = [:]
    for x in [0.2, 0.5, 0.8] {
      for y in [0.25, 0.5, 0.75] {
        let point = CGPoint(x: size.width * x, y: size.height * y)
        guard
          let query = arView.raycastQuery(
            from: point, allowing: .existingPlaneGeometry, alignment: .horizontal),
          let hit = arSession.raycast(query).first,
          let plane = hit.anchor as? ARPlaneAnchor
        else { continue }
        let height = hit.worldTransform.columns.3.y
        guard height < cameraHeight else { continue }
        hits[plane.identifier] = ((hits[plane.identifier]?.count ?? 0) + 1, plane, height)
      }
    }
    func area(_ plane: ARPlaneAnchor) -> Float {
      return plane.planeExtent.width * plane.planeExtent.height
    }
    // The surface filling most of the frame is the table, not a book or lid.
    return hits.values.max {
      ($0.count, area($0.plane)) < ($1.count, area($1.plane))
    }?.height
  }

  /// Height at which most tracked details sit. A ruler, a plate rim, crumbs
  /// and table edges lie close to one level while food spreads over several,
  /// and the lowest strong level wins so a flat food top is not the table.
  private func detailLevelHeight(frame: ARFrame, below cameraHeight: Float) -> Float? {
    let now = frame.timestamp
    if let cloud = frame.rawFeaturePoints {
      for (id, point) in zip(cloud.identifiers, cloud.points) {
        let drop = cameraHeight - point.y
        if drop > 0.05 && drop < maxTableDistanceMetres {
          detailHeights[id] = (point.y, now)
        }
      }
    }
    detailHeights = detailHeights.filter { now - $0.value.seen <= detailLifetime }
    let heights = detailHeights.values.map { $0.height }.sorted()

    let band: Float = 0.015
    var levels: [(count: Int, height: Float)] = []
    var end = 0
    for start in heights.indices {
      while end < heights.count && heights[end] - heights[start] <= band { end += 1 }
      levels.append((end - start, heights[(start + end) / 2]))
    }
    guard let strongest = levels.map({ $0.count }).max(), strongest >= minDetailCount
    else { return nil }
    guard
      let first = levels.firstIndex(where: {
        $0.count >= minDetailCount && $0.count * 2 >= strongest
      })
    else { return nil }
    // The first match only touches the level; take its fullest band nearby.
    let base = heights[first]
    return levels.indices
      .filter { heights[$0] >= base && heights[$0] - base <= band }
      .max { levels[$0].count < levels[$1].count }
      .map { levels[$0].height }
  }

  /// Adds this frame's reading and returns the table height once the phone has
  /// moved enough and the recent readings agree; nil until then.
  private func steadyTableHeight(frame: ARFrame, in size: CGSize) -> Float? {
    guard case .normal = frame.camera.trackingState else { return nil }
    let column = frame.camera.transform.columns.3
    let position = simd_float3(column.x, column.y, column.z)
    let low = simd_min(cameraMin ?? position, position)
    let high = simd_max(cameraMax ?? position, position)
    cameraMin = low
    cameraMax = high

    // Read on every frame so the details are ready if the plane is lost.
    let mapped = mappedPlaneHeight(in: size, below: position.y)
    let detail = detailLevelHeight(frame: frame, below: position.y)
    if let height = mapped ?? detail {
      tableHeightSeen = frame.timestamp
      tableHeights.append(height)
      if tableHeights.count > steadySampleCount { tableHeights.removeFirst() }
    } else if frame.timestamp - tableHeightSeen > tableHeightLifetime {
      tableHeights = []
    }
    let sorted = tableHeights.sorted()
    guard
      simd_distance(low, high) >= minCameraTravelMetres,
      sorted.count == steadySampleCount,
      sorted[sorted.count - 1] - sorted[0] <= steadySpreadMetres
    else { return nil }
    return sorted[sorted.count / 2]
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
    let cameraTransform = frame.camera.transform
    // The camera looks along its negative Z axis.
    let facingDown = min(1, max(0, cameraTransform.columns.2.y))
    let tilt = acos(facingDown) * 180 / .pi
    var metadata = ArScaleMetadata(
      available: true,
      planeDetected: false,
      cameraDistanceCm: nil,
      frameWidthCm: nil,
      frameHeightCm: nil,
      tiltDegrees: round1(Double(tilt))
    )

    let viewBounds = arView.bounds
    guard viewBounds.width > 0, viewBounds.height > 0 else { return metadata }
    let cameraHeight = cameraTransform.columns.3.y

    guard
      let tableHeight = steadyTableHeight(frame: frame, in: viewBounds.size),
      tilt <= maxTiltDegrees, tableHeight < cameraHeight
    else {
      return metadata
    }

    var table = matrix_identity_float4x4
    table.columns.3.y = tableHeight
    let orientation = window?.windowScene?.interfaceOrientation ?? .portrait
    func onTable(_ x: CGFloat, _ y: CGFloat) -> simd_float3? {
      return frame.camera.unprojectPoint(
        CGPoint(x: x, y: y),
        ontoPlane: table,
        orientation: orientation,
        viewportSize: viewBounds.size
      )
    }

    guard
      let middle = onTable(viewBounds.midX, viewBounds.midY),
      let left = onTable(0, viewBounds.midY),
      let right = onTable(viewBounds.width, viewBounds.midY)
    else {
      return metadata
    }

    let cameraPosition = simd_float3(
      cameraTransform.columns.3.x,
      cameraHeight,
      cameraTransform.columns.3.z
    )
    metadata.planeDetected = true
    metadata.cameraDistanceCm = round1(Double(simd_distance(middle, cameraPosition)) * 100)
    let widthCm = Double(simd_distance(left, right)) * 100
    metadata.frameWidthCm = round1(widthCm)
    // Scale at the centre of the frame, not the table area in view: a tilted
    // phone sees far more table towards the top, which would make the height
    // (and so the food) look many times larger than it is.
    metadata.frameHeightCm = round1(widthCm * Double(viewBounds.height / viewBounds.width))
    return metadata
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
