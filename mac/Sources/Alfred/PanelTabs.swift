import SwiftUI

/// The parts of the full panel.
enum PanelTab: String, CaseIterable, Identifiable {
    case today = "Today", outreach = "Outreach"
    var id: String { rawValue }
    var symbol: String {
        switch self {
        case .today: return "calendar"
        case .outreach: return "paperplane"
        }
    }
}

/// A scroll area that moves just enough to show a row that opened up.
struct Scroller<Content: View>: View {
    var axis: Axis.Set = .vertical
    /// The row (by its id) that just opened up.
    var focus: Int? = nil
    @ViewBuilder let content: () -> Content
    var body: some View {
        ScrollViewReader { proxy in
            ScrollView(axis, showsIndicators: false) { content() }
                .onChange(of: focus) { _, id in
                    guard let id else { return }
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) { withAnimation(Theme.grow) { proxy.scrollTo(id) } }
                }
        }
    }
}

/// The tab switch in the header: quiet text, the open one in green on a soft pill.
struct TabBar: View {
    @EnvironmentObject var store: BoardStore
    @EnvironmentObject var notes: NotificationStore
    @Namespace private var pill
    var body: some View {
        HStack(spacing: 2) {
            ForEach(PanelTab.allCases) { tab in
                let on = store.tab == tab
                Button { withAnimation(Theme.glide) { store.tab = tab } } label: {
                    HStack(spacing: 6) {
                        Image(systemName: tab.symbol).font(.system(size: 10, weight: .medium))
                        Text(tab.rawValue).font(.system(size: 12, weight: on ? .semibold : .regular))
                        if tab == .outreach && notes.unread > 0 { CountBadge(count: notes.unread) }
                    }
                    .foregroundStyle(on ? Theme.accentBright : Theme.secondary)
                    .padding(.horizontal, 12).padding(.vertical, 5)
                    .background { if on { GlassPill().matchedGeometryEffect(id: "pill", in: pill) } }
                    .contentShape(Capsule())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(3)
        .background(Capsule().fill(Color.white.opacity(0.045)))
        .fixedSize()
        .overlay(Capsule().strokeBorder(Theme.hairline, lineWidth: 1))
    }
}

/// A section heading: the title, a quiet count, and room for an action on the right.
struct PaneTitle<Trailing: View>: View {
    let title: String
    var count: Int? = nil
    @ViewBuilder var trailing: () -> Trailing
    var body: some View {
        HStack(spacing: 6) {
            Text(title).font(Theme.title).foregroundStyle(Theme.secondary)
            if let count, count > 0 { Text("\(count)").font(Theme.meta).foregroundStyle(Theme.faint) }
            Spacer(minLength: 4)
            trailing()
        }
        .padding(.horizontal, TodoRow.inset)
    }
}

extension PaneTitle where Trailing == EmptyView {
    init(title: String, count: Int? = nil) {
        self.init(title: title, count: count) { EmptyView() }
    }
}

/// A soft panel holding one area of a tab.
struct Pane<Content: View>: View {
    var padding: CGFloat = 10
    @ViewBuilder let content: () -> Content
    var body: some View {
        content()
            .padding(padding)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.white.opacity(0.045)))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.hairline, lineWidth: 1))
    }
}

/// The small green number for something new.
struct CountBadge: View {
    let count: Int
    var body: some View {
        Text("\(count)").font(.system(size: 9.5, weight: .bold)).monospacedDigit().foregroundStyle(.black.opacity(0.85))
            .padding(.horizontal, 5).frame(minWidth: 16, minHeight: 16)
            .background(Capsule().fill(Theme.accentBright))
            .transition(.scale.combined(with: .opacity))
    }
}
