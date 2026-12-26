import Foundation

/// Counts reps from wrist movement. A line for line copy of
/// `shared/src/repCounting/motionCounter.ts`; both run the fixtures in
/// `shared/fixtures/repCounting/motion`, so change them together.
struct MotionSample {
    var timeMs: Double
    /// Acceleration without gravity, in g.
    var ax: Double
    var ay: Double
    var az: Double
    /// Turning speed, in radians a second.
    var rx: Double
    var ry: Double
    var rz: Double
}

struct MotionEstimate: Equatable {
    var reps: Int
    /// Usual time for one rep, or 0 when none was found.
    var periodMs: Double
    /// False: show the planned reps instead.
    var certain: Bool

    static let none = MotionEstimate(reps: 0, periodMs: 0, certain: false)
}

enum MotionRepCounter {
    static let stepMs = 40.0
    private static let smoothSteps = 6
    private static let trendSteps = 150
    private static let minLag = 20
    private static let maxLag = 200
    private static let minReps = 3
    private static let minCorrelation = 0.45
    /// Below these a channel is only noise.
    private static let minAccelSpread = 0.04
    private static let minTurnSpread = 0.15

    private static let channels: [(path: KeyPath<MotionSample, Double>, floor: Double)] = [
        (\.ax, minAccelSpread), (\.ay, minAccelSpread), (\.az, minAccelSpread),
        (\.rx, minTurnSpread), (\.ry, minTurnSpread), (\.rz, minTurnSpread),
    ]

    /// One value every 40 ms: the average of what arrived in that slot.
    private static func resample(_ samples: [MotionSample], _ path: KeyPath<MotionSample, Double>) -> [Double] {
        let start = samples[0].timeMs
        var out: [Double] = []
        var sum = 0.0
        var n = 0
        var slot = 0
        for sample in samples {
            let at = Int(((sample.timeMs - start) / stepMs).rounded(.down))
            while at > slot {
                out.append(n > 0 ? sum / Double(n) : (out.last ?? 0))
                sum = 0
                n = 0
                slot += 1
            }
            sum += sample[keyPath: path]
            n += 1
        }
        if n > 0 { out.append(sum / Double(n)) }
        return out
    }

    private static func movingAverage(_ values: [Double], _ width: Int) -> [Double] {
        let half = width >> 1
        var out: [Double] = []
        out.reserveCapacity(values.count)
        for i in 0..<values.count {
            let from = max(0, i - half)
            let to = min(values.count - 1, i + half)
            var sum = 0.0
            for j in from...to { sum += values[j] }
            out.append(sum / Double(to - from + 1))
        }
        return out
    }

    /// Removes jitter, then slow drift.
    private static func clean(_ values: [Double]) -> [Double] {
        let smooth = movingAverage(values, smoothSteps)
        let trend = movingAverage(smooth, trendSteps)
        return zip(smooth, trend).map { $0 - $1 }
    }

    private static func spread(_ values: [Double]) -> Double {
        (values.reduce(0) { $0 + $1 * $1 } / Double(values.count)).squareRoot()
    }

    private static func correlation(_ values: [Double], _ lag: Int) -> Double {
        var dot = 0.0
        var a = 0.0
        var b = 0.0
        var i = 0
        while i + lag < values.count {
            dot += values[i] * values[i + lag]
            a += values[i] * values[i]
            b += values[i + lag] * values[i + lag]
            i += 1
        }
        return a > 0 && b > 0 ? dot / (a * b).squareRoot() : 0
    }

    /// The repeat length: the first strong peak, so two reps are not read as one.
    private static func repeatLag(_ values: [Double]) -> (lag: Int, score: Double) {
        let top = min(maxLag, values.count / 2)
        guard top >= minLag else { return (0, 0) }
        var scores: [Double] = []
        for lag in 0...(top + 1) {
            scores.append(lag < minLag - 1 ? 0 : correlation(values, lag))
        }
        let peaks = (minLag...top).filter {
            scores[$0] >= scores[$0 - 1] && scores[$0] > scores[$0 + 1]
        }
        guard let best = peaks.map({ scores[$0] }).max(),
              let lag = peaks.first(where: { scores[$0] >= best * 0.85 })
        else { return (0, 0) }
        return (lag, scores[lag])
    }

    /// Peaks at least most of a rep apart and clearly above the middle.
    private static func countPeaks(_ values: [Double], _ lag: Int) -> Int {
        let floor = spread(values) * 0.5
        let apart = Int((Double(lag) * 0.6).rounded(.down))
        var peaks: [Int] = []
        var i = 1
        while i + 1 < values.count {
            defer { i += 1 }
            let value = values[i]
            if value < floor || value < values[i - 1] || value <= values[i + 1] { continue }
            if let last = peaks.last, i - last < apart {
                if value > values[last] { peaks[peaks.count - 1] = i }
            } else {
                peaks.append(i)
            }
        }
        return peaks.count
    }

    /// The part of the set where the wrist is really moving.
    private static func activeSpan(_ values: [Double]) -> Range<Int> {
        let level = movingAverage(values.map { abs($0) }, trendSteps / 2)
        let floor = (level.max() ?? 0) * 0.3
        var from = 0
        var to = level.count - 1
        while from < to && level[from] < floor { from += 1 }
        while to > from && level[to] < floor { to -= 1 }
        return from..<(to + 1)
    }

    /// Reps in everything recorded since the set began.
    static func estimate(_ samples: [MotionSample]) -> MotionEstimate {
        guard samples.count >= 2 else { return .none }
        var best: (values: [Double], lag: Int, score: Double)?
        for channel in channels {
            let cleaned = clean(resample(samples, channel.path))
            if cleaned.count < minLag * minReps { return .none }
            let values = Array(cleaned[activeSpan(cleaned)])
            if values.count < minLag * minReps || spread(values) < channel.floor { continue }
            let found = repeatLag(values)
            if found.lag > 0 && (best == nil || found.score > best!.score + 1e-9) {
                best = (values, found.lag, found.score)
            }
        }
        guard let best, best.score >= minCorrelation else { return .none }
        let reps = countPeaks(best.values, best.lag)
        guard reps >= minReps else { return .none }
        return MotionEstimate(
            reps: reps,
            periodMs: Double(best.lag) * stepMs,
            certain: abs(Double(reps) - Double(best.values.count) / Double(best.lag)) <= 1.25
        )
    }
}
