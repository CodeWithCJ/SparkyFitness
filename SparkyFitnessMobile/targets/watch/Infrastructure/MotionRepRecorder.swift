import Combine
import CoreMotion
import Foundation

/// Listens to the wrist during a set and offers a rep count (#2758). The
/// number is only a suggestion on the reps box; anything typed wins. Readings
/// stay in memory and are dropped when the set changes.
@MainActor
final class MotionRepRecorder {
    static let shared = MotionRepRecorder()

    private static let hertz = 50.0
    /// Three minutes: longer than any set worth counting.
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
    private var buffer: SampleBuffer?
    private var recorded: Set<String> = []

    /// Follows the workout from launch: records only while a set that can be
    /// counted is on screen and no rest is running.
    func attach(to store: WorkoutSessionStore) {
        guard watching == nil, motion.isDeviceMotionAvailable else { return }
        watching = store.objectWillChange
            .receive(on: DispatchQueue.main)
            .sink { [weak self, weak store] _ in
                guard let self, let store else { return }
                self.follow(store.repCountingSetId, store: store)
                self.buffer?.paused = store.plan?.pausedAt != nil
            }
    }

    private func follow(_ next: String?, store: WorkoutSessionStore) {
        guard next != setId else { return }
        motion.stopDeviceMotionUpdates()
        setId = next
        guard let next else { return }
        // Coming back to a set would count only what follows, so offer none.
        guard recorded.insert(next).inserted else {
            store.clearSuggestedReps(for: next)
            return
        }
        let buffer = SampleBuffer(limit: Self.maxSamples)
        buffer.paused = store.plan?.pausedAt != nil
        self.buffer = buffer
        motion.deviceMotionUpdateInterval = 1 / Self.hertz
        motion.startDeviceMotionUpdates(to: queue) { [weak store] data, _ in
            guard let data, !buffer.paused, !buffer.full else { return }
            buffer.samples.append(MotionSample(
                timeMs: buffer.activeTime(data.timestamp * 1000),
                ax: data.userAcceleration.x,
                ay: data.userAcceleration.y,
                az: data.userAcceleration.z,
                rx: data.rotationRate.x,
                ry: data.rotationRate.y,
                rz: data.rotationRate.z
            ))
            // Past the limit a count would cover only part of the set.
            if buffer.full {
                Task { @MainActor in store?.clearSuggestedReps(for: next) }
                return
            }
            guard let estimate = buffer.estimateIfDue(), estimate.certain else { return }
            Task { @MainActor in
                store?.suggestReps(estimate.reps, for: next)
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

    var full: Bool { samples.count >= limit }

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
