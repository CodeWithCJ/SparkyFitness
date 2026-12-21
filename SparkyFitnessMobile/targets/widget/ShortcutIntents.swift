import AppIntents
import Foundation
import Security
import WidgetKit

// Siri and Shortcuts actions that run without opening the app, then say what
// happened: Log water, Log weight, Start fast and End fast, and for the AI
// coaches Check in with my coaches, Read my coach messages and Answer my
// coach. They also show up in Spotlight and can be put on the Action button.
//
// They need the login the app keeps in the Keychain item read below (written by
// modules/background-water while a server is signed in). Removing the active
// server or signing out erases that item.
//
// This file is compiled into both the app target (copied there by
// plugins/withBackgroundWater.ts, as intents must be in the app target to be
// discovered) and the widget extension, so Lock Screen and Control Center
// controls run these same intents. The Keychain service, account and shared
// access group must match modules/background-water.

private let backgroundWaterService = "com.sparkyapps.sparkyfitness.backgroundWater"
private let backgroundWaterAccount = "config"
private let setupMessage = "Open SparkyFitness and sign in to a server first."

/// The Keychain group the app and the widget extension share, filled in at
/// build time. Nil means a build without it, where only the app can read it.
private func sharedKeychainGroup() -> String? {
    guard let group = Bundle.main.object(forInfoDictionaryKey: "SparkyKeychainGroup") as? String,
          !group.isEmpty, !group.contains("$(") else { return nil }
    return group
}

/// The widget extension is an `.appex`. App Intents compiled into the app,
/// including Shortcuts, run in the `.app`.
private func isAppTargetProcess() -> Bool {
    Bundle.main.bundleURL.pathExtension != "appex"
}

/// Reads the shortcut login. Passing no access group searches every group this
/// process can use, not a specific one.
private func copyShortcutItem(accessGroup: String?) -> (data: Data, accessGroup: String?)? {
    var query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: backgroundWaterService,
        kSecAttrAccount as String: backgroundWaterAccount,
        kSecReturnData as String: true,
        kSecReturnAttributes as String: true,
        kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    if let accessGroup {
        query[kSecAttrAccessGroup as String] = accessGroup
    }
    var result: AnyObject?
    guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
          let item = result as? [String: Any],
          let data = item[kSecValueData as String] as? Data else { return nil }
    return (data, item[kSecAttrAccessGroup as String] as? String)
}

private struct ShortcutConfig: Decodable {
    let baseUrl: String
    let headers: [String: String]
    let containerId: Int?
    let containerName: String?
    let volumeLabel: String?
    /// "kg" or "lbs": the unit the user types a weight in.
    let weightUnit: String?

    static func load() -> ShortcutConfig? {
        let sharedGroup = sharedKeychainGroup()
        if let shared = copyShortcutItem(accessGroup: sharedGroup) {
            return try? JSONDecoder().decode(ShortcutConfig.self, from: shared.data)
        }
        // Older builds stored this with no access group, so it sits in the
        // app's private group. Searching without a group only walks groups
        // this process belongs to: the app can see that private item, the
        // widget cannot. Move it into the shared group the first time the
        // app, including an app Shortcut, reads it. A Lock Screen control
        // used before that still needs the app opened once.
        guard isAppTargetProcess(),
              let sharedGroup,
              let legacy = copyShortcutItem(accessGroup: nil),
              legacy.accessGroup != sharedGroup,
              let config = try? JSONDecoder().decode(ShortcutConfig.self, from: legacy.data) else {
            return nil
        }
        var add: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: backgroundWaterService,
            kSecAttrAccount as String: backgroundWaterAccount,
            kSecAttrAccessGroup as String: sharedGroup,
            kSecValueData as String: legacy.data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        let status = SecItemAdd(add as CFDictionary, nil)
        if status == errSecSuccess || status == errSecDuplicateItem,
           let legacyGroup = legacy.accessGroup {
            let delete: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: backgroundWaterService,
                kSecAttrAccount as String: backgroundWaterAccount,
                kSecAttrAccessGroup as String: legacyGroup,
            ]
            SecItemDelete(delete as CFDictionary)
        }
        return config
    }
}

private func localDateString() -> String {
    let formatter = DateFormatter()
    formatter.calendar = Calendar(identifier: .gregorian)
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.timeZone = TimeZone.current
    formatter.dateFormat = "yyyy-MM-dd"
    return formatter.string(from: Date())
}

private func isoString(_ date: Date) -> String {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter.string(from: date)
}

/// Answers a redirect with its own 3xx response instead of following it, so the
/// saved login and proxy headers never go to another host.
private final class RefuseRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        completionHandler(nil)
    }

    /// Presents the TLS client certificate when the user's server asks for one
    /// (ClientCertificateIdentity.swift, compiled into this target too).
    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        didReceive challenge: URLAuthenticationChallenge,
        completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
    ) {
        if let credential = ClientCertificateIdentity.credential(for: challenge) {
            completionHandler(.useCredential, credential)
        } else {
            completionHandler(.performDefaultHandling, nil)
        }
    }
}

/// Keeps the water widget's snapshot in step with a drink logged or removed from
/// outside the app, so the widget shows it at once instead of after the app next opens.
private enum WaterSnapshotWriter {
    /// Puts the server's answer into the snapshot. The request answers with the
    /// day's total, which is the truth: removing a drink takes off only what
    /// the drink button logged, so counting a drink locally can show less than
    /// the app does. Without a usable answer it falls back to counting.
    /// Returns the total the snapshot now holds, if it could be read.
    @discardableResult
    static func apply(response: Data, fallbackDrinks: Int) -> Double? {
        if
            let object = (try? JSONSerialization.jsonObject(with: response)) as? [String: Any],
            let total = (object["water_ml"] as? NSNumber)?.doubleValue,
            total >= 0
        {
            return write { _ in total }
        }
        return addDrinks(fallbackDrinks)
    }

    /// What the snapshot holds for today, if there is one.
    static func currentTotal() -> Double? {
        guard
            let group = Bundle.main.object(forInfoDictionaryKey: "APP_GROUP_IDENTIFIER") as? String,
            !group.isEmpty,
            let defaults = UserDefaults(suiteName: group),
            let data = defaults.data(forKey: "waterSnapshot"),
            let snapshot = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
            snapshot["date"] as? String == localDateString()
        else { return nil }
        return snapshot["consumedMl"] as? Double
    }

    @discardableResult
    static func addDrinks(_ count: Int) -> Double? {
        write { snapshot in
            guard
                let consumed = snapshot["consumedMl"] as? Double,
                let drinkMl = snapshot["drinkMl"] as? Double
            else { return nil }
            // Taking a drink off never goes below nothing.
            return max(0, consumed + drinkMl * Double(count))
        }
    }

    private static func write(_ newTotal: ([String: Any]) -> Double?) -> Double? {
        guard
            let group = Bundle.main.object(forInfoDictionaryKey: "APP_GROUP_IDENTIFIER") as? String,
            !group.isEmpty,
            let defaults = UserDefaults(suiteName: group),
            let data = defaults.data(forKey: "waterSnapshot"),
            var snapshot = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
            snapshot["date"] as? String == localDateString(),
            let total = newTotal(snapshot)
        else { return nil }
        snapshot["consumedMl"] = total
        if let updated = try? JSONSerialization.data(withJSONObject: snapshot) {
            defaults.set(updated, forKey: "waterSnapshot")
            WidgetCenter.shared.reloadTimelines(ofKind: "waterWidget")
            if #available(iOS 18.0, *) {
                ControlCenter.shared.reloadControls(ofKind: "com.sparkyapps.sparkyfitness.control.logWater")
            }
        }
        return total
    }
}

private enum ShortcutCall {
    /// What went wrong, in words the user can act on.
    enum Failure: Error {
        case notSetUp
        case expired
        case server(Int)
        case unreachable
        /// The server took longer than the request was allowed to wait. What
        /// was asked may still finish there.
        case timedOut

        var message: String {
            switch self {
            case .notSetUp: return setupMessage
            case .expired: return "Your SparkyFitness login expired. Open the app once to sign in again."
            case .server(let status): return "SparkyFitness could not do that (error \(status))."
            case .unreachable: return "SparkyFitness could not reach your server."
            case .timedOut: return "Your SparkyFitness server is taking too long to answer."
            }
        }
    }

    static func config() throws -> ShortcutConfig {
        guard let config = ShortcutConfig.load() else { throw Failure.notSetUp }
        return config
    }

    /// Sends one request and returns the body, or throws a `Failure`.
    static func send(
        _ config: ShortcutConfig,
        method: String,
        path: String,
        body: [String: Any]? = nil,
        timeout: TimeInterval = 15
    ) async throws -> Data {
        guard let url = URL(string: config.baseUrl + path) else { throw Failure.unreachable }
        var request = URLRequest(url: url, timeoutInterval: timeout)
        request.httpMethod = method
        for (name, value) in config.headers {
            request.setValue(value, forHTTPHeaderField: name)
        }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        do {
            let (data, response) = try await URLSession.shared.data(for: request, delegate: RefuseRedirects())
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            if (200..<300).contains(status) { return data }
            if status == 401 || status == 403 { throw Failure.expired }
            throw Failure.server(status)
        } catch let failure as Failure {
            throw failure
        } catch let error as URLError where error.code == .timedOut {
            throw Failure.timedOut
        } catch {
            throw Failure.unreachable
        }
    }
}

@available(iOS 16.0, *)
struct LogWaterIntent: AppIntent {
    static var title: LocalizedStringResource = "Log water"
    static var description = IntentDescription(
        "Logs drinks of your current water container without opening SparkyFitness."
    )
    static var openAppWhenRun: Bool = false

    @Parameter(title: "Drinks", default: 1, inclusiveRange: (1, 20))
    var drinks: Int

    static var parameterSummary: some ParameterSummary {
        Summary("Log \(\.$drinks) water")
    }

    func perform() async throws -> some IntentResult & ProvidesDialog {
        do {
            let config = try ShortcutCall.config()
            guard let containerId = config.containerId, let name = config.containerName else {
                return .result(dialog: "Pick a water container in SparkyFitness first.")
            }
            let response = try await ShortcutCall.send(
                config, method: "POST", path: "/api/measurements/water-intake",
                body: [
                    "entry_date": localDateString(),
                    "change_drinks": drinks,
                    "container_id": containerId,
                ]
            )
            WaterSnapshotWriter.apply(response: response, fallbackDrinks: drinks)
            let what = config.volumeLabel.map { "\(name) (\($0))" } ?? name
            return .result(dialog: "Logged \(drinks) × \(what).")
        } catch let failure as ShortcutCall.Failure {
            return .result(dialog: IntentDialog(stringLiteral: failure.message))
        }
    }
}

/// Takes one drink off today's total, for the water widget's minus button. The
/// same endpoint the app's own minus uses, with `change_drinks` of -1.
@available(iOS 16.0, *)
struct RemoveWaterIntent: AppIntent {
    static var title: LocalizedStringResource = "Remove a water drink"
    static var description = IntentDescription(
        "Takes one drink of your current water container off today's total without opening SparkyFitness."
    )
    static var openAppWhenRun: Bool = false
    /// A widget button, not something to offer in Siri or Shortcuts.
    static var isDiscoverable: Bool = false

    func perform() async throws -> some IntentResult & ProvidesDialog {
        do {
            let config = try ShortcutCall.config()
            guard let containerId = config.containerId, let name = config.containerName else {
                return .result(dialog: "Pick a water container in SparkyFitness first.")
            }
            let before = WaterSnapshotWriter.currentTotal()
            let response = try await ShortcutCall.send(
                config, method: "POST", path: "/api/measurements/water-intake",
                body: [
                    "entry_date": localDateString(),
                    "change_drinks": -1,
                    "container_id": containerId,
                ]
            )
            let after = WaterSnapshotWriter.apply(response: response, fallbackDrinks: -1)
            // Only drinks logged with the drink button come off. Water logged
            // another way is left alone, and the widget keeps showing it.
            if let before, let after, after >= before {
                return .result(dialog: "There was no drink to remove. Water logged another way stays.")
            }
            return .result(dialog: "Removed 1 × \(name).")
        } catch let failure as ShortcutCall.Failure {
            return .result(dialog: IntentDialog(stringLiteral: failure.message))
        }
    }
}

@available(iOS 16.0, *)
struct LogWeightIntent: AppIntent {
    static var title: LocalizedStringResource = "Log weight"
    static var description = IntentDescription(
        "Saves today's weight in SparkyFitness without opening it."
    )
    static var openAppWhenRun: Bool = false

    @Parameter(title: "Weight", inclusiveRange: (20, 700))
    var weight: Double

    static var parameterSummary: some ParameterSummary {
        Summary("Log weight \(\.$weight)")
    }

    func perform() async throws -> some IntentResult & ProvidesDialog {
        do {
            let config = try ShortcutCall.config()
            let usesPounds = config.weightUnit == "lbs"
            let kg = usesPounds ? weight * 0.45359237 : weight
            _ = try await ShortcutCall.send(
                config, method: "POST", path: "/api/measurements/check-in",
                body: ["entry_date": localDateString(), "weight": kg]
            )
            let shown = String(format: "%.1f", weight)
            return .result(dialog: "Logged \(shown) \(usesPounds ? "lb" : "kg").")
        } catch let failure as ShortcutCall.Failure {
            return .result(dialog: IntentDialog(stringLiteral: failure.message))
        }
    }
}

@available(iOS 16.0, *)
struct StartFastIntent: AppIntent {
    static var title: LocalizedStringResource = "Start fast"
    static var description = IntentDescription(
        "Starts a fast now, without opening SparkyFitness."
    )
    static var openAppWhenRun: Bool = false

    @Parameter(title: "Hours", default: 16, inclusiveRange: (1, 72))
    var hours: Int

    static var parameterSummary: some ParameterSummary {
        Summary("Start a \(\.$hours) hour fast")
    }

    func perform() async throws -> some IntentResult & ProvidesDialog {
        do {
            let config = try ShortcutCall.config()
            let now = Date()
            let target = now.addingTimeInterval(Double(hours) * 3600)
            // The app treats `fasting_type` as an opaque label; "16:8" is the
            // shape its own presets use.
            let label = "\(hours):\(max(0, 24 - hours))"
            _ = try await ShortcutCall.send(
                config, method: "POST", path: "/api/fasting/start",
                body: [
                    "start_time": isoString(now),
                    "target_end_time": isoString(target),
                    "fasting_type": label,
                ]
            )
            return .result(dialog: "Started a \(hours) hour fast.")
        } catch let failure as ShortcutCall.Failure {
            return .result(dialog: IntentDialog(stringLiteral: failure.message))
        }
    }
}

@available(iOS 16.0, *)
struct EndFastIntent: AppIntent {
    static var title: LocalizedStringResource = "End fast"
    static var description = IntentDescription(
        "Ends your running fast now, without opening SparkyFitness."
    )
    static var openAppWhenRun: Bool = false

    func perform() async throws -> some IntentResult & ProvidesDialog {
        do {
            let config = try ShortcutCall.config()
            let current = try await ShortcutCall.send(config, method: "GET", path: "/api/fasting/current")
            guard
                let fast = try? JSONSerialization.jsonObject(with: current) as? [String: Any],
                let id = fast["id"] as? String,
                let startedAt = fast["start_time"] as? String
            else {
                return .result(dialog: "You are not fasting right now.")
            }
            // With auto-calculation on, /current also answers with a fast worked
            // out from the user's meals. During its eating window that is the
            // opposite of fasting, and a calculated fast has no row to end.
            if fast["is_eating_window"] as? Bool == true {
                return .result(dialog: "You are not fasting right now.")
            }
            if fast["is_auto_calculated"] as? Bool == true {
                return .result(dialog: "Your fast is worked out from your meals, so there is nothing to end. It ends when you log your next meal.")
            }
            _ = try await ShortcutCall.send(
                config, method: "POST", path: "/api/fasting/end",
                body: ["id": id, "start_time": startedAt, "end_time": isoString(Date())]
            )
            return .result(dialog: "Ended your fast.")
        } catch let failure as ShortcutCall.Failure {
            return .result(dialog: IntentDialog(stringLiteral: failure.message))
        }
    }
}

/// Opens SparkyFitness on a food screen, for the Scan food and Log food
/// controls. A control cannot be relied on to open a custom URL (Apple's
/// guidance is universal links only, and custom schemes fail on some iOS 18
/// releases), but `openAppWhenRun` does bring the app forward, so each of these
/// leaves a note in the shared app group and the app, once it is in front, reads
/// it and goes there (`useControlRouteHandoff`). They take no parameters on
/// purpose: reports of controls that would not open the app all involve
/// intents with extra parameters. The file is compiled into the app target as
/// well as the widget extension, which a control that opens the app needs.
private func leaveControlRoute(_ route: String) {
    if let group = Bundle.main.object(forInfoDictionaryKey: "APP_GROUP_IDENTIFIER") as? String,
       let defaults = UserDefaults(suiteName: group) {
        defaults.set(route, forKey: "pendingControlRoute")
    }
}

@available(iOS 18.0, *)
struct ScanFoodControlIntent: AppIntent {
    static var title: LocalizedStringResource = "Scan food"
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult {
        leaveControlRoute("scan")
        return .result()
    }
}

@available(iOS 18.0, *)
struct LogFoodControlIntent: AppIntent {
    static var title: LocalizedStringResource = "Log food"
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult {
        leaveControlRoute("search")
        return .result()
    }
}

/// Opens the food diary, for the Calories left control. Same reasoning as the
/// food controls: `openAppWhenRun`, no parameters, no URL, and the app reads the
/// note once it is in front.
@available(iOS 18.0, *)
struct OpenDiaryControlIntent: AppIntent {
    static var title: LocalizedStringResource = "Open food diary"
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult {
        leaveControlRoute("diary")
        return .result()
    }
}

// MARK: - AI coaches

// Siri and Shortcuts actions for the AI coaches: check in now, read the unread
// messages aloud, and answer a coach's quick question by voice. They use the
// same saved login and the same owner-only /api/v2/coaches routes as the app.
// Coach messages are about the person's health, so unlike Log water these
// only run on an unlocked phone.

/// The built-in coaches' names, as the app shows them. A custom coach brings
/// its own name.
private let builtinCoachNames: [String: String] = [
    "daily_outlook": "Daily outlook",
    "recovery": "Recovery coach",
    "consistency": "Consistency coach",
    "nutrition": "Nutrition coach",
    "sleep_recovery": "Sleep and recovery coach",
    "weekly_review": "Weekly review",
    "training": "Training coach",
    "habits": "Habits coach",
]

/// Messages read out at once; the rest wait in the app.
private let maxCoachMessagesSpoken = 3

private struct CoachMessage {
    let coachId: String
    let name: String
    let text: String
    let createdAt: Date?

    init?(_ object: [String: Any]) {
        guard let coachId = object["coach_id"] as? String,
              let text = object["text"] as? String,
              !text.isEmpty else { return nil }
        self.coachId = coachId
        self.text = text
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        createdAt = (object["created_at"] as? String).flatMap(formatter.date(from:))
        if let own = object["coach_name"] as? String, !own.isEmpty {
            name = own
        } else if let key = object["builtin_key"] as? String,
                  let builtin = builtinCoachNames[key] {
            name = builtin
        } else {
            name = "Your coach"
        }
    }
}

private enum CoachCall {
    /// Messages not read yet, newest first; with `since`, only those after it.
    static func unread(_ config: ShortcutConfig, since: Date? = nil) async throws -> [CoachMessage] {
        var path = "/api/v2/coaches/messages/unread"
        if let since,
           let encoded = isoString(since).addingPercentEncoding(withAllowedCharacters: .alphanumerics) {
            path += "?since=\(encoded)"
        }
        let data = try await ShortcutCall.send(config, method: "GET", path: path)
        let rows = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] ?? []
        return rows.compactMap(CoachMessage.init)
    }

    /// Reads up to `maxCoachMessagesSpoken` messages out and marks a coach's
    /// thread read only when every unread message of it was among them, so
    /// nothing unheard is hidden from the app. `messages` is the whole unread
    /// list; with `since`, only the newer ones are read out, and an older
    /// unread message of a coach keeps its thread unread.
    static func speak(_ config: ShortcutConfig, _ messages: [CoachMessage], since: Date? = nil) async -> String {
        let candidates = since.map { cutoff in
            messages.filter { ($0.createdAt ?? .distantPast) >= cutoff }
        } ?? messages
        let spoken = Array(candidates.prefix(maxCoachMessagesSpoken))
        let left = candidates.count - spoken.count
        for coachId in Set(spoken.map(\.coachId)) {
            let heard = spoken.filter { $0.coachId == coachId }.count
            let total = messages.filter { $0.coachId == coachId }.count
            guard heard == total else { continue }
            // Best effort: a failure only leaves the thread unread in the app.
            _ = try? await ShortcutCall.send(
                config, method: "POST", path: "/api/v2/coaches/read",
                body: ["coach_id": coachId]
            )
        }
        var lines = spoken.reversed().map { "\($0.name): \($0.text)" }
        if left > 0 {
            lines.append(left == 1 ? "1 more message is in the app." : "\(left) more messages are in the app.")
        }
        return lines.joined(separator: "\n")
    }

    /// The words for a failure, with an older server named as such.
    static func message(for failure: ShortcutCall.Failure) -> String {
        if case .server(404) = failure {
            return "Your SparkyFitness server does not have coaches yet. Update it to use this."
        }
        return failure.message
    }
}

@available(iOS 16.0, *)
struct CheckInWithCoachesIntent: AppIntent {
    static var title: LocalizedStringResource = "Check in with my coaches"
    static var description = IntentDescription(
        "Asks your SparkyFitness coaches to look at today's data now, and reads out what they say."
    )
    static var openAppWhenRun: Bool = false
    static var authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    func perform() async throws -> some IntentResult & ProvidesDialog {
        do {
            let config = try ShortcutCall.config()
            let started = Date()
            // A coach that words its message with AI can take a while.
            let data = try await ShortcutCall.send(
                config, method: "POST", path: "/api/v2/coaches/check-in-now", timeout: 45
            )
            let answer = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
            let sent = (answer["sent"] as? NSNumber)?.intValue ?? 0
            if sent == 0 {
                switch answer["reason"] as? String {
                case "paused":
                    return .result(dialog: "Your coaches are paused.")
                case "no_coaches":
                    return .result(dialog: "No coach is switched on. Turn coaches on in SparkyFitness settings.")
                case "limit_reached":
                    return .result(dialog: "Your coaches already sent today's messages.")
                default:
                    return .result(dialog: "Your coaches have nothing new to say right now.")
                }
            }
            // The whole unread list, so a thread is marked read only when
            // nothing older is left in it. Only messages from a minute before
            // the request are read out (a server clock a little behind the
            // phone's still finds them).
            let cutoff = started.addingTimeInterval(-60)
            let messages = try await CoachCall.unread(config)
            if !messages.contains(where: { ($0.createdAt ?? .distantPast) >= cutoff }) {
                return .result(dialog: sent == 1
                    ? "Your coaches sent 1 message. It is in the app."
                    : "Your coaches sent \(sent) messages. They are in the app.")
            }
            let text = await CoachCall.speak(config, messages, since: cutoff)
            return .result(dialog: IntentDialog(stringLiteral: text))
        } catch ShortcutCall.Failure.timedOut {
            return .result(dialog: "Your coaches are still looking. Ask me to read your coach messages in a minute.")
        } catch let failure as ShortcutCall.Failure {
            return .result(dialog: IntentDialog(stringLiteral: CoachCall.message(for: failure)))
        }
    }
}

@available(iOS 16.0, *)
struct ReadCoachMessagesIntent: AppIntent {
    static var title: LocalizedStringResource = "Read my coach messages"
    static var description = IntentDescription(
        "Reads out the SparkyFitness coach messages you have not read yet."
    )
    static var openAppWhenRun: Bool = false
    static var authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    func perform() async throws -> some IntentResult & ProvidesDialog {
        do {
            let config = try ShortcutCall.config()
            let messages = try await CoachCall.unread(config)
            if messages.isEmpty {
                return .result(dialog: "You have no new coach messages.")
            }
            let text = await CoachCall.speak(config, messages)
            return .result(dialog: IntentDialog(stringLiteral: text))
        } catch let failure as ShortcutCall.Failure {
            return .result(dialog: IntentDialog(stringLiteral: CoachCall.message(for: failure)))
        }
    }
}

/// Answers today's newest coach question: a number from 1 to 5 for energy,
/// mood or focus (saved as a mood check-in), or yes or not yet for a habit
/// (yes is saved to the habit log). Siri asks the question in the coach's own
/// words when no answer was given with the request.
@available(iOS 16.0, *)
struct AnswerCoachQuestionIntent: AppIntent {
    static var title: LocalizedStringResource = "Answer my coach"
    static var description = IntentDescription(
        "Answers today's quick question from your SparkyFitness coach, such as how your energy is."
    )
    static var openAppWhenRun: Bool = false
    static var authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    /// 1 to 5, checked below.
    @Parameter(title: "Rating")
    var rating: Int?

    @Parameter(title: "Done")
    var done: Bool?

    func perform() async throws -> some IntentResult & ProvidesDialog {
        do {
            let config = try ShortcutCall.config()
            let data = try await ShortcutCall.send(config, method: "GET", path: "/api/v2/coaches/questions/open")
            let open = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] ?? []
            guard let newest = open.first,
                  let nudgeId = newest["nudge_id"] as? String,
                  let question = newest["question"] as? String else {
                return .result(dialog: "No coach question is waiting today.")
            }
            let asked = (newest["text"] as? String) ?? "How are you today?"

            let value: Any
            let saidBack: String
            if question == "habit_done" {
                var answered: Bool? = done
                if answered == nil {
                    answered = try await $done.requestValue(IntentDialog(stringLiteral: asked))
                }
                guard let didIt = answered else {
                    return .result(dialog: "Okay, I left the question for later.")
                }
                value = didIt ? "yes" : "not_yet"
                saidBack = didIt ? "Nice work." : "Okay, saved as not yet."
            } else {
                var answered: Int? = rating
                if answered == nil {
                    answered = try await $rating.requestValue(
                        IntentDialog(stringLiteral: "\(asked) Say a number from 1 to 5.")
                    )
                }
                guard let picked = answered, (1...5).contains(picked) else {
                    return .result(dialog: "Please answer with a number from 1 to 5.")
                }
                value = picked
                let what = ["energy": "energy", "mood": "mood", "focus": "focus"][question] ?? "answer"
                saidBack = "Saved your \(what) as \(picked) out of 5."
            }

            let saved = try await ShortcutCall.send(
                config, method: "POST", path: "/api/v2/coaches/nudges/\(nudgeId)/answer",
                body: ["value": value]
            )
            // A habit is logged only when the coach has one picked.
            let answer = (try? JSONSerialization.jsonObject(with: saved)) as? [String: Any]
            if answer?["saved"] as? String == "habit_log" {
                return .result(dialog: IntentDialog(stringLiteral: "\(saidBack) I saved it to your habit log."))
            }
            return .result(dialog: IntentDialog(stringLiteral: saidBack))
        } catch ShortcutCall.Failure.server(409) {
            return .result(dialog: "That question was already answered.")
        } catch let failure as ShortcutCall.Failure {
            return .result(dialog: IntentDialog(stringLiteral: CoachCall.message(for: failure)))
        }
    }
}
