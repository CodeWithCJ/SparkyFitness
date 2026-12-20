import XCTest
@testable import WatchRoute

final class RestRuleTests: XCTestCase {
    private func step(
        _ entry: String, set: Int, own: Int?, before: Int = 0, run: Int? = nil, drop: Bool = false,
        pair: String? = nil
    ) -> RestStepFacts {
        RestStepFacts(
            exerciseEntryId: entry, supersetRun: run, setNumber: set, isDrop: drop,
            ownRestSeconds: own, restBeforeSeconds: before,
            setId: "\(entry)-\(set)", sideSwitchSetId: pair
        )
    }

    func testNoRestWhenTheNextSetIsTheOtherSideOfThePair() {
        let left = step("a", set: 1, own: 90, pair: "a-2")
        let right = step("a", set: 2, own: 90)
        XCTAssertEqual(RestRule.restAfter(completed: left, next: right), 0)
    }

    func testKeepsTheRestWhenThePartnerIsAlreadyLogged() {
        // Left, right, left, right with the right side logged first: after the
        // first left the watch moves on to the second left.
        let left = step("a", set: 1, own: 90, pair: "a-2")
        let nextLeft = step("a", set: 3, own: 90, pair: "a-4")
        XCTAssertEqual(RestRule.restAfter(completed: left, next: nextLeft), 90)
    }

    func testPlainSetUsesItsOwnRest() {
        let done = step("a", set: 1, own: 90, before: 90)
        let next = step("a", set: 2, own: 120, before: 90)
        XCTAssertEqual(RestRule.restAfter(completed: done, next: next), 90)
    }

    func testLastSetOfExerciseUsesItsOwnRestNotTheNextExercises() {
        // Dips (90 s) then Side Lateral Raise (60 s).
        let dips = step("dips", set: 3, own: 90, before: 90)
        let raise = step("raise", set: 1, own: 60, before: 60)
        XCTAssertEqual(RestRule.restAfter(completed: dips, next: raise), 90)
    }

    func testWarmupUsesItsOwnRest() {
        let warmup = step("a", set: 1, own: 45, before: 45)
        let working = step("a", set: 2, own: 120, before: 45)
        XCTAssertEqual(RestRule.restAfter(completed: warmup, next: working), 45)
    }

    func testSupersetMemberInSameRoundHasNoRest() {
        let a = step("a", set: 1, own: 120, before: 120, run: 0)
        let b = step("b", set: 1, own: 120, before: 0, run: 0)
        XCTAssertEqual(RestRule.restAfter(completed: a, next: b), 0)
    }

    func testEndOfSupersetRoundUsesCompletedSetsRest() {
        let b1 = step("b", set: 1, own: 100, before: 0, run: 0)
        let a2 = step("a", set: 2, own: 120, before: 100, run: 0)
        XCTAssertEqual(RestRule.restAfter(completed: b1, next: a2), 100)
    }

    func testLeavingASupersetUsesCompletedSetsRest() {
        let b = step("b", set: 2, own: 100, before: 0, run: 0)
        let solo = step("c", set: 1, own: 60, before: 100)
        XCTAssertEqual(RestRule.restAfter(completed: b, next: solo), 100)
    }

    func testDifferentRunsAreNotBackToBack() {
        let a = step("a", set: 1, own: 80, run: 0)
        let b = step("b", set: 1, own: 80, run: 1)
        XCTAssertEqual(RestRule.restAfter(completed: a, next: b), 80)
    }

    func testNextDropSetHasNoRest() {
        let done = step("a", set: 1, own: 90)
        let drop = step("a", set: 2, own: 0, drop: true)
        XCTAssertEqual(RestRule.restAfter(completed: done, next: drop), 0)
    }

    func testOlderPhoneFallsBackToRestBeforeNextSet() {
        let done = step("a", set: 1, own: nil)
        let next = step("b", set: 1, own: nil, before: 60)
        XCTAssertEqual(RestRule.restAfter(completed: done, next: next), 60)
    }

    func testNextIndexSkipsDoneSetsAndWrapsAround() {
        XCTAssertEqual(RestRule.nextIndex(afterLogging: 0, isDone: [false, true, false]), 2)
        XCTAssertEqual(RestRule.nextIndex(afterLogging: 2, isDone: [false, true, false]), 0)
    }

    func testNextIndexIsNilWhenTheCurrentSetIsTheOnlyOneLeft() {
        XCTAssertNil(RestRule.nextIndex(afterLogging: 1, isDone: [true, false, true]))
        XCTAssertNil(RestRule.nextIndex(afterLogging: 0, isDone: [false]))
    }
}
