import SwiftUI

/// Your Google Calendar through Alfred's server.
@MainActor
final class CalendarSource: ObservableObject {
    struct Event: Decodable, Identifiable, Equatable {
        let id: String
        let calendar: String
        let title: String
        let start: String
        let end: String
        let allDay: Bool
        let location: String?
        let link: String?
        let color: String?

        var day: String { String(start.prefix(10)) }
        var time: String? {
            guard !allDay, let date = ISO8601DateFormatter.flexible.date(from: start) else { return nil }
            return CalendarSource.clock.string(from: date)
        }
        var tint: Color { Color(hex: color) ?? Theme.accent }
    }

    @Published private(set) var events: [Event] = []
    @Published private(set) var problem: String?
    private(set) var range: (String, String)?

    static let ymd: DateFormatter = { let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; return f }()
    static let clock: DateFormatter = { let f = DateFormatter(); f.dateFormat = "h:mm"; return f }()

    func load(from: String, to: String) {
        range = (from, to)
        Task {
            struct Reply: Decodable { let events: [Event] }
            do {
                let data = try await AlfredAPI.call(["action": "calendar_events", "from": from, "to": to], timeout: 30)
                let fresh = try JSONDecoder().decode(Reply.self, from: data).events
                if fresh != events { withAnimation(Theme.spring) { events = fresh } }
                problem = nil
            } catch {
                problem = error.localizedDescription
            }
        }
    }

    func reload() { if let range { load(from: range.0, to: range.1) } }

    func add(title: String, date: String, start: String?, end: String?, notes: String?) async -> String? {
        var body: [String: Any] = ["action": "calendar_add", "title": title, "date": date]
        if let start { body["start"] = start }
        if let end { body["end"] = end }
        if let notes, !notes.isEmpty { body["notes"] = notes }
        do {
            try await AlfredAPI.call(body, timeout: 30)
            reload()
            return nil
        } catch {
            return error.localizedDescription
        }
    }

    func on(_ day: String) -> [Event] { events.filter { $0.day == day } }
}

extension ISO8601DateFormatter {
    static let flexible: ISO8601DateFormatter = { let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime]; return f }()
}

extension Color {
    init?(hex: String?) {
        guard let hex, hex.hasPrefix("#"), hex.count == 7, let v = Int(hex.dropFirst(), radix: 16) else { return nil }
        self.init(red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255, blue: Double(v & 0xFF) / 255)
    }
}

/// Soft and bounce-free, so the days slide rather than snap.
private let growSpring = Theme.grow

/// Splits `total` across `count` slots with the open one at `grown`, centred on where it was (clamped to the edges);
/// the slots on each side shrink evenly to make room.
private func pushAside(count: Int, total: CGFloat, spacing: CGFloat, open: Int?, grown: CGFloat, minimum: CGFloat) -> [CGFloat] {
    let avail = max(0, total - spacing * CGFloat(count - 1))
    let base = avail / CGFloat(count)
    guard let i = open, count > 1 else { return Array(repeating: base, count: count) }
    let left = CGFloat(i), right = CGFloat(count - 1 - i)
    let size = max(base, min(grown, avail - minimum * (left + right)))
    let rest = avail - size
    let before = min(max(base * (left + 0.5) - size / 2, minimum * left), rest - minimum * right)
    return (0..<count).map { $0 == i ? size : $0 < i ? before / left : (rest - before) / right }
}

/// The calendar on the Today tab: the week ahead, or the whole month. Hover a day and press + to add an event.
struct CalendarPanel: View {
    /// Its height with no day open; an open day makes the whole calendar taller and pushes the to-do down.
    var base: CGFloat = 200
    @EnvironmentObject var store: BoardStore
    @EnvironmentObject var calendar: CalendarSource
    @AppStorage("calendarMonth") private var month = false
    @State private var shownMonth = Calendar.current.date(from: Calendar.current.dateComponents([.year, .month], from: Date())) ?? Date()
    @State private var adding: String?
    /// The day whose rectangle is opened up, if any.
    @State private var open: String?

    private var weekDays: [Date] {
        let start = Calendar.current.startOfDay(for: Date())
        return (0..<7).compactMap { Calendar.current.date(byAdding: .day, value: $0, to: start) }
    }

    /// Six rows of weeks (Monday first) covering the shown month.
    private var monthDays: [Date] {
        let cal = Calendar.current
        let weekday = (cal.component(.weekday, from: shownMonth) + 5) % 7 // Monday = 0
        guard let first = cal.date(byAdding: .day, value: -weekday, to: shownMonth) else { return [] }
        return (0..<42).compactMap { cal.date(byAdding: .day, value: $0, to: first) }
    }

    /// How much taller the week gets while a day is open (less when it's already tall, so the panel never overflows).
    /// The month grows its own row and column inside its height instead.
    private var lift: CGFloat { open == nil || month ? 0 : min(130, max(0, 440 - base)) }

    private var title: String {
        let f = DateFormatter()
        f.dateFormat = "MMMM yyyy"
        return month ? f.string(from: shownMonth) : "This week"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text(title).font(.system(size: 15, weight: .medium, design: .serif)).foregroundStyle(Theme.text)
                if month {
                    IconButton(symbol: "chevron.left", help: "Previous month") { step(-1) }
                    IconButton(symbol: "chevron.right", help: "Next month") { step(1) }
                }
                if let problem = calendar.problem {
                    Text(problem.contains("Calendar access") ? "Google Calendar isn't connected yet" : "Calendar couldn't load")
                        .font(Theme.meta).foregroundStyle(Color.orange.opacity(0.85)).help(problem)
                }
                Spacer()
                HStack(spacing: 2) {
                    ForEach([false, true], id: \.self) { m in
                        Button { withAnimation(Theme.spring) { month = m; reload() } } label: {
                            Text(m ? "Month" : "Week").font(.system(size: 11.5, weight: month == m ? .semibold : .regular))
                                .foregroundStyle(month == m ? Theme.accentBright : Theme.secondary)
                                .padding(.horizontal, 10).padding(.vertical, 3)
                                .background(Capsule().fill(month == m ? Theme.accent.opacity(0.16) : .clear))
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(2)
                .overlay(Capsule().strokeBorder(Theme.hairline, lineWidth: 1))
            }
            .padding(.horizontal, TodoRow.inset)
            if month {
                monthGrid
            } else {
                GeometryReader { g in
                    let days = weekDays
                    let openAt = days.firstIndex { CalendarSource.ymd.string(from: $0) == open }
                    let widths = pushAside(count: 7, total: g.size.width, spacing: 6, open: openAt, grown: max(g.size.width / 7 * 2.3, 320), minimum: 44)
                    // The open day takes the extra height half above and half below the others, so it grows every way.
                    HStack(alignment: .center, spacing: 6) {
                        ForEach(Array(days.enumerated()), id: \.element) { i, day in
                            DayCell(date: day, adding: $adding, open: $open, compact: false, column: i)
                                .frame(width: widths[i], height: i == openAt ? g.size.height : max(0, g.size.height - lift))
                        }
                    }
                    .frame(width: g.size.width, height: g.size.height)
                }
            }
        }
        .frame(height: base + lift)
        .onAppear(perform: reload)
    }

    private var monthGrid: some View {
        GeometryReader { g in
            let days = monthDays
            let openAt = days.firstIndex { CalendarSource.ymd.string(from: $0) == open }
            let header: CGFloat = 14
            let rowsHeight = g.size.height - header - 4
            // The open day's column widens and its row heightens; the other columns and rows give way.
            let widths = pushAside(count: 7, total: g.size.width, spacing: 4, open: openAt.map { $0 % 7 }, grown: max(g.size.width / 7 * 2.2, 300), minimum: 34)
            let heights = pushAside(count: 6, total: rowsHeight, spacing: 4, open: openAt.map { $0 / 7 }, grown: max(rowsHeight / 6 * 2.4, 170), minimum: 26)
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 4) {
                    ForEach(Array(["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"].enumerated()), id: \.offset) { i, name in
                        Text(name).font(Theme.label).tracking(1.1).foregroundStyle(Theme.faint).lineLimit(1)
                            .padding(.leading, 8).frame(width: widths[i], height: header, alignment: .leading)
                    }
                }
                ForEach(0..<6, id: \.self) { row in
                    let week = Array(days[(row * 7)..<(row * 7 + 7)])
                    HStack(spacing: 4) {
                        ForEach(Array(week.enumerated()), id: \.element) { i, day in
                            DayCell(date: day, adding: $adding, open: $open, compact: true, column: i, row: row,
                                    outside: !Calendar.current.isDate(day, equalTo: shownMonth, toGranularity: .month))
                                .frame(width: widths[i], height: heights[row])
                        }
                    }
                }
            }
            .frame(width: g.size.width, height: g.size.height, alignment: .topLeading)
        }
    }

    private func step(_ months: Int) {
        if let next = Calendar.current.date(byAdding: .month, value: months, to: shownMonth) { shownMonth = next }
        reload()
    }

    private func reload() {
        let days = month ? monthDays : weekDays
        guard let first = days.first, let last = days.last else { return }
        calendar.load(from: CalendarSource.ymd.string(from: first), to: CalendarSource.ymd.string(from: last))
    }
}

/// One day: its events and the to-dos due. A + appears on hover.
private struct DayCell: View {
    @EnvironmentObject var store: BoardStore
    @EnvironmentObject var calendar: CalendarSource
    let date: Date
    @Binding var adding: String?
    @Binding var open: String?
    let compact: Bool
    let column: Int
    var row = 0
    var outside = false
    @State private var hovered = false
    @State private var dropping = false
    @State private var pending: DispatchWorkItem?

    private static let weekday: DateFormatter = { let f = DateFormatter(); f.dateFormat = "EEE"; return f }()

    var body: some View {
        let key = CalendarSource.ymd.string(from: date)
        let isToday = key == store.board.today
        let events = calendar.on(key)
        // To-dos show on their deadline and on the day they're planned for.
        let due = Bucket.allCases.flatMap { store.board.list($0) }.filter { $0.due_date == key || $0.plannedDay == key }
        let total = events.count + due.count
        let limit = compact ? 3 : 99
        let isOpen = open == key
        let corner: CGFloat = isOpen ? 14 : compact ? 8 : 11
        ZStack(alignment: .topLeading) {
        VStack(alignment: .leading, spacing: compact ? 2 : 3) {
            HStack(alignment: .firstTextBaseline, spacing: 5) {
                if !compact {
                    Text(Self.weekday.string(from: date).uppercased()).font(Theme.label).tracking(1.1)
                        .foregroundStyle(isToday ? Theme.accentBright : Theme.secondary)
                }
                Text("\(Calendar.current.component(.day, from: date))").font(.system(size: compact ? 12 : 15, weight: .medium)).monospacedDigit()
                    .foregroundStyle(isToday ? Theme.accentBright : Theme.text.opacity(outside ? 0.3 : 0.9))
                Spacer(minLength: 0)
                if hovered || adding == key {
                    Button { open = nil; adding = key } label: {
                        Image(systemName: "plus").font(.system(size: 10, weight: .semibold)).foregroundStyle(Theme.accentBright)
                            .frame(width: 18, height: 18).background(Circle().fill(Theme.accent.opacity(0.18)))
                    }
                    .buttonStyle(.plain)
                    .help("Add an event")
                    .popover(isPresented: Binding(get: { adding == key }, set: { if !$0 { adding = nil } }), arrowEdge: .bottom) {
                        EventForm(date: key, done: { adding = nil })
                    }
                }
            }
            .padding(.horizontal, 8).padding(.bottom, compact ? 0 : 3).frame(height: 20)
            Scroller {
                VStack(alignment: .leading, spacing: compact ? 2 : 3) {
                    let rows = entries(events: events, due: due)
                    ForEach(rows.prefix(limit)) { row in entry(row) }
                    if total > limit { Text("+\(total - limit) more").font(Theme.meta).foregroundStyle(Theme.faint).padding(.horizontal, 8) }
                    if total == 0 && !compact { Text("Free").font(Theme.meta).foregroundStyle(Theme.faint.opacity(0.7)).padding(.horizontal, 8) }
                }
            }
        }
        .padding(.vertical, compact ? 5 : 8)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .opacity(isOpen ? 0 : 1)
        .allowsHitTesting(!isOpen)
        // Rest on a day for a moment and it grows where it is into the full day, pushing the others aside.
        if isOpen {
            DayDetail(date: date, events: events, due: due) { open = nil; adding = key }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .transition(Theme.arrive)
        }
        }
        .background(RoundedRectangle(cornerRadius: corner, style: .continuous)
            .fill(isOpen ? Theme.zoomed : Color.white.opacity(isToday ? 0.075 : outside ? 0.012 : 0.035)))
        .overlay(RoundedRectangle(cornerRadius: corner, style: .continuous)
            .strokeBorder(dropping ? Theme.accentBright : isOpen ? Theme.accent.opacity(0.5) : isToday ? Theme.accent.opacity(0.45) : .clear, lineWidth: dropping ? 1.5 : 1))
        .clipShape(RoundedRectangle(cornerRadius: corner, style: .continuous))
        .contentShape(Rectangle())
        // Drop a to-do here to schedule it for this day.
        .dropDestination(for: String.self) { dropped, _ in
            guard let id = dropped.first.flatMap({ Int($0) }) else { return false }
            store.plan(id: id, on: key)
            return true
        } isTargeted: { dropping = $0 }
        .onHover { over in
            hovered = over
            hoverChanged(key: key, total: total)
        }
    }

    private func hoverChanged(key: String, total: Int) {
        pending?.cancel()
        if hovered && total > 0 && open != key {
            // Another day already open: hand over quickly so it reads as one motion, not a close then an open.
            let work = DispatchWorkItem { if adding == nil && hovered { withAnimation(growSpring) { open = key } } }
            pending = work
            DispatchQueue.main.asyncAfter(deadline: .now() + (open == nil ? 0.35 : 0.12), execute: work)
        } else if !hovered && open == key {
            let work = DispatchWorkItem { if !hovered && open == key { withAnimation(growSpring) { open = nil } } }
            pending = work
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.15, execute: work)
        }
    }

    struct Row: Identifiable {
        let id: String
        let lead: String?
        let title: String
        let tint: Color
        let help: String
        let ring: Bool
        let link: String?
        var todo: Todo? = nil
    }

    private func entries(events: [CalendarSource.Event], due: [Todo]) -> [Row] {
        events.map { Row(id: "e\($0.id)", lead: $0.time, title: $0.title, tint: $0.tint, help: [$0.title, $0.location, $0.calendar].compactMap { $0 }.joined(separator: "\n"), ring: false, link: $0.link) }
            + due.map { Row(id: "t\($0.id)", lead: nil, title: $0.name, tint: .white.opacity(0.7), help: "\($0.plannedDay == CalendarSource.ymd.string(from: date) ? "Planned" : "Due"): \($0.text)", ring: true, link: nil, todo: $0) }
    }

    private func entry(_ r: Row) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
            if let todo = r.todo {
                TickBubble(todo: todo, size: compact ? 9 : 10)
            } else if r.ring {
                Circle().strokeBorder(r.tint, lineWidth: 1.2).frame(width: 7, height: 7)
            } else {
                RoundedRectangle(cornerRadius: 1.5).fill(r.tint).frame(width: 3, height: compact ? 8 : 10)
            }
            if let lead = r.lead { Text(lead).font(.system(size: compact ? 9.5 : 10.5, design: .monospaced)).foregroundStyle(Theme.secondary) }
            Text(r.title).font(.system(size: compact ? 10.5 : 11.5)).foregroundStyle(Theme.text.opacity(0.88)).lineLimit(compact ? 1 : 2)
        }
        .padding(.horizontal, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .help(r.help)
        .onTapGesture { if let link = r.link.flatMap(URL.init(string:)) { NSWorkspace.shared.open(link) } }
    }
}

/// The little form under a day's +: what, when, notes. Goes straight onto your Google Calendar.
private struct EventForm: View {
    @EnvironmentObject var calendar: CalendarSource
    let date: String
    let done: () -> Void
    @State private var title = ""
    @State private var allDay = false
    @State private var start = Calendar.current.date(bySettingHour: 15, minute: 0, second: 0, of: Date()) ?? Date()
    @State private var end = Calendar.current.date(bySettingHour: 16, minute: 0, second: 0, of: Date()) ?? Date()
    @State private var notes = ""
    @State private var saving = false
    @State private var error: String?
    @FocusState private var focused: Bool

    private static let hm: DateFormatter = { let f = DateFormatter(); f.dateFormat = "HH:mm"; return f }()

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(DashDate.day(date)).font(Theme.title).foregroundStyle(Theme.secondary)
            TextField("Event", text: $title).textFieldStyle(.plain).font(.system(size: 14)).focused($focused)
                .padding(8).background(RoundedRectangle(cornerRadius: 8).fill(Color.white.opacity(0.06)))
                .onSubmit(save)
            Toggle("All day", isOn: $allDay).toggleStyle(.switch).controlSize(.mini).font(Theme.small)
            if !allDay {
                HStack(spacing: 8) {
                    DatePicker("", selection: $start, displayedComponents: .hourAndMinute).labelsHidden()
                        .onChange(of: start) { _, s in if end <= s { end = s.addingTimeInterval(3600) } }
                    Text("to").font(Theme.meta).foregroundStyle(Theme.faint)
                    DatePicker("", selection: $end, displayedComponents: .hourAndMinute).labelsHidden()
                }
            }
            TextField("Notes", text: $notes, axis: .vertical).textFieldStyle(.plain).font(Theme.small).lineLimit(1...4)
                .padding(8).background(RoundedRectangle(cornerRadius: 8).fill(Color.white.opacity(0.06)))
            if let error { Text(error).font(Theme.meta).foregroundStyle(Color.orange) }
            HStack {
                Spacer()
                SmallButton(title: "Cancel", action: done)
                SmallButton(title: saving ? "Adding…" : "Add to calendar", primary: true, action: save)
            }
        }
        .padding(14)
        .frame(width: 280)
        .onAppear { focused = true }
    }

    private func save() {
        let what = title.trimmingCharacters(in: .whitespaces)
        guard !what.isEmpty, !saving else { return }
        saving = true
        Task {
            error = await calendar.add(title: what, date: date, start: allDay ? nil : Self.hm.string(from: start), end: allDay ? nil : Self.hm.string(from: end), notes: notes)
            saving = false
            if error == nil { done() }
        }
    }
}

/// A to-do's ring on the calendar: click it to tick the to-do off.
private struct TickBubble: View {
    @EnvironmentObject var store: BoardStore
    let todo: Todo
    var size: CGFloat = 10
    @State private var hovered = false
    @State private var ticking = false

    var body: some View {
        ZStack {
            Circle().strokeBorder(Theme.accentBright.opacity(hovered || ticking ? 1 : Theme.glow(todo.importance)), lineWidth: 1.3)
            if ticking {
                Circle().fill(Theme.accentBright).padding(size * 0.22)
            } else if hovered {
                Image(systemName: "checkmark").font(.system(size: size * 0.55, weight: .bold)).foregroundStyle(Theme.accentBright)
            }
        }
        .frame(width: size, height: size)
        // A bigger target than the ring itself.
        .padding(4)
        .contentShape(Rectangle())
        .padding(-4)
        .onHover { hovered = $0 }
        .onTapGesture {
            guard !ticking else { return }
            withAnimation(.easeOut(duration: 0.15)) { ticking = true }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.28) { withAnimation(Theme.spring) { store.complete(todo) } }
        }
        .help("Done")
    }
}

/// A day opened up: every event with its times and place, and what's due, in full.
private struct DayDetail: View {
    let date: Date
    let events: [CalendarSource.Event]
    let due: [Todo]
    let add: () -> Void

    private static let title: DateFormatter = { let f = DateFormatter(); f.dateFormat = "EEEE, MMMM d"; return f }()
    private static let clock: DateFormatter = { let f = DateFormatter(); f.dateFormat = "h:mm a"; return f }()

    private func span(_ e: CalendarSource.Event) -> String {
        guard !e.allDay, let s = ISO8601DateFormatter.flexible.date(from: e.start) else { return "All day" }
        let end = ISO8601DateFormatter.flexible.date(from: e.end).map { "–" + Self.clock.string(from: $0) } ?? ""
        return Self.clock.string(from: s) + end
    }

    private func length(_ e: CalendarSource.Event) -> String? {
        guard !e.allDay, let s = ISO8601DateFormatter.flexible.date(from: e.start), let end = ISO8601DateFormatter.flexible.date(from: e.end) else { return nil }
        let m = Int(end.timeIntervalSince(s) / 60)
        return m < 60 ? "\(m) min" : m % 60 == 0 ? "\(m / 60) h" : "\(m / 60) h \(m % 60)"
    }

    private var summary: String {
        [events.isEmpty ? nil : "\(events.count) event\(events.count == 1 ? "" : "s")",
         due.isEmpty ? nil : "\(due.count) due"].compactMap { $0 }.joined(separator: " · ")
    }

    var body: some View {
        Scroller { content.padding(16).frame(maxWidth: .infinity, alignment: .leading) }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(Self.title.string(from: date)).font(.system(size: 15, weight: .medium, design: .serif)).foregroundStyle(Theme.text)
                    if !summary.isEmpty { Text(summary).font(Theme.meta).foregroundStyle(Theme.faint) }
                }
                Spacer()
                IconButton(symbol: "plus", help: "Add an event", action: add)
            }
            if !events.isEmpty {
                section("Calendar") {
                    ForEach(events) { e in
                        HStack(alignment: .top, spacing: 8) {
                            RoundedRectangle(cornerRadius: 1.5).fill(e.tint).frame(width: 3).frame(minHeight: 30)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(e.title).font(.system(size: 13, weight: .medium)).foregroundStyle(Theme.text).fixedSize(horizontal: false, vertical: true)
                                Text([span(e), length(e)].compactMap { $0 }.joined(separator: " · "))
                                    .font(.system(size: 11.5, design: .monospaced)).foregroundStyle(Theme.secondary)
                                if let place = e.location, !place.isEmpty {
                                    Label(place, systemImage: "mappin").font(Theme.meta).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
                                }
                                Text(e.calendar).font(Theme.meta).foregroundStyle(Theme.faint)
                                if e.link != nil { Text("Open in Google Calendar").font(Theme.meta).foregroundStyle(Theme.accentBright) }
                            }
                        }
                        .contentShape(Rectangle())
                        .onTapGesture { if let link = e.link.flatMap(URL.init(string:)) { NSWorkspace.shared.open(link) } }
                    }
                }
            }
            if !due.isEmpty {
                section("To do") {
                    ForEach(due) { t in
                        HStack(alignment: .top, spacing: 8) {
                            TickBubble(todo: t, size: 12).padding(.top, 2)
                            Text(t.text).font(.system(size: 12.5)).foregroundStyle(Theme.text.opacity(0.88)).fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
            }
        }
    }

    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Label9(text: title)
            content()
        }
    }
}
