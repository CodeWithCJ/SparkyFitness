import WidgetKit
import SwiftUI

// Fasting complication. ComplicationPublisher writes `fastingSnapshot` on every
// context the phone sends: the fast (or none) and whether Fasting is turned off
// in the phone app. Elapsed time uses the system's live timer text so it counts
// without timeline reloads; the ring is refreshed by a timeline entry every 15
// minutes. Turned off, it draws Off and nothing that moves.

private struct FastingSnapshotPayload: Decodable {
    let active: Bool?
    let startedAt: Double?
    let targetEndAt: Double?
    let label: String?
    /// Missing from a snapshot an older watch build wrote, which reads as on.
    let turnedOff: Bool?
}

struct FastingEntry: TimelineEntry {
    let date: Date
    let start: Date?
    let target: Date?
    let label: String?
    /// Fasting is turned off in the phone app.
    var turnedOff: Bool = false

    var isFasting: Bool { !turnedOff && start != nil }

    /// 0...1 toward the goal as of `date`; 0 for an open-ended fast.
    var progress: Double {
        guard let start, let target, target > start else { return 0 }
        return max(0, min(1, date.timeIntervalSince(start) / target.timeIntervalSince(start)))
    }

    var elapsedHours: Int {
        guard let start else { return 0 }
        return max(0, Int(date.timeIntervalSince(start) / 3600))
    }
}

private func loadFastingSnapshot() -> (start: Date?, target: Date?, label: String?, turnedOff: Bool) {
    guard
        let appGroup = Bundle.main.object(forInfoDictionaryKey: "APP_GROUP_IDENTIFIER") as? String,
        !appGroup.isEmpty,
        let defaults = UserDefaults(suiteName: appGroup),
        let data = defaults.data(forKey: "fastingSnapshot"),
        let payload = try? JSONDecoder().decode(FastingSnapshotPayload.self, from: data)
    else { return (nil, nil, nil, false) }
    if payload.turnedOff == true { return (nil, nil, nil, true) }
    guard payload.active == true, let started = payload.startedAt else { return (nil, nil, nil, false) }
    return (
        Date(timeIntervalSince1970: started / 1000),
        payload.targetEndAt.map { Date(timeIntervalSince1970: $0 / 1000) },
        payload.label,
        false
    )
}

struct FastingProvider: TimelineProvider {
    func placeholder(in context: Context) -> FastingEntry {
        FastingEntry(
            date: Date(), start: Date().addingTimeInterval(-10 * 3600),
            target: Date().addingTimeInterval(6 * 3600), label: "16:8")
    }

    func getSnapshot(in context: Context, completion: @escaping (FastingEntry) -> Void) {
        let s = loadFastingSnapshot()
        completion(FastingEntry(
            date: Date(), start: s.start, target: s.target, label: s.label, turnedOff: s.turnedOff))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<FastingEntry>) -> Void) {
        let s = loadFastingSnapshot()
        let now = Date()
        // Turned off or not fasting: one entry. The watch app reloads this
        // when Fasting is turned back on or a fast starts.
        guard !s.turnedOff, s.start != nil else {
            completion(Timeline(
                entries: [FastingEntry(
                    date: now, start: nil, target: nil, label: nil, turnedOff: s.turnedOff)],
                policy: .after(now.addingTimeInterval(3600))))
            return
        }
        // 15-minute steps for the next 12 hours keeps the ring moving.
        let entries = (0..<48).map { step in
            FastingEntry(
                date: now.addingTimeInterval(Double(step) * 900),
                start: s.start, target: s.target, label: s.label)
        }
        completion(Timeline(entries: entries, policy: .atEnd))
    }
}

struct FastingComplicationView: View {
    @Environment(\.widgetFamily) private var family
    let entry: FastingEntry

    private var look: BuiltInLook {
        builtInLook("fasting", color: .orange, icon: "timer")
    }

    var body: some View {
        content
            .widgetURL(ComplicationLink.fasting.url)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(accessibilityText)
    }

    private var accessibilityText: String {
        if entry.turnedOff {
            return String(localized: "watch.fasting.offAccessibility", defaultValue: "Fasting is turned off.")
        }
        return entry.isFasting ? "Fasting for \(entry.elapsedHours) hours." : "Not fasting."
    }

    private var offText: String {
        String(localized: "watch.fasting.off", defaultValue: "Off")
    }

    @ViewBuilder
    private var content: some View {
        if entry.turnedOff {
            turnedOffContent
        } else {
            fastingContent
        }
    }

    /// Fasting is turned off in the phone app: the wearer's icon and colour
    /// with Off, and no gauge or clock.
    @ViewBuilder
    private var turnedOffContent: some View {
        switch family {
        case .accessoryCorner:
            Image(systemName: look.icon)
                .font(.title3)
                .foregroundStyle(look.color)
                .widgetLabel {
                    Text(offText)
                }
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 2) {
                Label {
                    Text(String(localized: "watch.fasting.title", defaultValue: "Fasting"))
                } icon: {
                    Image(systemName: look.icon)
                }
                .font(.headline)
                .foregroundStyle(look.color)
                Text(offText)
                    .foregroundStyle(.secondary)
            }
        case .accessoryInline:
            Label(offText, systemImage: look.icon)
        default:
            ZStack {
                AccessoryWidgetBackground()
                VStack(spacing: 1) {
                    Image(systemName: look.icon)
                        .font(.caption)
                        .foregroundStyle(look.color)
                    Text(offText)
                        .font(.system(.body, design: .rounded).weight(.semibold))
                        .minimumScaleFactor(0.5)
                }
            }
        }
    }

    @ViewBuilder
    private var fastingContent: some View {
        switch family {
        case .accessoryCorner:
            Image(systemName: look.icon)
                .font(.title3)
                .foregroundStyle(look.color)
                .widgetLabel {
                    if entry.isFasting {
                        ProgressView(value: entry.progress)
                            .tint(look.color)
                    } else {
                        Text(String(localized: "watch.fasting.noFast", defaultValue: "No fast"))
                    }
                }
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 2) {
                Label(entry.label ?? "Fasting", systemImage: look.icon)
                    .font(.headline)
                    .foregroundStyle(look.color)
                if let start = entry.start {
                    Text(start, style: .timer)
                        .font(.system(.title3, design: .rounded).weight(.semibold))
                        .monospacedDigit()
                    if entry.target != nil {
                        ProgressView(value: entry.progress).tint(look.color)
                    }
                } else {
                    Text(String(localized: "watch.fasting.notFasting", defaultValue: "Not fasting"))
                        .foregroundStyle(.secondary)
                }
            }
        case .accessoryInline:
            if let start = entry.start {
                Label {
                    Text(start, style: .timer)
                } icon: {
                    Image(systemName: look.icon)
                }
            } else {
                Label(String(localized: "watch.fasting.noFast", defaultValue: "No fast"), systemImage: look.icon)
            }
        default:
            Gauge(value: entry.progress) {
                Image(systemName: look.icon)
            } currentValueLabel: {
                Text(entry.isFasting ? "\(entry.elapsedHours)h" : "--")
                    .monospacedDigit()
            }
            .gaugeStyle(.accessoryCircular)
            .tint(look.color)
        }
    }
}

struct FastingComplication: Widget {
    // Must match ComplicationPublisher's Fasting.kind (targets/watch).
    let kind: String = "fastingComplication"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: FastingProvider()) { entry in
            FastingComplicationView(entry: entry)
                .containerBackground(.clear, for: .widget)
        }
        .configurationDisplayName("Fasting")
        .description("Time into your current fast and progress toward its goal.")
        .supportedFamilies([
            .accessoryCircular, .accessoryCorner, .accessoryRectangular, .accessoryInline,
        ])
    }
}
