import AVFoundation
import ExpoModulesCore
import MediaPipeTasksVision
import UIKit

public class PoseCameraView: ExpoView, AVCaptureVideoDataOutputSampleBufferDelegate,
  PoseLandmarkerLiveStreamDelegate
{
  let onPose = EventDispatcher()
  let onCameraError = EventDispatcher()

  private let session = AVCaptureSession()
  private let queue = DispatchQueue(label: "sparky.pose.camera", qos: .userInitiated)
  private lazy var preview = AVCaptureVideoPreviewLayer(session: session)
  private var landmarker: PoseLandmarker?
  private var position: AVCaptureDevice.Position = .front
  private var active = false
  private var busy = false
  private var lastMs = 0
  private var aspectRatio = 9.0 / 16.0
  private var brightness = 0.0
  private var recording = false
  private var writer: AVAssetWriter?
  private var writerInput: AVAssetWriterInput?
  private var recordStartMs = 0

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    preview.videoGravity = .resizeAspect
    layer.addSublayer(preview)
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    preview.frame = bounds
  }

  public override func willMove(toWindow newWindow: UIWindow?) {
    super.willMove(toWindow: newWindow)
    if newWindow == nil {
      stop()
      // Leaving the screen drops an unfinished recording.
      queue.async { self.discardRecording() }
    } else if active {
      start()
    }
  }

  /// Keeps a temporary copy of the set on this phone, without sound.
  func startRecording() {
    queue.async {
      self.discardRecording()
      self.removeOldRecordings()
      self.recording = true
    }
  }

  /// Answers with the file and the time of its first picture, or nil.
  func stopRecording(_ promise: Promise) {
    queue.async {
      self.recording = false
      guard let writer = self.writer, let input = self.writerInput, writer.status == .writing else {
        self.discardRecording()
        promise.resolve(nil)
        return
      }
      let startMs = self.recordStartMs
      self.writer = nil
      self.writerInput = nil
      input.markAsFinished()
      writer.finishWriting {
        guard writer.status == .completed else {
          try? FileManager.default.removeItem(at: writer.outputURL)
          promise.resolve(nil)
          return
        }
        promise.resolve(["uri": writer.outputURL.absoluteString, "startMs": startMs])
      }
    }
  }

  private var cachesDirectory: URL {
    FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
  }

  private func discardRecording() {
    recording = false
    // Cancelling also removes the unfinished file.
    if writer?.status == .writing { writer?.cancelWriting() }
    writer = nil
    writerInput = nil
  }

  private func removeOldRecordings() {
    let files = try? FileManager.default.contentsOfDirectory(
      at: cachesDirectory, includingPropertiesForKeys: nil)
    for file in files ?? [] where file.lastPathComponent.hasPrefix("pose-set-") {
      try? FileManager.default.removeItem(at: file)
    }
  }

  private func append(_ sampleBuffer: CMSampleBuffer) {
    let time = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
    if writer == nil {
      guard let pixels = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
      let url = cachesDirectory.appendingPathComponent("pose-set-\(UUID().uuidString).mp4")
      guard let next = try? AVAssetWriter(outputURL: url, fileType: .mp4) else {
        recording = false
        return
      }
      let input = AVAssetWriterInput(
        mediaType: .video,
        outputSettings: [
          AVVideoCodecKey: AVVideoCodecType.h264,
          AVVideoWidthKey: CVPixelBufferGetWidth(pixels),
          AVVideoHeightKey: CVPixelBufferGetHeight(pixels),
        ])
      input.expectsMediaDataInRealTime = true
      guard next.canAdd(input) else {
        recording = false
        return
      }
      next.add(input)
      guard next.startWriting() else {
        recording = false
        return
      }
      next.startSession(atSourceTime: time)
      writer = next
      writerInput = input
      recordStartMs = Int(CMTimeGetSeconds(time) * 1000)
    }
    if writer?.status == .writing, writerInput?.isReadyForMoreMediaData == true {
      writerInput?.append(sampleBuffer)
    }
  }

  func setActive(_ value: Bool) {
    active = value
    if value { start() } else { stop() }
  }

  func setFacing(_ facing: String) {
    let next: AVCaptureDevice.Position = facing == "back" ? .back : .front
    if next == position { return }
    position = next
    queue.async { self.configure() }
    if active { start() }
  }

  private func start() {
    queue.async {
      do {
        if self.landmarker == nil {
          let options = try PoseEngine.options(mode: .liveStream)
          options.poseLandmarkerLiveStreamDelegate = self
          self.landmarker = try PoseLandmarker(options: options)
        }
      } catch {
        self.report(error.localizedDescription)
        return
      }
      if self.session.inputs.isEmpty { self.configure() }
      if !self.session.isRunning { self.session.startRunning() }
    }
  }

  private func stop() {
    queue.async {
      if self.session.isRunning { self.session.stopRunning() }
    }
  }

  private func report(_ message: String) {
    DispatchQueue.main.async { self.onCameraError(["message": message]) }
  }

  private func configure() {
    session.beginConfiguration()
    defer { session.commitConfiguration() }
    session.sessionPreset = .vga640x480
    session.inputs.forEach { session.removeInput($0) }
    session.outputs.forEach { session.removeOutput($0) }
    guard
      let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: position),
      let input = try? AVCaptureDeviceInput(device: device),
      session.canAddInput(input)
    else {
      report("The camera could not be opened.")
      return
    }
    session.addInput(input)
    let output = AVCaptureVideoDataOutput()
    output.videoSettings = [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA
    ]
    output.alwaysDiscardsLateVideoFrames = true
    output.setSampleBufferDelegate(self, queue: queue)
    guard session.canAddOutput(output) else { return }
    session.addOutput(output)
    if let connection = output.connection(with: .video) {
      if connection.isVideoOrientationSupported { connection.videoOrientation = .portrait }
      // Mirrored like the preview, so left and right match what the person sees.
      if connection.isVideoMirroringSupported {
        connection.automaticallyAdjustsVideoMirroring = false
        connection.isVideoMirrored = position == .front
      }
    }
  }

  public func captureOutput(
    _ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer,
    from connection: AVCaptureConnection
  ) {
    let timeMs = Int(CMTimeGetSeconds(CMSampleBufferGetPresentationTimeStamp(sampleBuffer)) * 1000)
    if recording { append(sampleBuffer) }
    // About 15 a second, and never a second frame while one is being read.
    if busy && timeMs - lastMs < 1000 { return }
    if timeMs - lastMs < 60 { return }
    guard
      let landmarker,
      let pixels = CMSampleBufferGetImageBuffer(sampleBuffer),
      let image = try? MPImage(sampleBuffer: sampleBuffer)
    else { return }
    aspectRatio = Double(CVPixelBufferGetWidth(pixels)) / Double(CVPixelBufferGetHeight(pixels))
    brightness = PoseEngine.brightness(of: pixels)
    lastMs = timeMs
    busy = true
    do {
      try landmarker.detectAsync(image: image, timestampInMilliseconds: timeMs)
    } catch {
      busy = false
    }
  }

  public func poseLandmarker(
    _ poseLandmarker: PoseLandmarker, didFinishDetection result: PoseLandmarkerResult?,
    timestampInMilliseconds: Int, error: Error?
  ) {
    queue.async {
      self.busy = false
      let packed = PoseEngine.pack(
        result, timeMs: timestampInMilliseconds, aspectRatio: self.aspectRatio,
        brightness: self.brightness)
      DispatchQueue.main.async { self.onPose(packed) }
    }
  }
}
