import SwiftUI

/// The compact view's right half: today's calendar, in time order, with what's due today under it.
struct TodaySchedule: View {
    @EnvironmentObject var store: BoardStore
    @EnvironmentObject var calendar: CalendarSource
    @EnvironmentObject var ui: PanelState

    private static let clock: DateFormatter = { let f = DateFormatter(); f.dateFormat = "h:mm a"; return f }()

    var body: some View {
        let key = store.board.today
        let events = calendar.on(key).sorted { ($0.allDay ? 0 : 1, $0.start) < ($1.allDay ? 0 : 1, $1.start) }
        VStack(alignment: .leading, spacing: 6) {
            Button { store.expanded = true } label: {
                SectionTitle(title: "Schedule for today", count: events.count).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help("The week")
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 2) {
                    ForEach(events) { row($0) }
                    if events.isEmpty {
                        Text(calendar.problem == nil ? "Nothing scheduled." : "Calendar couldn't load.")
                            .font(Theme.body).foregroundStyle(Theme.faint).help(calendar.problem ?? "")
                            .padding(.horizontal, TodoRow.inset).frame(height: TodoRow.height)
                    }
                }
            }
            .frame(maxHeight: .infinity)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .onAppear(perform: load)
        .onChange(of: ui.open) { _, open in if open { load() } }
    }

    private func load() {
        let key = store.board.today.isEmpty ? CalendarSource.ymd.string(from: Date()) : store.board.today
        calendar.load(from: key, to: key)
    }

    private func row(_ e: CalendarSource.Event) -> some View {
        let start = ISO8601DateFormatter.flexible.date(from: e.start)
        let end = ISO8601DateFormatter.flexible.date(from: e.end)
        let lead = e.allDay ? "All day" : start.map { Self.clock.string(from: $0) } ?? ""
        let past = !e.allDay && (end.map { $0 < Date() } ?? false)
        return line(tint: e.tint, lead: lead, title: e.title, past: past,
                    help: [e.title, e.location, e.calendar].compactMap { $0 }.joined(separator: "\n"), link: e.link)
    }

    private func line(tint: Color, lead: String, title: String, past: Bool, help: String, link: String?) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            RoundedRectangle(cornerRadius: 1.5).fill(tint).frame(width: 3, height: 11)
            Text(lead).font(.system(size: 11, design: .monospaced)).foregroundStyle(Theme.secondary).frame(width: 64, alignment: .leading)
            Text(title).font(Theme.body).foregroundStyle(Theme.text.opacity(0.9)).lineLimit(1)
            Spacer(minLength: 0)
        }
        .opacity(past ? 0.45 : 1)
        .padding(.horizontal, TodoRow.inset)
        .frame(height: TodoRow.height)
        .contentShape(Rectangle())
        .help(help)
        .onTapGesture { if let url = link.flatMap(URL.init(string:)) { NSWorkspace.shared.open(url) } }
    }
}
