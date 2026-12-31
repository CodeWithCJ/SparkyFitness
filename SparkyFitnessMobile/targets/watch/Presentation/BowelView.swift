import SwiftUI
import WatchKit

/// The Bowel page: one tap per Bristol type. The phone owns the write, and the
/// system keeps the message until the phone takes it.
struct BowelView: View {
    @EnvironmentObject private var session: WatchSessionManager

    @State private var sentType: Int?
    @State private var clearTask: Task<Void, Never>?

    private let columns = Array(repeating: GridItem(.flexible(), spacing: 4), count: 4)

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVGrid(columns: columns, spacing: 4) {
                    ForEach(1...7, id: \.self) { type in
                        Button {
                            send(type)
                        } label: {
                            Text(verbatim: type.formatted())
                                .font(.title3.weight(.semibold))
                                .frame(maxWidth: .infinity, minHeight: 36)
                        }
                        .buttonStyle(.plain)
                        .background(Color.brown.opacity(0.35), in: RoundedRectangle(cornerRadius: 10))
                        // One tap, then a pause: a double tap must not log twice.
                        .disabled(sentType != nil)
                        .accessibilityLabel(String(localized: "watch.bowel.type", defaultValue: "Type \(type)"))
                    }
                }
                if let sentType {
                    Label(
                        String(localized: "watch.bowel.sent", defaultValue: "Type \(sentType) sent"),
                        systemImage: "checkmark.circle.fill"
                    )
                    .font(.caption)
                    .foregroundStyle(.green)
                }
            }
            .navigationTitle(String(localized: "watch.bowel.title", defaultValue: "Bowel"))
        }
        .onDisappear {
            clearTask?.cancel()
            sentType = nil
        }
    }

    private func send(_ type: Int) {
        session.sendBowelLog(bristolType: type)
        WKInterfaceDevice.current().play(.success)
        sentType = type
        clearTask?.cancel()
        clearTask = Task { @MainActor in
            try? await Task.sleep(for: .seconds(2))
            if !Task.isCancelled { sentType = nil }
        }
    }
}
