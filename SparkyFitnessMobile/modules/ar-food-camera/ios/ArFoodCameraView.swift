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

/// How the last reading was made. Distances are centimetres unless named.
struct ArScaleDiagnostics: Equatable {
  /// `ready`, or the first thing that stops the scale.
  var state = "starting"
  /// `plane` or `points`: what the table height was read from.
  var source: String?
  var planesInView = 0
  var trackedPoints = 0
  var readings = 0
  var spreadMm: Double?
  var travelCm: Double?
  var tableBelowCm: Double?
  /// Set on a photo: `still` or `video`, with its size and ARKit's reason when
  /// no still came.
  var photo: String?
  var photoPixels: String?
  var error: String?

  func dictionary() -> [String: Any] {
    return [
      "state": state,
      "source": source ?? NSNull(),
      "planesInView": planesInView,
      "trackedPoints": trackedPoints,
      "readings": readings,
      "spreadMm": spreadMm ?? NSNull(),
      "travelCm": travelCm ?? NSNull(),
      "tableBelowCm": tableBelowCm ?? NSNull(),
      "photo": photo ?? NSNull(),
      "photoPixels": photoPixels ?? NSNull(),
      "error": error ?? NSNull(),
    ]
  }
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
  /// Why there is or is not a scale, for the app's log. Never shown to people.
  var diagnostics = ArScaleDiagnostics()

  func dictionary() -> [String: Any] {
    return [
      "available": available,
      "planeDetected": planeDetected,
      "cameraDistanceCm": cameraDistanceCm ?? NSNull(),
      "frameWidthCm": frameWidthCm ?? NSNull(),
      "frameHeightCm": frameHeightCm ?? NSNull(),
      "tiltDegrees": tiltDegrees ?? NSNull(),
      "diagnostics": diagnostics.dictionary(),
    ]
  }

  /// Ignores small measurement jitter so the bridge only hears real changes.
  func approximatelyEquals(_ other: ArScaleMetadata) -> Bool {
    guard
      available == other.available,
      planeDetected == other.planeDetected,
      diagnostics.state == other.diagnostics.state,
      diagnostics.source == other.diagnostics.source
    else {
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
  private var diagnostics = ArScaleDiagnostics()
  /// Whether this phone can take full-resolution stills during the session.
  private var capturesStills = false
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
  /// Whether the last level read came from a point seen in that same frame.
  private var detailSeenThisFrame = false
  private let detailLifetime: TimeInterval = 4
  private let minDetailCount = 15
  /// How far below the phone the table may be. Food is photographed from well
  /// within this; the floor is further away.
  private let maxTableDistanceMetres: Float = 0.8
  /// Box around every camera position since tracking became normal. ARKit only
  /// learns real-world size from movement, so a still phone is not trusted.
  private var cameraMin: simd_float3?
  private var cameraMax: simd_float3?
  /// About 1.5 seconds of readings at the emission rate.
  private let steadySampleCount = 6
  private let steadySpreadMetres: Float = 0.01
  private let minCameraTravelMetres: Float = 0.08
  /// The last steady table height. It outlives a short miss, so a photo taken
  /// just after the badge said ready is still measured.
  private var steadyHeight: (height: Float, seen: TimeInterval)?
  /// Past this angle from straight down the scale differs too much across the
  /// photo to size food with. `MAX_TILT_DEGREES` in arScaleLabel.ts matches it.
  private let maxTiltDegrees: Float = 30
  /// Long edge of the saved photo, the size the app uploads.
  private let maxPhotoPixels: CGFloat = 1600
  /// ARKit gives no promise that a still ever arrives; the video frame is used
  /// after this.
  private let stillTimeout: TimeInterval = 3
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
    if #available(iOS 16.0, *),
      let format = ARWorldTrackingConfiguration.recommendedVideoFormatForHighResolutionFrameCapturing
    {
      configuration.videoFormat = format
      capturesStills = true
    } else {
      capturesStills = false
    }
    arSession.run(configuration, options: [.resetTracking, .removeExistingAnchors])
    isRunning = true
    hasEmitted = false
    tableHeights = []
    steadyHeight = nil
    diagnostics = ArScaleDiagnostics()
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

  private func publishUnavailable(error: Error? = nil) {
    var metadata = ArScaleMetadata(
      available: false,
      planeDetected: false,
      cameraDistanceCm: nil,
      frameWidthCm: nil,
      frameHeightCm: nil,
      tiltDegrees: nil
    )
    metadata.diagnostics.state = "unavailable"
    metadata.diagnostics.error = error?.localizedDescription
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
      self.publishUnavailable(error: error)
    }
  }

  // MARK: - Measurement

  private func emitCurrentStatus() {
    guard isRunning, let frame = arSession.currentFrame else { return }
    updateTableHeight(frame: frame)
    let distance = tableDistance(frame: frame)
    var metadata = scaleMetadata(
      tilt: tiltDegrees(frame.camera),
      distance: distance,
      camera: frame.camera
    )
    metadata.diagnostics = currentDiagnostics(frame: frame, distance: distance)
    if hasEmitted && metadata.approximatelyEquals(latestMetadata) {
      return
    }
    hasEmitted = true
    latestMetadata = metadata
    onScaleStatus(metadata.dictionary())
  }

  /// World height of the mapped table in view, or nil when there is none.
  /// Only mapped planes count: ARKit's single-frame estimate can land on top
  /// of the food, which makes everything measure too small.
  private func mappedPlaneHeight(in size: CGSize, below cameraHeight: Float) -> Float? {
    guard size.width > 0, size.height > 0 else { return nil }
    var hits: [UUID: (count: Int, plane: ARPlaneAnchor, height: Float)] = [:]
    for x in [0.2, 0.5, 0.8] {
      for y in [0.25, 0.5, 0.75] {
        let point = CGPoint(x: size.width * x, y: size.height * y)
        guard
          let query = arView.raycastQuery(
            from: point, allowing: .existingPlaneGeometry, alignment: .horizontal)
        else { continue }
        // Every plane along the ray, so a plate does not hide the table below.
        for hit in arSession.raycast(query) {
          guard let plane = hit.anchor as? ARPlaneAnchor, !isFloor(plane) else { continue }
          let height = hit.worldTransform.columns.3.y
          let drop = cameraHeight - height
          guard drop > 0, drop < maxTableDistanceMetres else { continue }
          hits[plane.identifier] = ((hits[plane.identifier]?.count ?? 0) + 1, plane, height)
        }
      }
    }
    func area(_ plane: ARPlaneAnchor) -> Float {
      return plane.planeExtent.width * plane.planeExtent.height
    }
    // The table is the largest surface under a good part of the frame; a plate,
    // book or lid is smaller, and a counter beside it is hit by few rays.
    diagnostics.planesInView = hits.count
    let mostHits = hits.values.map { $0.count }.max() ?? 0
    let table = hits.values
      .filter { $0.count * 3 >= mostHits }
      .max { area($0.plane) < area($1.plane) }
    return table?.height
  }

  private func isFloor(_ plane: ARPlaneAnchor) -> Bool {
    if case .floor = plane.classification { return true }
    return false
  }

  /// Height at which most tracked details sit. A ruler, a plate rim, crumbs
  /// and table edges lie close to one level while food spreads over several,
  /// and the lowest strong level wins so a flat food top is not the table.
  private func detailLevelHeight(frame: ARFrame, below cameraHeight: Float) -> Float? {
    let now = frame.timestamp
    detailSeenThisFrame = false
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
    diagnostics.trackedPoints = heights.count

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
    let level = levels.indices
      .filter { heights[$0] >= base && heights[$0] - base <= band }
      .max { levels[$0].count < levels[$1].count }
      .map { levels[$0].height }
    if let level = level {
      detailSeenThisFrame = detailHeights.values.contains {
        $0.seen == now && abs($0.height - level) <= band
      }
    }
    return level
  }

  /// Adds this frame's reading. The table height counts as steady once the
  /// phone has moved enough and the recent readings agree.
  private func updateTableHeight(frame: ARFrame) {
    guard case .normal = frame.camera.trackingState else { return }
    let column = frame.camera.transform.columns.3
    let position = simd_float3(column.x, column.y, column.z)
    let low = simd_min(cameraMin ?? position, position)
    let high = simd_max(cameraMax ?? position, position)
    cameraMin = low
    cameraMax = high

    // Read on every frame so the details are ready if the plane is lost.
    let mapped = mappedPlaneHeight(in: arView.bounds.size, below: position.y)
    let detail = detailLevelHeight(frame: frame, below: position.y)
    diagnostics.source = mapped != nil ? "plane" : detail != nil ? "points" : nil
    if let height = mapped ?? detail {
      tableHeightSeen = frame.timestamp
      tableHeights.append(height)
      if tableHeights.count > steadySampleCount { tableHeights.removeFirst() }
    } else if frame.timestamp - tableHeightSeen > tableHeightLifetime {
      tableHeights = []
    }
    let sorted = tableHeights.sorted()
    // Only a surface seen in this frame renews the reading: neither the
    // retained samples nor cached feature points keep it alive.
    guard
      mapped != nil || (detail != nil && detailSeenThisFrame),
      simd_distance(low, high) >= minCameraTravelMetres,
      sorted.count == steadySampleCount,
      sorted[sorted.count - 1] - sorted[0] <= steadySpreadMetres
    else { return }
    steadyHeight = (sorted[sorted.count / 2], frame.timestamp)
  }

  /// The last reading's numbers, and the first condition that is not met.
  private func currentDiagnostics(frame: ARFrame, distance: Float?) -> ArScaleDiagnostics {
    var result = diagnostics
    let cameraHeight = frame.camera.transform.columns.3.y
    let sorted = tableHeights.sorted()
    let travel = cameraMin.flatMap { low in cameraMax.map { simd_distance(low, $0) } } ?? 0
    let spread = sorted.isEmpty ? 0 : sorted[sorted.count - 1] - sorted[0]
    result.readings = sorted.count
    result.travelCm = round1(Double(travel) * 100)
    if !sorted.isEmpty {
      result.spreadMm = round1(Double(spread) * 1000)
      result.tableBelowCm = round1(Double(cameraHeight - sorted[sorted.count / 2]) * 100)
    }
    if case .limited(let reason) = frame.camera.trackingState {
      switch reason {
      case .initializing: result.state = "tracking: initializing"
      case .excessiveMotion: result.state = "tracking: moving too fast"
      case .insufficientFeatures: result.state = "tracking: too little detail"
      case .relocalizing: result.state = "tracking: relocalizing"
      @unknown default: result.state = "tracking: limited"
      }
    } else if case .notAvailable = frame.camera.trackingState {
      result.state = "tracking: not available"
    } else if tiltDegrees(frame.camera) > maxTiltDegrees {
      result.state = "tilted too far"
    } else if distance != nil {
      result.state = "ready"
    } else if sorted.isEmpty {
      result.state = "no surface"
    } else if travel < minCameraTravelMetres {
      result.state = "phone not moved enough"
    } else if sorted.count < steadySampleCount {
      result.state = "collecting readings"
    } else if spread > steadySpreadMetres {
      result.state = "readings disagree"
    } else {
      result.state = "reading too old"
    }
    return result
  }

  /// Degrees from looking straight down. The camera looks along its negative Z.
  private func tiltDegrees(_ camera: ARCamera) -> Float {
    let facingDown = min(1, max(0, camera.transform.columns.2.y))
    return acos(facingDown) * 180 / .pi
  }

  /// Metres from the camera to the table along the centre of the photo, or nil
  /// without a trustworthy reading.
  private func tableDistance(frame: ARFrame) -> Float? {
    tableDistance(frame: frame, steady: steadyHeight)
  }

  /// The same, against a given steady table height.
  private func tableDistance(
    frame: ARFrame, steady: (height: Float, seen: TimeInterval)?
  ) -> Float? {
    guard
      case .normal = frame.camera.trackingState,
      let steady = steady,
      frame.timestamp - steady.seen <= tableHeightLifetime,
      tiltDegrees(frame.camera) <= maxTiltDegrees
    else { return nil }
    let transform = frame.camera.transform
    let drop = transform.columns.3.y - steady.height
    // The table height may have been read from further away than the limit.
    guard drop <= maxTableDistanceMetres else { return nil }
    return drop > 0 ? drop / transform.columns.2.y : nil
  }

  /// Size of the whole photo at the table, at the centre of the photo. A tilted
  /// phone sees more table towards the top, which is left out: counting it
  /// would make the food look larger than it is.
  private func scaleMetadata(
    tilt: Float, distance: Float?, camera: ARCamera
  ) -> ArScaleMetadata {
    var metadata = ArScaleMetadata(
      available: true,
      planeDetected: false,
      cameraDistanceCm: nil,
      frameWidthCm: nil,
      frameHeightCm: nil,
      tiltDegrees: round1(Double(tilt))
    )
    let focalX = Double(camera.intrinsics.columns.0.x)
    let focalY = Double(camera.intrinsics.columns.1.y)
    let sensor = camera.imageResolution
    guard let distance, focalX > 0, focalY > 0, sensor.width > 0, sensor.height > 0 else {
      return metadata
    }
    let distanceCm = Double(distance) * 100
    // The sensor image is landscape; an upright photo swaps its sides.
    let sensorWidthCm = distanceCm * Double(sensor.width) / focalX
    let sensorHeightCm = distanceCm * Double(sensor.height) / focalY
    let orientation = photoOrientation()
    let portrait = orientation == .right || orientation == .left
    metadata.planeDetected = true
    metadata.cameraDistanceCm = round1(distanceCm)
    metadata.frameWidthCm = round1(portrait ? sensorHeightCm : sensorWidthCm)
    metadata.frameHeightCm = round1(portrait ? sensorWidthCm : sensorHeightCm)
    return metadata
  }

  /// How the landscape sensor image is turned upright.
  private func photoOrientation() -> CGImagePropertyOrientation {
    switch window?.windowScene?.interfaceOrientation ?? .portrait {
    case .portraitUpsideDown:
      return .left
    case .landscapeLeft:
      return .down
    case .landscapeRight:
      return .up
    default:
      return .right
    }
  }

  // MARK: - Capture

  static func captureActiveView(
    completion: @escaping (Result<[String: Any], Error>) -> Void
  ) {
    guard let view = ArFoodCameraRegistry.activeView else {
      completion(.failure(ArFoodCameraError.notRunning))
      return
    }
    view.capturePhoto(completion: completion)
  }

  /// Takes a full-resolution still where the phone can, else the current video
  /// frame, and measures it. Call on the main queue; completes there once.
  private func capturePhoto(
    completion: @escaping (Result<[String: Any], Error>) -> Void
  ) {
    guard isRunning, let videoFrame = arSession.currentFrame else {
      completion(.failure(ArFoodCameraError.noFrame))
      return
    }
    // The still may arrive with tracking briefly limited; the table was this
    // far away when the shutter was pressed.
    let shutterTilt = tiltDegrees(videoFrame.camera)
    // The table height as it was when the shutter was pressed: later readings
    // belong to later frames and must not scale this photo.
    let shutterSteady = steadyHeight
    let shutterDistance = tableDistance(frame: videoFrame, steady: shutterSteady)
    let shutterDiagnostics = currentDiagnostics(frame: videoFrame, distance: shutterDistance)

    var finished = false
    let finish: (ARFrame?, String?) -> Void = { still, problem in
      guard !finished else { return }
      finished = true
      let frame = still ?? videoFrame
      // The video frame is the shutter frame, so it takes the shutter's own
      // measurement. A returned still is measured on its own: if that fails
      // it stays unscaled rather than borrowing the shutter frame's scale.
      let distance =
        still == nil
        ? shutterDistance
        : self.tableDistance(frame: frame, steady: shutterSteady)
      var metadata = self.scaleMetadata(
        tilt: still == nil ? shutterTilt : self.tiltDegrees(frame.camera),
        distance: distance,
        camera: frame.camera
      )
      let sensor = frame.camera.imageResolution
      metadata.diagnostics = shutterDiagnostics
      metadata.diagnostics.photo = still == nil ? "video" : "still"
      metadata.diagnostics.photoPixels = "\(Int(sensor.width))x\(Int(sensor.height))"
      metadata.diagnostics.error = problem
      if metadata.planeDetected {
        metadata.diagnostics.state = "ready"
      } else if still != nil && shutterDiagnostics.state == "ready" {
        metadata.diagnostics.state = "still not scaled"
      }
      completion(
        Result { () throws -> [String: Any] in
          return [
            "imageUri": try self.savePhoto(frame.capturedImage).absoluteString,
            "scaleMetadata": metadata.dictionary(),
          ]
        })
    }

    guard #available(iOS 16.0, *), capturesStills else {
      finish(nil, "stills not supported")
      return
    }
    arSession.captureHighResolutionFrame { still, error in
      DispatchQueue.main.async { finish(still, error?.localizedDescription) }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + stillTimeout) {
      finish(nil, "still timed out")
    }
  }

  /// Writes the whole upright camera image, not just the part the preview
  /// shows: the measured size describes all of it.
  private func savePhoto(_ pixelBuffer: CVPixelBuffer) throws -> URL {
    let upright = CIImage(cvPixelBuffer: pixelBuffer).oriented(photoOrientation())
    let longEdge = max(upright.extent.width, upright.extent.height)
    guard longEdge > 0 else { throw ArFoodCameraError.captureFailed }
    let factor = min(1, maxPhotoPixels / longEdge)
    let photo = upright.transformed(
      by: CGAffineTransform(scaleX: factor, y: factor), highQualityDownsample: true)
    let bounds = CGRect(
      x: photo.extent.minX,
      y: photo.extent.minY,
      width: photo.extent.width.rounded(.down),
      height: photo.extent.height.rounded(.down)
    )
    guard
      let cgImage = CIContext(options: nil).createCGImage(photo, from: bounds),
      let jpegData = UIImage(cgImage: cgImage).jpegData(compressionQuality: 0.85)
    else {
      throw ArFoodCameraError.captureFailed
    }
    let fileURL = FileManager.default.temporaryDirectory
      .appendingPathComponent("ar-food-\(UUID().uuidString).jpg")
    try jpegData.write(to: fileURL, options: .atomic)
    return fileURL
  }
}
