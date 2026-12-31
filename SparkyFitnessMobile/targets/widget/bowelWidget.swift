import SwiftUI
import WidgetKit

// Bowel quick log: one tap per Bristol type opens the app's log screen with
// that type chosen. It shows no health data, so nothing is read or refreshed.

struct BowelEntry: TimelineEntry {
    let date: Date
}

struct BowelProvider: TimelineProvider {
    func placeholder(in context: Context) -> BowelEntry {
        BowelEntry(date: Date())
    }

    func getSnapshot(in context: Context, completion: @escaping (BowelEntry) -> Void) {
        completion(BowelEntry(date: Date()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<BowelEntry>) -> Void) {
        completion(Timeline(entries: [BowelEntry(date: Date())], policy: .never))
    }
}

private func bowelLogURL(_ type: Int?) -> URL {
    let query = type.map { "?bristolType=\($0)" } ?? ""
    return URL(string: "sparkyfitnessmobile://bowel/log\(query)")!
}

private struct BowelTypeButton: View {
    let type: Int

    var body: some View {
        Link(destination: bowelLogURL(type)) {
            Text("\(type)")
                .font(.title3.weight(.semibold))
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Color.brown.opacity(0.18), in: RoundedRectangle(cornerRadius: 10))
        }
    }
}

struct BowelWidgetView: View {
    @Environment(\.widgetFamily) private var family

    var body: some View {
        content
            .containerBackground(.fill.tertiary, for: .widget)
    }

    @ViewBuilder
    private var content: some View {
        if family == .systemSmall {
            // A small widget takes one tap target.
            VStack(spacing: 6) {
                Image(systemName: "plus.circle.fill")
                    .font(.system(size: 34))
                Text("widget.bowel.title")
                    .font(.caption.weight(.semibold))
                    .multilineTextAlignment(.center)
            }
            .widgetURL(bowelLogURL(nil))
        } else {
            VStack(alignment: .leading, spacing: 8) {
                Text("widget.bowel.title")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                HStack(spacing: 6) {
                    ForEach(1...7, id: \.self) { BowelTypeButton(type: $0) }
                }
            }
            .widgetURL(bowelLogURL(nil))
        }
    }
}

struct bowelWidget: Widget {
    let kind = "bowelWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: BowelProvider()) { _ in
            BowelWidgetView()
        }
        .configurationDisplayName("widget.bowel.name")
        .description("widget.bowel.description")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}
