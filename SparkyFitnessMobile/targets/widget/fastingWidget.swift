import AppIntents
import SwiftUI
import WidgetKit

// Fasting widget: the running fast with a timer the system counts, its goal,
// and a button that starts or ends it without opening the app (iOS 17+). Home
// Screen small/medium and the three Lock Screen shapes.

struct FastingSnapshot: Decodable {
    /// `off`, `none`, `fasting` or `eating`; empty until the app has written.
    var state: String = ""
    var fastId: String = ""
    var startMs: Double = 0
    /// The goal while fasting, or the end of the eating window; 0 for none.
    var targetMs: Double = 0
    var canEnd: Bool = false
    var startHours: Int = 16

    var start: Date { Date(timeIntervalSince1970: startMs / 1000) }
    var target: Date? { targetMs > 0 ? Date(timeIntervalSince1970: targetMs / 1000) : nil }
    var isFasting: Bool { state == "fasting" && startMs > 0 }
}

func loadFastingSnapshot() -> FastingSnapshot {
    guard
        let appGroup = appGroupIdentifier(),
        !appGroup.isEmpty,
        let text = UserDefaults(suiteName: appGroup)?.string(forKey: "fastingSnapshot"),
        let snapshot = try? JSONDecoder().decode(FastingSnapshot.self, from: Data(text.utf8))
    else {
        return FastingSnapshot()
    }
    return snapshot
}

struct FastingEntry: TimelineEntry {
    let date: Date
    let snapshot: FastingSnapshot
}

struct FastingProvider: TimelineProvider {
    func placeholder(in context: Context) -> FastingEntry {
        FastingEntry(date: Date(), snapshot: FastingSnapshot())
    }

    func getSnapshot(in context: Context, completion: @escaping (FastingEntry) -> Void) {
        completion(FastingEntry(date: Date(), snapshot: loadFastingSnapshot()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<FastingEntry>) -> Void) {
        let now = Date()
        let snapshot = loadFastingSnapshot()
        var entries = [FastingEntry(date: now, snapshot: snapshot)]
        // Drawn again as the goal or a new stage is reached; the timer itself
        // needs no reload.
        var changes: [Date] = []
        if let target = snapshot.target { changes.append(target) }
        if snapshot.isFasting {
            changes += FastingStage.all.map { snapshot.start.addingTimeInterval($0.hour * 3600) }
        }
        for change in changes.filter({ $0 > now }).sorted() {
            entries.append(FastingEntry(date: change, snapshot: snapshot))
        }
        completion(Timeline(entries: entries, policy: .after(now.addingTimeInterval(30 * 60))))
    }
}

/// The app's metabolic stages (`constants/fasting.ts`): the hour each begins
/// and its colour.
private struct FastingStage {
    let hour: Double
    let key: String
    let color: Color

    static let all: [FastingStage] = [
        FastingStage(hour: 0, key: "anabolic", color: Color(red: 0.31, green: 0.53, blue: 0.97)),
        FastingStage(hour: 4, key: "catabolic", color: Color(red: 0.97, green: 0.56, blue: 0.33)),
        FastingStage(hour: 16, key: "fat_burning", color: Color(red: 0.89, green: 0.21, blue: 0.44)),
        FastingStage(hour: 24, key: "ketosis", color: Color(red: 0.55, green: 0.32, blue: 0.88)),
        FastingStage(hour: 72, key: "deep_ketosis", color: Color(red: 0.31, green: 0.42, blue: 0.97)),
    ]

    static func index(startingAt start: Date, on date: Date) -> Int {
        let hours = date.timeIntervalSince(start) / 3600
        return all.lastIndex { hours >= $0.hour } ?? 0
    }

    var name: String {
        switch key {
        case "catabolic": return localizedWidgetString("widget.fasting.stage.catabolic")
        case "fat_burning": return localizedWidgetString("widget.fasting.stage.fat_burning")
        case "ketosis": return localizedWidgetString("widget.fasting.stage.ketosis")
        case "deep_ketosis": return localizedWidgetString("widget.fasting.stage.deep_ketosis")
        default: return localizedWidgetString("widget.fasting.stage.anabolic")
        }
    }
}

private struct FastingStageBar: View {
    let current: Int

    var body: some View {
        HStack(spacing: 3) {
            ForEach(FastingStage.all.indices, id: \.self) { index in
                Capsule()
                    .fill(FastingStage.all[index].color.opacity(index <= current ? 1 : 0.25))
                    .frame(height: 6)
            }
        }
        .accessibilityHidden(true)
    }
}

private struct FastingStageBadge: View {
    let stage: FastingStage

    var body: some View {
        Text(stage.name.uppercased(with: widgetLocale()))
            .font(.system(size: 10, weight: .bold))
            .lineLimit(1)
            .minimumScaleFactor(0.7)
            .foregroundStyle(Color.white)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(Capsule().fill(stage.color))
    }
}

private struct FastingButton: View {
    let snapshot: FastingSnapshot

    private func label(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 13, weight: .semibold))
            .lineLimit(1)
            .minimumScaleFactor(0.7)
            .foregroundStyle(Color.white)
            .padding(.horizontal, 14)
            .frame(height: 30)
            .background(Capsule().fill(snapshot.isFasting ? Color.red : Color.blue))
    }

    var body: some View {
        if #available(iOS 17.0, *) {
            if snapshot.state == "none" {
                Button(intent: StartFastIntent(hours: snapshot.startHours)) {
                    label(localizedWidgetString("widget.fasting.start"))
                }
                .buttonStyle(.plain)
            } else if snapshot.isFasting && snapshot.canEnd {
                Button(intent: EndShownFastIntent(fastId: snapshot.fastId)) {
                    label(localizedWidgetString("widget.fasting.end"))
                }
                .buttonStyle(.plain)
            }
        }
    }
}

struct fastingWidgetEntryView: View {
    @Environment(\.widgetFamily) private var family
    var entry: FastingProvider.Entry

    private var snapshot: FastingSnapshot { entry.snapshot }

    private var title: String {
        switch snapshot.state {
        case "fasting": return localizedWidgetString("widget.fasting.title")
        case "eating": return localizedWidgetString("widget.fasting.eating_window")
        case "none": return localizedWidgetString("widget.fasting.not_fasting")
        case "off": return localizedWidgetString("widget.tracker.off")
        default: return localizedWidgetString("widget.tracker.open_app")
        }
    }

    private var goalText: String? {
        guard let target = snapshot.target else { return nil }
        let time = target.formatted(.dateTime.hour().minute().locale(widgetLocale()))
        if snapshot.isFasting {
            return String(format: localizedWidgetString("widget.fasting.goal_at"), time)
        }
        if snapshot.state == "eating" {
            return String(format: localizedWidgetString("widget.fasting.starts_at"), time)
        }
        return nil
    }

    /// The share of the goal reached, for the Lock Screen gauge.
    private var interval: ClosedRange<Date>? {
        guard snapshot.isFasting, let target = snapshot.target, target > snapshot.start else { return nil }
        return snapshot.start...target
    }

    private var stageIndex: Int {
        FastingStage.index(startingAt: snapshot.start, on: entry.date)
    }

    /// Under the timer: when the goal is due, or how long it was.
    private var homeGoalText: String? {
        if snapshot.isFasting, let target = snapshot.target, entry.date >= target {
            let hours = (target.timeIntervalSince(snapshot.start) / 3600).rounded()
            return String(format: localizedWidgetString("widget.fasting.goal_reached"), localizedNumberString(hours))
        }
        return goalText
    }

    private var home: some View {
        let small = family == .systemSmall
        let stage = FastingStage.all[stageIndex]
        return VStack(spacing: small ? 4 : 5) {
            if snapshot.isFasting && small {
                FastingStageBadge(stage: stage)
            } else {
                HStack {
                    Label(title, systemImage: "timer")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                    if snapshot.isFasting {
                        Spacer(minLength: 4)
                        FastingStageBadge(stage: stage)
                    }
                }
            }
            if snapshot.isFasting {
                timer
                    .font(.system(size: small ? 28 : 34, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .multilineTextAlignment(.center)
                    .minimumScaleFactor(0.6)
                    .lineLimit(1)
            }
            if let homeGoalText {
                Text(homeGoalText).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
            }
            if snapshot.isFasting {
                FastingStageBar(current: stageIndex)
            }
            if snapshot.isFasting && !snapshot.canEnd {
                // Worked out from meals, so there is nothing to end.
                Text(localizedWidgetString("widget.fasting.auto"))
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.secondary)
            } else {
                FastingButton(snapshot: snapshot)
            }
        }
    }

    private var timer: Text {
        Text(snapshot.start, style: .timer)
    }

    var body: some View {
        Group {
            switch family {
            case .accessoryCircular:
                if let interval {
                    ProgressView(timerInterval: interval, countsDown: false) {
                        Image(systemName: "timer")
                    } currentValueLabel: {
                        Image(systemName: "timer")
                    }
                    .progressViewStyle(.circular)
                } else {
                    ZStack {
                        AccessoryWidgetBackground()
                        Image(systemName: snapshot.isFasting ? "timer" : "fork.knife")
                    }
                }
            case .accessoryRectangular:
                VStack(alignment: .leading, spacing: 2) {
                    Label(title, systemImage: "timer").font(.headline)
                    if snapshot.isFasting { timer.monospacedDigit() }
                    if let goalText { Text(goalText).font(.caption) }
                }
            case .accessoryInline:
                if snapshot.isFasting {
                    Label { timer } icon: { Image(systemName: "timer") }
                } else {
                    Label(title, systemImage: "timer")
                }
            default:
                home
            }
        }
        .widgetURL(URL(string: "sparkyfitnessmobile://fasting"))
    }
}

struct fastingWidget: Widget {
    let kind: String = "fastingWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: FastingProvider()) { entry in
            fastingWidgetEntryView(entry: entry)
                .containerBackground(.fill.tertiary, for: .widget)
        }
        .configurationDisplayName("widget.fasting.name")
        .description("widget.fasting.description")
        .supportedFamilies([
            .systemSmall, .systemMedium,
            .accessoryCircular, .accessoryRectangular, .accessoryInline,
        ])
    }
}
