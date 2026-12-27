import XCTest
@testable import WatchRoute

/// The same recordings the TypeScript counter runs, so the two cannot drift.
final class MotionRepCounterTests: XCTestCase {
    private struct Expected: Decodable {
        let reps: Int
        let periodMs: Double
        let certain: Bool
    }

    private struct Fixture: Decodable {
        let expected: Expected
        let samples: [[Double]]
    }

    func testSharedFixtures() throws {
        var root = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { root.deleteLastPathComponent() }
        let folder = root.appendingPathComponent("shared/fixtures/repCounting/motion")
        let files = try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
        XCTAssertFalse(files.isEmpty)
        for file in files where file.pathExtension == "json" {
            let fixture = try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: file))
            let samples = fixture.samples.map {
                MotionSample(timeMs: $0[0], ax: $0[1], ay: $0[2], az: $0[3], rx: $0[4], ry: $0[5], rz: $0[6])
            }
            let expected = MotionEstimate(
                reps: fixture.expected.reps,
                periodMs: fixture.expected.periodMs,
                certain: fixture.expected.certain
            )
            XCTAssertEqual(MotionRepCounter.estimate(samples), expected, file.lastPathComponent)
        }
    }
}
