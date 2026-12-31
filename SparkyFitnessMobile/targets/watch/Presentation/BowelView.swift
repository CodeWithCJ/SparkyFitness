import SwiftUI

/// The Bowel page: swipe up or down (or turn the Digital Crown) through the
/// seven Bristol types and tap one to log it. The phone owns the write, and the
/// system keeps the message until the phone takes it. Swiping sideways stays
/// with the app's own pages.
struct BowelView: View {
    @EnvironmentObject private var session: WatchSessionManager

    @State private var sentType: Int?
    @State private var clearTask: Task<Void, Never>?

    var body: some View {
        NavigationStack {
            ScrollView(.vertical) {
                LazyVStack(spacing: 0) {
                    ForEach(1...7, id: \.self) { type in
                        page(type)
                            .containerRelativeFrame(.vertical)
                    }
                }
                .scrollTargetLayout()
            }
            .scrollTargetBehavior(.viewAligned)
            .navigationTitle(String(localized: "watch.bowel.title", defaultValue: "Bowel"))
        }
        .onDisappear {
            clearTask?.cancel()
            sentType = nil
        }
    }

    private func page(_ type: Int) -> some View {
        Button {
            send(type)
        } label: {
            VStack(spacing: 4) {
                Image("bristol_\(type)")
                    .resizable()
                    .scaledToFit()
                    .padding(6)
                    // The outlines are dark brown, so they need a light ground.
                    .background(
                        Color(red: 0.96, green: 0.93, blue: 0.88),
                        in: RoundedRectangle(cornerRadius: 14)
                    )
                if sentType == type {
                    Label(
                        String(localized: "watch.bowel.sent", defaultValue: "Type \(type) sent"),
                        systemImage: "checkmark.circle.fill"
                    )
                    .font(.caption)
                    .foregroundStyle(.green)
                } else {
                    Text(name(type))
                        .font(.caption.weight(.semibold))
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                }
            }
            .padding(.horizontal, 8)
        }
        .buttonStyle(.plain)
        // One tap, then a pause: a double tap must not log twice.
        .disabled(sentType != nil)
        .accessibilityLabel(String(localized: "watch.bowel.type", defaultValue: "Type \(type)") + ", " + name(type))
    }

    private func name(_ type: Int) -> String {
        switch type {
        case 1: return String(localized: "watch.bowel.name.1", defaultValue: "Hard lumps")
        case 2: return String(localized: "watch.bowel.name.2", defaultValue: "Lumpy")
        case 3: return String(localized: "watch.bowel.name.3", defaultValue: "Cracked")
        case 4: return String(localized: "watch.bowel.name.4", defaultValue: "Smooth and soft")
        case 5: return String(localized: "watch.bowel.name.5", defaultValue: "Soft blobs")
        case 6: return String(localized: "watch.bowel.name.6", defaultValue: "Mushy")
        default: return String(localized: "watch.bowel.name.7", defaultValue: "Watery")
        }
    }

    private func send(_ type: Int) {
        session.sendBowelLog(bristolType: type)
        Haptics.saved()
        sentType = type
        clearTask?.cancel()
        clearTask = Task { @MainActor in
            try? await Task.sleep(for: .seconds(2))
            if !Task.isCancelled { sentType = nil }
        }
    }
}
