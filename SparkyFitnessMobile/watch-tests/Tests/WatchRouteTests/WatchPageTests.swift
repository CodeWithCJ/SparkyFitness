import XCTest
@testable import WatchRoute

final class WatchPageTests: XCTestCase {
    func testAPageOfAFeatureTurnedOffDoesNotShow() {
        let pages = WatchPage.visible(
            order: nil,
            hidden: [],
            offFeatures: ["medications"],
            workoutActive: false
        )
        XCTAssertFalse(pages.contains(.medications))
        XCTAssertEqual(pages.first, .goals)
        XCTAssertTrue(pages.contains(.water))
    }

    func testNoOffFeaturesKeepsEveryPage() {
        XCTAssertTrue(
            WatchPage.visible(order: nil, hidden: nil, offFeatures: [], workoutActive: false)
                .contains(.medications)
        )
        XCTAssertTrue(
            WatchPage.visible(order: nil, hidden: nil, workoutActive: false).contains(.medications)
        )
    }

    func testTheFallbackForEveryPageHiddenLeavesTheOffPageOut() {
        let all = WatchPage.allCases.map(\.rawValue)
        let pages = WatchPage.visible(
            order: nil,
            hidden: all,
            offFeatures: ["medications"],
            workoutActive: false
        )
        XCTAssertFalse(pages.isEmpty)
        XCTAssertFalse(pages.contains(.medications))
    }

    func testOnlyMedicationsAndFastingPagesBelongToAFeature() {
        XCTAssertEqual(WatchPage.medications.feature, "medications")
        XCTAssertEqual(WatchPage.fasting.feature, "fasting")
        for page in WatchPage.allCases where page != .medications && page != .fasting {
            XCTAssertNil(page.feature, "\(page) should not belong to a feature")
        }
    }

    func testFastingTurnedOffDropsOnlyTheFastingPage() {
        let pages = WatchPage.visible(
            order: nil,
            hidden: [],
            offFeatures: ["fasting"],
            workoutActive: false
        )
        XCTAssertFalse(pages.contains(.fasting))
        XCTAssertTrue(pages.contains(.medications))
        XCTAssertTrue(pages.contains(.steps))
    }

    func testBothFeaturesOffDropBothPagesAndKeepTheRestInOrder() {
        let pages = WatchPage.visible(
            order: ["fasting", "steps", "medications", "goals"],
            hidden: [],
            offFeatures: ["medications", "fasting"],
            workoutActive: false
        )
        XCTAssertEqual(Array(pages.prefix(2)), [.steps, .goals])
        XCTAssertFalse(pages.contains(.fasting))
        XCTAssertFalse(pages.contains(.medications))
    }
}
