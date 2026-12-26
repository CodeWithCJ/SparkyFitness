import Combine
import CoreMotion
import Foundation
import WatchConnectivity

/// Listens to the wrist during a set and offers a rep count (#2758). The
/// number is only a suggestion on the reps box; anything typed wins. Readings
/// stay in memory and are dropped when the set changes.
@MainActor
final class MotionRepRecorder {
    static let shared = MotionRepRecorder()

    private static let hertz = 50.0
    /// The last three minutes are counted: longer than any set worth counting.
    private static let maxSamples = 9000

    private let motion = CMMotionManager()
    private let queue: OperationQueue = {
        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 1
        queue.qualityOfService = .utility
        return queue
    }()
    private var watching: AnyCancellable?
    private var setId: String?
    /// The set and its movement, so a swapped exercise starts a new buffer.
    private var key: String?
    private var buffer: SampleBuffer?
    /// Readings of sets not logged yet, so looking away does not lose them.
    private var buffers: [String: SampleBuffer] = [:]
    private var workout: String?

    /// Follows the workout from launch: records only while a set that can be
    /// counted is on screen and no rest is running.
    func attach(to store: WorkoutSessionStore) {
        guard watching == nil, motion.isDeviceMotionAvailable else { return }
        watching = store.objectWillChange
            .receive(on: DispatchQueue.main)
            .sink { [weak self, weak store] _ in
                guard let self, let store else { return }
                self.follow(store.repRecordingSetId, store: store)
                self.buffer?.paused = store.plan?.pausedAt != nil
            }
    }

    private func follow(_ next: String?, store: WorkoutSessionStore) {
        // A new workout reuses nothing, even when its set ids repeat.
        let current = store.plan.map { "\($0.sessionId)|\(store.workoutStartedAt?.timeIntervalSince1970 ?? 0)" }
        if current != workout {
            workout = current
            buffers = [:]
            setId = nil
            key = nil
            motion.stopDeviceMotionUpdates()
        }
        // A logged set starts over if it is undone.
        for id in buffers.keys where store.completedSetIds.contains(where: { id.hasPrefix("\($0)|") }) {
            buffers[id] = nil
        }
        let nextKey = next.map { "\($0)|\(store.currentStep?.exerciseName ?? "")" }
        guard nextKey != key else { return }
        motion.stopDeviceMotionUpdates()
        setId = next
        key = nextKey
        store.countingSetId = nil
        guard let next, let nextKey else { return }
        let buffer = buffers[nextKey] ?? SampleBuffer(limit: Self.maxSamples)
        buffers[nextKey] = buffer
        buffer.paused = store.plan?.pausedAt != nil
        self.buffer = buffer
        store.countingSetId = next
        motion.deviceMotionUpdateInterval = 1 / Self.hertz
        motion.startDeviceMotionUpdates(to: queue) { [weak store] data, _ in
            guard let data, !buffer.paused else { return }
            buffer.samples.append(MotionSample(
                timeMs: buffer.activeTime(data.timestamp * 1000),
                ax: data.userAcceleration.x,
                ay: data.userAcceleration.y,
                az: data.userAcceleration.z,
                rx: data.rotationRate.x,
                ry: data.rotationRate.y,
                rz: data.rotationRate.z
            ))
            buffer.trim()
            guard let estimate = buffer.estimateIfDue() else { return }
            guard estimate.certain else { return }
            Task { @MainActor in
                store?.suggestReps(estimate.reps, for: next)
                // The phone shows it too, only while it can hear us: a count
                // that arrives late is no use.
                if let reps = store?.suggestedReps[next], let sessionId = store?.plan?.sessionId,
                   WCSession.default.activationState == .activated, WCSession.default.isReachable {
                    WCSession.default.sendMessage(
                        ["type": "liveReps", "sessionId": sessionId, "setId": next, "reps": Int(reps)],
                        replyHandler: nil,
                        errorHandler: nil
                    )
                }
            }
        }
    }
}

/// Only ever touched on the motion queue, which runs one block at a time.
private final class SampleBuffer: @unchecked Sendable {
    var samples: [MotionSample] = []
    /// Set on the main thread; a late read only costs a sample or two.
    var paused = false
    private let limit: Int
    private var sinceEstimate = 0
    private var lastRawMs: Double?
    private var skippedMs = 0.0

    init(limit: Int) { self.limit = limit }

    /// Keeps the latest readings, so a long wait before the set does not stop
    /// the count.
    func trim() {
        if samples.count > limit { samples.removeFirst(500) }
    }

    /// The reading's time with paused stretches taken out.
    func activeTime(_ rawMs: Double) -> Double {
        if let lastRawMs, rawMs - lastRawMs > 500 { skippedMs += rawMs - lastRawMs - 20 }
        lastRawMs = rawMs
        return rawMs - skippedMs
    }

    /// An estimate about every two seconds.
    func estimateIfDue() -> MotionEstimate? {
        sinceEstimate += 1
        guard sinceEstimate >= 100 else { return nil }
        sinceEstimate = 0
        return MotionRepCounter.estimate(samples)
    }
}
