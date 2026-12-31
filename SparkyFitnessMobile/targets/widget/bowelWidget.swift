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
            picture
                .padding(3)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                // The outlines are dark brown, so they need a light ground.
                .background(
                    Color(red: 0.96, green: 0.93, blue: 0.88),
                    in: RoundedRectangle(cornerRadius: 10)
                )
        }
        .accessibilityLabel(Text(verbatim: "\(type)"))
    }

    // Keeps its colours on a tinted Home Screen instead of turning into a blob.
    @ViewBuilder
    private var picture: some View {
        let image = Image("bristol_\(type)").resizable()
        if #available(iOS 18.0, *) {
            image.widgetAccentedRenderingMode(.fullColor).scaledToFit()
        } else {
            image.scaledToFit()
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
                // Two rows: in a row of seven the pictures are too small to tell apart.
                HStack(spacing: 6) {
                    ForEach(1...4, id: \.self) { BowelTypeButton(type: $0) }
                }
                HStack(spacing: 6) {
                    ForEach(5...7, id: \.self) { BowelTypeButton(type: $0) }
                    // Keeps the second row's buttons as wide as the first's.
                    Color.clear.frame(maxWidth: .infinity, maxHeight: .infinity)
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
