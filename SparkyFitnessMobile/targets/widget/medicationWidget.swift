import AppIntents
import SwiftUI
import WidgetKit

// Medication widget: today's scheduled doses with a button that marks one taken
// without opening the app (iOS 17+). Home Screen small/medium show names unless
// the app hides them; the Lock Screen shapes only ever show how many are due.

struct WidgetDose: Decodable {
    let medicationId: String
    let scheduleId: String
    let name: String
    let detail: String
    let time: String
    let status: String
}

private struct WidgetDoseDay: Decodable {
    let date: String
    let doses: [WidgetDose]
}

private struct MedicationSnapshotPayload: Decodable {
    let state: String
    let serverId: String
    let userId: String
    let days: [WidgetDoseDay]
}

struct MedicationEntry: TimelineEntry {
    let date: Date
    /// `off`, `on`, or empty until the app has written.
    let state: String
    /// Today's doses; nil for a day the app has not written.
    let doses: [WidgetDose]?
    let status: String?
    /// The account the doses were read for.
    var serverId = ""
    var userId = ""

    var due: [WidgetDose] { (doses ?? []).filter { $0.status == "pending" } }
}

func loadMedicationEntry(at date: Date) -> MedicationEntry {
    let defaults = appGroupIdentifier().flatMap { $0.isEmpty ? nil : UserDefaults(suiteName: $0) }
    guard
        let text = defaults?.string(forKey: "medicationSnapshot"),
        let payload = try? JSONDecoder().decode(MedicationSnapshotPayload.self, from: Data(text.utf8))
    else {
        return MedicationEntry(date: date, state: "", doses: nil, status: nil)
    }
    let day = snapshotDateFormatter.string(from: date)
    return MedicationEntry(
        date: date,
        state: payload.state,
        doses: payload.days.first { $0.date == day }?.doses,
        status: defaults?.string(forKey: "medicationWidgetStatus"),
        serverId: payload.serverId,
        userId: payload.userId
    )
}

struct MedicationProvider: TimelineProvider {
    func placeholder(in context: Context) -> MedicationEntry {
        MedicationEntry(date: Date(), state: "", doses: nil, status: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (MedicationEntry) -> Void) {
        completion(loadMedicationEntry(at: Date()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<MedicationEntry>) -> Void) {
        let now = Date()
        var entries = [loadMedicationEntry(at: now)]
        // The next day's doses take over at midnight with the app closed.
        if let midnight = Calendar.current.nextDate(
            after: now,
            matching: DateComponents(hour: 0, minute: 0, second: 0),
            matchingPolicy: .nextTime
        ) {
            entries.append(loadMedicationEntry(at: midnight))
        }
        completion(Timeline(entries: entries, policy: .atEnd))
    }
}

/// "08:00" from the snapshot, written the way the phone shows times.
private func doseTimeText(_ time: String) -> String {
    let parts = time.split(separator: ":").compactMap { Int($0) }
    guard parts.count == 2,
          let date = Calendar.current.date(bySettingHour: parts[0], minute: parts[1], second: 0, of: Date())
    else { return "" }
    return date.formatted(.dateTime.hour().minute().locale(widgetLocale()))
}

/// Teal while doses are due, green once all of today's are taken.
private enum MedicationPalette {
    static let due = Color(red: 0.05, green: 0.58, blue: 0.53)
    static let done = Color(red: 0.09, green: 0.64, blue: 0.29)
}

private struct DoseRow: View {
    let dose: WidgetDose
    let date: String
    let compact: Bool
    let serverId: String
    let userId: String

    private var name: String {
        dose.name.isEmpty ? localizedWidgetString("widget.medication.dose") : dose.name
    }

    private var second: String {
        [doseTimeText(dose.time), dose.detail].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    private var text: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(name)
                .font(.subheadline.weight(.semibold))
                .lineLimit(compact ? 2 : 1)
                .privacySensitive()
            if !second.isEmpty {
                Text(second)
                    .font(.caption2)
                    .foregroundStyle(MedicationPalette.due)
                    .lineLimit(1)
                    .privacySensitive()
            }
        }
    }

    @ViewBuilder private var button: some View {
        if #available(iOS 17.0, *) {
            Button(intent: MarkDoseTakenIntent(
                medicationId: dose.medicationId, scheduleId: dose.scheduleId, date: date,
                serverId: serverId, userId: userId
            )) {
                Text(localizedWidgetString("widget.medication.taken"))
                    .font(.system(size: 12, weight: .semibold))
                    .lineLimit(1)
                    .foregroundStyle(Color.white)
                    .padding(.horizontal, 12)
                    .frame(height: 28)
                    .background(Capsule().fill(MedicationPalette.due))
            }
            .buttonStyle(.plain)
        }
    }

    var body: some View {
        if compact {
            VStack(alignment: .leading, spacing: 8) {
                text
                button
            }
        } else {
            HStack(spacing: 8) {
                text
                Spacer(minLength: 0)
                button
            }
        }
    }
}

struct medicationWidgetEntryView: View {
    @Environment(\.widgetFamily) private var family
    var entry: MedicationProvider.Entry

    private var message: String? {
        if entry.state == "off" { return localizedWidgetString("widget.tracker.off") }
        guard let doses = entry.doses else { return localizedWidgetString("widget.tracker.open_app") }
        if doses.isEmpty { return localizedWidgetString("widget.medication.none") }
        if entry.due.isEmpty { return localizedWidgetString("widget.medication.done") }
        return nil
    }

    /// What the Lock Screen says: a count, never a name.
    private var summary: String {
        message ?? String(format: localizedWidgetString("widget.medication.due"), localizedNumberString(Double(entry.due.count)))
    }

    private var statusText: String? {
        switch entry.status {
        case "sign_in": return localizedWidgetString("widget.medication.status.sign_in")
        case "expired": return localizedWidgetString("widget.medication.status.expired")
        case "unreachable": return localizedWidgetString("widget.medication.status.unreachable")
        case "failed": return localizedWidgetString("widget.medication.status.failed")
        default: return nil
        }
    }

    var body: some View {
        Group {
            switch family {
            case .accessoryCircular:
                ZStack {
                    AccessoryWidgetBackground()
                    VStack(spacing: 0) {
                        Image(systemName: "pills.fill")
                        if entry.state == "on" && entry.doses != nil {
                            Text(localizedNumberString(Double(entry.due.count))).font(.headline)
                        }
                    }
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(summary)
            case .accessoryRectangular:
                VStack(alignment: .leading, spacing: 2) {
                    Label(localizedWidgetString("widget.medication.title"), systemImage: "pills.fill")
                        .font(.headline)
                    Text(summary).font(.body).minimumScaleFactor(0.7)
                }
            case .accessoryInline:
                Label(summary, systemImage: "pills.fill")
            default:
                home
            }
        }
        .widgetURL(URL(string: "sparkyfitnessmobile://medications"))
    }

    private var home: some View {
        let date = snapshotDateFormatter.string(from: entry.date)
        let small = family == .systemSmall
        let allTaken = entry.state == "on" && entry.doses?.isEmpty == false && entry.due.isEmpty
        let accent = allTaken ? MedicationPalette.done : MedicationPalette.due
        return VStack(alignment: .leading, spacing: 8) {
            Label(localizedWidgetString("widget.medication.title"), systemImage: "pills.fill")
                .font(.caption.weight(.semibold))
                .foregroundStyle(accent)
                .lineLimit(1)
            if let statusText {
                Text(statusText).font(.caption2).foregroundStyle(.orange).lineLimit(2)
            }
            if let message {
                Text(message).font(.subheadline)
                    .foregroundStyle(allTaken ? MedicationPalette.done : Color.primary)
            } else {
                ForEach(Array(entry.due.prefix(small ? 1 : 3).enumerated()), id: \.offset) { _, dose in
                    DoseRow(
                        dose: dose, date: date, compact: small,
                        serverId: entry.serverId, userId: entry.userId
                    )
                }
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct medicationWidget: Widget {
    let kind: String = "medicationWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: MedicationProvider()) { entry in
            medicationWidgetEntryView(entry: entry)
                .containerBackground(.fill.tertiary, for: .widget)
        }
        .configurationDisplayName("widget.medication.name")
        .description("widget.medication.description")
        .supportedFamilies([
            .systemSmall, .systemMedium,
            .accessoryCircular, .accessoryRectangular, .accessoryInline,
        ])
    }
}
