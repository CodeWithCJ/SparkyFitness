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
        // Drawn again as the goal is reached; the timer itself needs no reload.
        if let target = snapshot.target, target > now {
            entries.append(FastingEntry(date: target, snapshot: snapshot))
        }
        completion(Timeline(entries: entries, policy: .after(now.addingTimeInterval(30 * 60))))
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
            .background(Capsule().fill(Color.orange))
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
                VStack(spacing: 6) {
                    Label(title, systemImage: "timer")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                        .multilineTextAlignment(.center)
                    if snapshot.isFasting {
                        timer
                            .font(.system(size: family == .systemSmall ? 28 : 36, weight: .bold, design: .rounded))
                            .monospacedDigit()
                            .multilineTextAlignment(.center)
                            .minimumScaleFactor(0.6)
                            .lineLimit(1)
                    }
                    if let goalText {
                        Text(goalText).font(.caption2).foregroundStyle(.secondary)
                    }
                    FastingButton(snapshot: snapshot)
                }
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
