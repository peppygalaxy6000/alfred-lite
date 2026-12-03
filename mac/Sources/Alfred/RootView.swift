import SwiftUI

/// Where the panel sits inside its (larger, see-through) window, so SwiftUI and the glass behind it agree.
enum PanelLayout: Equatable { case today, board }

enum PanelGeometry {
    static let compact = CGSize(width: 640, height: 318)
    static let expanded = CGSize(width: 1040, height: 620)
    /// Corner radius.
    static let cut: CGFloat = 20
    /// Space between the menu bar and the panel when it hangs under the bow tie.
    static let gap: CGFloat = 7

    /// The size each view starts at; drag the panel's edges to change it.
    static func size(_ layout: PanelLayout) -> CGSize {
        switch layout {
        case .today: return compact
        case .board: return expanded
        }
    }

    static func minimum(_ layout: PanelLayout) -> CGSize {
        switch layout {
        case .today: return CGSize(width: 500, height: 250)
        case .board: return CGSize(width: 780, height: 440)
        }
    }
}

final class PanelState: ObservableObject {
    @Published var open = false
}

/// Empty space that drags the whole panel when pulled.
struct WindowDragArea: NSViewRepresentable {
    final class Handle: NSView {
        override var mouseDownCanMoveWindow: Bool { true }
        override func mouseDown(with event: NSEvent) { window?.performDrag(with: event) }
    }

    func makeNSView(context: Context) -> Handle { Handle() }
    func updateNSView(_ view: Handle, context: Context) {}
}

/// The panel's outline: a rounded rectangle.
struct PanelShape: InsettableShape {
    var radius: CGFloat = PanelGeometry.cut
    var inset: CGFloat = 0

    func path(in rect: CGRect) -> Path {
        Path(roundedRect: rect.insetBy(dx: inset, dy: inset), cornerRadius: max(radius - inset, 0), style: .continuous)
    }

    func inset(by amount: CGFloat) -> PanelShape { PanelShape(radius: radius, inset: inset + amount) }
}

/// Fills the panel's window, whatever size it has been dragged to.
struct PanelCanvas: View {
    @EnvironmentObject var store: BoardStore
    @EnvironmentObject var ui: PanelState

    var body: some View {
        RootView()
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            // Anywhere that isn't a control moves the panel.
            .background(WindowDragArea())
            .background(PanelShape().fill(Color.black.opacity(0.36)))
            .clipShape(PanelShape())
            .overlay(PanelShape().strokeBorder(Color.white.opacity(0.16), lineWidth: 1))
            .scaleEffect(ui.open ? 1 : 0.97, anchor: .top)
            .opacity(ui.open ? 1 : 0)
            .animation(Theme.morph, value: store.layout)
            .animation(Theme.morph, value: ui.open)
            .preferredColorScheme(.dark)
    }
}

/// A wide bubble for today that opens into the full board.
struct RootView: View {
    @EnvironmentObject var store: BoardStore

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Header()
            if store.needsSetup {
                SetupNeeded()
            } else if store.expanded {
                ZStack(alignment: .topLeading) {
                    switch store.tab {
                    case .today: TodayTab().transition(.frost)
                    case .outreach: OutreachView().transition(.frost)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            } else {
                CompactBoard()
            }
        }
        .padding(.horizontal, 24)
        .padding(.top, 18)
        .padding(.bottom, 20)
    }
}

/// Shown until `/setup` has written the config file.
private struct SetupNeeded: View {
    @EnvironmentObject var store: BoardStore
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Not set up yet").font(.system(size: 15, weight: .medium, design: .serif)).foregroundStyle(Theme.text)
            Text(AlfredAPI.setupHint).font(Theme.body).foregroundStyle(Theme.secondary)
            Text("It writes \(AppConfig.file.path) with your worker's address and token.")
                .font(Theme.meta).foregroundStyle(Theme.faint).textSelection(.enabled)
            SmallButton(title: "Check again", primary: true) { Task { await store.refresh() } }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(.horizontal, TodoRow.inset)
    }
}

struct Hairline: View {
    var vertical = false
    var body: some View {
        Rectangle().fill(Theme.hairline).frame(width: vertical ? 1 : nil, height: vertical ? nil : 1)
    }
}

private struct Header: View {
    @EnvironmentObject var store: BoardStore
    @EnvironmentObject var notes: NotificationStore

    var body: some View {
        HStack(spacing: 8) {
            Mark().fill(Theme.text).frame(width: 19, height: 19)
            if store.lastDone != nil {
                Button("Undo") { store.undoComplete() }
                    .buttonStyle(.plain)
                    .font(Theme.meta)
                    .foregroundStyle(Theme.accentBright)
                    .padding(.leading, 6)
                    .transition(.opacity)
            }
            Spacer()
            if store.expanded && !store.needsSetup {
                TabBar()
                Spacer()
            }
            if let error = store.error {
                Image(systemName: "wifi.slash").font(.system(size: 10)).foregroundStyle(Theme.secondary).help(error)
            }
            if !store.expanded {
                IconButton(symbol: "paperplane", help: notes.unread > 0 ? "\(notes.unread) new in Outreach" : "Outreach") { store.open(.outreach) }
                    .overlay(alignment: .topTrailing) {
                        if notes.unread > 0 { Circle().fill(Theme.accentBright).frame(width: 7, height: 7).offset(x: 1, y: 2) }
                    }
            }
            IconButton(symbol: store.expanded ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right",
                       help: store.expanded ? "Back to today" : "Everything") { store.expanded.toggle() }
        }
    }
}

struct SectionTitle: View {
    let title: String
    let count: Int
    var body: some View {
        HStack(spacing: 6) {
            Text(title).font(Theme.title).foregroundStyle(Theme.secondary)
            if count > 0 { Text("\(count)").font(Theme.meta).foregroundStyle(Theme.faint) }
            Spacer()
        }
        .padding(.horizontal, TodoRow.inset)
    }
}

/// Half to-do, half today's schedule.
private struct CompactBoard: View {
    @EnvironmentObject var store: BoardStore
    /// The to-do's share of the width; the schedule gets the rest.
    @AppStorage("compactSplit") private var split = 0.5

    var body: some View {
        let today = store.board.list(.today)
        GeometryReader { area in
            let width = max(1, area.size.width - 12)
            HStack(alignment: .top, spacing: 0) {
                VStack(alignment: .leading, spacing: 6) {
                    Button { store.expanded = true } label: {
                        SectionTitle(title: "To do", count: today.count).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .help("Everything")
                    Scroller(focus: store.editing) {
                        VStack(spacing: 0) {
                            ForEach(today) { TodoRow(todo: $0) }
                            if today.isEmpty {
                                Text("Nothing for today.").font(Theme.body).foregroundStyle(Theme.faint)
                                    .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, TodoRow.inset).frame(height: TodoRow.height)
                            }
                        }
                    }
                    .frame(maxHeight: .infinity)
                    AddRow(bucket: .today)
                }
                .frame(width: width * split, alignment: .top)
                .frame(maxHeight: .infinity, alignment: .top)
                RowDivider(sideways: true) { moved, start in
                    split = min(0.8, max(0.2, start + Double(moved / width)))
                } began: { split }
                TodaySchedule().frame(width: width * (1 - split))
            }
        }
        .frame(maxHeight: .infinity)
    }
}
