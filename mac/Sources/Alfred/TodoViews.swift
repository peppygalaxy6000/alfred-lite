import SwiftUI

private let areas = ["work", "school", "personal", "health"]

/// One line to read at a glance; click it for the whole thing.
struct TodoRow: View {
    @EnvironmentObject var store: BoardStore
    let todo: Todo
    var showArea = false
    @State private var hovered = false
    @State private var ticking = false
    /// One to-do is open for editing at a time.
    private var opened: Bool { store.editing == todo.id }

    static let inset: CGFloat = 8
    static let height: CGFloat = 32

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: opened ? 14 : 8, style: .continuous)
        // Click a to-do and it grows where it is into the whole thing, the way a day does on the calendar.
        ZStack(alignment: .topLeading) {
            if opened {
                TodoDetail(todo: todo, ticking: ticking, tick: tick) { withAnimation(Theme.grow) { store.editing = nil } }
                    .transition(Theme.arrive)
            } else {
                line.transition(.opacity.animation(.easeOut(duration: 0.1)))
            }
        }
        .padding(.horizontal, Self.inset)
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .background(shape.fill(opened ? Theme.zoomed : Color.white.opacity(hovered ? 0.07 : 0)))
        .overlay(shape.strokeBorder(opened ? Theme.accent.opacity(0.5) : .clear, lineWidth: 1))
        .clipShape(shape)
        .padding(.vertical, opened ? 4 : 0)
        .contentShape(Rectangle())
        .onTapGesture { if !opened { withAnimation(Theme.grow) { store.editing = todo.id } } }
        .onHover { hovered = $0 }
        .id(todo.id)
        // Drag it to another column or onto a calendar day.
        .draggable("\(todo.id)")
        .contextMenu {
            ForEach(Bucket.allCases.filter { $0 != todo.bucket }) { bucket in
                Button("Move to \(bucket.title.lowercased())") { store.move(todo, to: bucket) }
            }
            Menu("Schedule for") {
                ForEach(0..<14, id: \.self) { ahead in
                    let day = DayText.ahead(ahead, from: store.board.today)
                    Button(DayText.long(day, today: store.board.today)) { store.plan(todo, on: day) }
                }
            }
            Divider()
            Menu("Area") {
                ForEach(areas, id: \.self) { area in Button(area.capitalized) { store.setArea(todo, area) } }
            }
            Divider()
            Button("Delete", role: .destructive) { store.delete(todo) }
        }
    }

    private var line: some View {
        HStack(spacing: 10) {
            // The ring is both the tick and the importance: brighter green matters sooner.
            Button(action: tick) {
                ZStack {
                    Circle().strokeBorder(Theme.accentBright.opacity(hovered ? 1 : Theme.glow(todo.importance)), lineWidth: 1.5)
                    if ticking { Circle().fill(Theme.accentBright).padding(3.5) }
                }
                .frame(width: 15, height: 15)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help("Done")

            Text(todo.name)
                .font(.system(size: 13, weight: todo.importance >= 5 ? .medium : .regular))
                .foregroundStyle(Color.white.opacity(Theme.ink(todo.importance)))
                .strikethrough(ticking)
                .lineLimit(1)
                .truncationMode(.tail)
                .frame(maxWidth: .infinity, alignment: .leading)
            if hovered {
                HStack(spacing: 0) {
                    IconButton(symbol: "chevron.up", help: "More important") { store.bump(todo, by: 1) }
                    IconButton(symbol: "chevron.down", help: "Less important") { store.bump(todo, by: -1) }
                    IconButton(symbol: "trash", help: "Delete") { store.delete(todo) }
                }
            } else if let due = DayText.short(todo.due_date, today: store.board.today) {
                Text(due).font(Theme.meta).foregroundStyle(Theme.faint).lineLimit(1).fixedSize()
            } else if let day = DayText.short(todo.plannedDay, today: store.board.today) {
                Text(day).font(Theme.meta).foregroundStyle(Theme.faint).lineLimit(1).fixedSize()
            }
        }
        .frame(height: Self.height)
    }

    private func tick() {
        withAnimation(.easeOut(duration: 0.15)) { ticking = true }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.28) { store.complete(todo) }
    }
}

/// A to-do zoomed in: the whole name, everything written about it, where it sits, and the fields to change it.
private struct TodoDetail: View {
    @EnvironmentObject var store: BoardStore
    let todo: Todo
    let ticking: Bool
    let tick: () -> Void
    let close: () -> Void

    /// Where it sits, as small tags: the day, the deadline, the area, where it came from.
    private var facts: [(text: String, warm: Bool)] {
        let today = store.board.today
        // "today" and "tomorrow" read as words mid-sentence; a date keeps its capitals.
        let day = { (d: String) -> String in let t = DayText.long(d, today: today); return t.contains(" ") ? t : t.lowercased() }
        let planned = todo.plannedDay.map { "For \(day($0))" }
        let late = todo.due_date.map { $0 <= DayText.ahead(1, from: today) } ?? false
        let due = todo.due_date.map { "Due \(day($0))" }
        let from: String? = ["reminders": "From Siri"][todo.source ?? ""]
        return [(planned ?? todo.bucket.title, false)] + (due.map { [($0, late)] } ?? []) + [todo.area.capitalized, from].compactMap { $0 }.map { ($0, false) }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 10) {
                Button(action: tick) {
                    ZStack {
                        Circle().strokeBorder(Theme.accentBright, lineWidth: 1.5)
                        if ticking { Circle().fill(Theme.accentBright).padding(4) }
                    }
                    .frame(width: 17, height: 17)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help("Done")
                .padding(.top, 2)
                VStack(alignment: .leading, spacing: 3) {
                    Text(todo.name).font(.system(size: 15, weight: .medium, design: .serif)).foregroundStyle(Theme.text)
                        .strikethrough(ticking).fixedSize(horizontal: false, vertical: true)
                    FlowLayout(spacing: 5) {
                        ForEach(Array(facts.enumerated()), id: \.offset) { _, fact in
                            Text(fact.text).font(.system(size: 10.5, weight: .medium)).foregroundStyle(fact.warm ? Color.orange : Theme.secondary)
                                .padding(.horizontal, 7).frame(height: 19)
                                .background(Capsule().fill(fact.warm ? Color.orange.opacity(0.14) : Color.white.opacity(0.07)))
                        }
                    }
                    .padding(.top, 3)
                }
                Spacer(minLength: 4)
                IconButton(symbol: "arrow.down.right.and.arrow.up.left", help: "Close", action: close)
            }
            if todo.text != todo.name { DetailText(text: todo.text) }
            Hairline()
            Label9(text: "Edit", color: Theme.faint)
            TodoEditor(todo: todo)
        }
        .padding(.vertical, 12).padding(.horizontal, 4)
        // Clicks inside are reading and editing, not a tap on the row.
        .contentShape(Rectangle())
        .onTapGesture {}
    }
}

/// Children left to right, wrapping onto the next line when the row is full.
struct FlowLayout: Layout {
    var spacing: CGFloat = 6

    private func rows(_ subviews: Subviews, width: CGFloat) -> (size: CGSize, spots: [CGPoint]) {
        var spots: [CGPoint] = []
        var x: CGFloat = 0, y: CGFloat = 0, line: CGFloat = 0, widest: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x > 0 && x + size.width > width { x = 0; y += line + spacing; line = 0 }
            spots.append(CGPoint(x: x, y: y))
            x += size.width + spacing
            line = max(line, size.height)
            widest = max(widest, x - spacing)
        }
        return (CGSize(width: widest, height: y + line), spots)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        rows(subviews, width: proposal.width ?? .infinity).size
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (view, spot) in zip(subviews, rows(subviews, width: bounds.width).spots) {
            view.place(at: CGPoint(x: bounds.minX + spot.x, y: bounds.minY + spot.y), proposal: .unspecified)
        }
    }
}

/// A to-do's details laid out to be read: paragraphs, a small heading where a line ends in a colon, and every link
/// as a row with its title (and the topic it was listed under) that opens on a click.
struct DetailText: View {
    let text: String

    enum Block {
        case prose(String)
        case heading(String)
        case link(topic: String?, title: String, url: URL)
    }

    static func blocks(_ text: String) -> [Block] {
        let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)
        let find = { (s: String) in detector?.firstMatch(in: s, range: NSRange(location: 0, length: (s as NSString).length)) }
        var out: [Block] = []
        for raw in text.components(separatedBy: .newlines) {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.isEmpty { continue }
            guard find(line) != nil else { out += prose(line); continue }
            let pieces = line.components(separatedBy: " ; ")
            for piece in pieces {
                guard let match = find(piece), let url = match.url else { out += prose(piece); continue }
                let ns = piece as NSString
                var words = (ns.substring(to: match.range.location) + ns.substring(from: match.range.location + match.range.length))
                    .trimmingCharacters(in: CharacterSet(charactersIn: " ;,-–"))
                var topic: String?
                if let colon = words.range(of: ": "), words.distance(from: words.startIndex, to: colon.lowerBound) < 60 {
                    topic = String(words[..<colon.lowerBound])
                    words = String(words[colon.upperBound...])
                }
                let site = (url.host ?? url.absoluteString).replacingOccurrences(of: "www.", with: "")
                if topic == nil && pieces.count == 1 && !words.isEmpty {
                    // A sentence that happens to carry a link stays a sentence; the link goes under it.
                    out += prose(words)
                    out.append(.link(topic: nil, title: site, url: url))
                } else {
                    out.append(.link(topic: topic, title: words.isEmpty ? site : words, url: url))
                }
            }
        }
        return out
    }

    /// "…the review doc. Videos (Organic Chemistry Tutor):" → the paragraph, then a heading for what follows.
    private static func prose(_ line: String) -> [Block] {
        guard line.hasSuffix(":") else { return [.prose(line)] }
        let body = String(line.dropLast())
        guard let stop = body.range(of: ". ", options: .backwards) else { return [.heading(body)] }
        return [.prose(String(body[..<stop.lowerBound]) + "."), .heading(String(body[stop.upperBound...]))]
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(Self.blocks(text).enumerated()), id: \.offset) { _, block in
                switch block {
                case .prose(let words):
                    Text(words).font(.system(size: 12.5)).foregroundStyle(Theme.text.opacity(0.88)).lineSpacing(3)
                        .fixedSize(horizontal: false, vertical: true)
                case .heading(let words):
                    Label9(text: words).padding(.top, 4)
                case .link(let topic, let title, let url):
                    LinkRow(topic: topic, title: title, url: url)
                }
            }
        }
    }
}

private struct LinkRow: View {
    let topic: String?
    let title: String
    let url: URL
    @State private var hovered = false

    var body: some View {
        let video = (url.host ?? "").contains("youtu")
        HStack(alignment: .center, spacing: 9) {
            Image(systemName: video ? "play.fill" : "link").font(.system(size: 9, weight: .semibold)).foregroundStyle(Theme.accentBright)
                .frame(width: 22, height: 22).background(Circle().fill(Theme.accent.opacity(hovered ? 0.34 : 0.18)))
            VStack(alignment: .leading, spacing: 1) {
                if let topic { Text(topic.prefix(1).uppercased() + topic.dropFirst()).font(.system(size: 10.5)).foregroundStyle(Theme.faint).lineLimit(1) }
                Text(title).font(.system(size: 12.5, weight: .medium)).foregroundStyle(Theme.text.opacity(hovered ? 1 : 0.9))
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 7).padding(.vertical, 5)
        .background(RoundedRectangle(cornerRadius: 9, style: .continuous).fill(Color.white.opacity(hovered ? 0.09 : 0.04)))
        .contentShape(Rectangle())
        .onHover { hovered = $0 }
        .onTapGesture { NSWorkspace.shared.open(url) }
        .help(url.absoluteString)
    }
}

/// A to-do opened up: its name, the details, when it's for, its deadline, how much it matters and its area.
private struct TodoEditor: View {
    @EnvironmentObject var store: BoardStore
    let todo: Todo
    @State private var name: String
    @State private var details: String
    @State private var hasDue: Bool
    @State private var due: Date
    @State private var picking: Bool
    @State private var day: Date

    private static let day: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.locale = Locale(identifier: "en_US_POSIX")
        return f
    }()

    init(todo: Todo) {
        self.todo = todo
        _name = State(initialValue: todo.name)
        _details = State(initialValue: todo.text)
        let date = todo.due_date.flatMap(Self.day.date(from:))
        _hasDue = State(initialValue: date != nil)
        _due = State(initialValue: date ?? Date())
        let planned = todo.plannedDay.flatMap(Self.day.date(from:))
        _picking = State(initialValue: planned != nil)
        _day = State(initialValue: planned ?? Date())
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            line("Name") {
                TextField("", text: $name).textFieldStyle(.plain).font(Theme.body).foregroundStyle(Theme.text).onSubmit(save)
            }
            line("Details") {
                TextField("", text: $details, axis: .vertical).textFieldStyle(.plain).font(.system(size: 12)).foregroundStyle(Theme.text.opacity(0.9))
                    .lineLimit(1...6).onSubmit(save)
            }
            line("When") {
                HStack(spacing: 4) {
                    ForEach(Bucket.allCases) { bucket in
                        chip(["today": "Today", "week": "Week", "month": "Month", "eventually": "Later"][bucket.rawValue] ?? bucket.title, on: !picking && todo.bucket == bucket) {
                            picking = false
                            store.move(todo, to: bucket)
                        }
                    }
                    chip("Day", on: picking) {
                        picking = true
                        store.plan(todo, on: Self.day.string(from: day))
                    }
                }
            }
            if picking {
                line("Day") {
                    DatePicker("", selection: $day, displayedComponents: .date).labelsHidden().datePickerStyle(.field)
                        .onChange(of: day) { _, new in store.plan(todo, on: Self.day.string(from: new)) }
                }
            }
            line("Due") {
                HStack(spacing: 6) {
                    chip(hasDue ? "On" : "No deadline", on: hasDue) {
                        hasDue.toggle()
                        save()
                    }
                    if hasDue {
                        DatePicker("", selection: $due, displayedComponents: .date).labelsHidden().datePickerStyle(.field)
                            .onChange(of: due) { _, _ in save() }
                    }
                }
            }
            line("Matters") {
                HStack(spacing: 5) {
                    ForEach(1...5, id: \.self) { level in
                        Circle().fill(Theme.accentBright.opacity(level <= todo.importance ? 0.9 : 0.18)).frame(width: 9, height: 9)
                            .contentShape(Rectangle().inset(by: -4))
                            .onTapGesture { store.setImportance(todo, level) }
                    }
                }
            }
            line("Area") {
                Menu(todo.area.capitalized) {
                    ForEach(areas, id: \.self) { area in Button(area.capitalized) { store.setArea(todo, area) } }
                }
                .menuStyle(.borderlessButton).fixedSize().font(Theme.meta)
            }
            HStack {
                if todo.source == "reminders" { Text("From Siri").font(Theme.meta).foregroundStyle(Theme.faint) }
                Spacer()
                chip("Save", on: changed) { save() }
            }
        }
        // Clicks inside the editor are edits, not a tap on the row that would close it.
        .contentShape(Rectangle())
        .onTapGesture {}
    }

    private var changed: Bool { name != todo.name || details != todo.text || dueText != todo.due_date }
    private var dueText: String? { hasDue ? Self.day.string(from: due) : nil }

    private func save() {
        guard changed else { return }
        store.edit(todo, name: name, details: details, due: dueText)
    }

    private func line<Field: View>(_ label: String, @ViewBuilder field: () -> Field) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(label).font(Theme.meta).foregroundStyle(Theme.faint).frame(width: 46, alignment: .leading)
            field()
        }
    }

    private func chip(_ title: String, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(Theme.meta).foregroundStyle(on ? Color.white : Theme.secondary)
                .padding(.horizontal, 8).frame(height: 20)
                .background(Capsule().fill(on ? Theme.accent.opacity(0.85) : Color.white.opacity(0.07)))
        }
        .buttonStyle(.plain)
    }
}

struct IconButton: View {
    let symbol: String
    var help = ""
    let action: () -> Void
    @State private var hovered = false

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 10.5, weight: .medium))
                .foregroundStyle(hovered ? Theme.text : Theme.secondary)
                .frame(width: 24, height: 24)
                .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(hovered ? Color.white.opacity(0.12) : .clear))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
        .help(help)
    }
}

/// A quiet line at the end of a list for adding to it.
struct AddRow: View {
    @EnvironmentObject var store: BoardStore
    let bucket: Bucket
    @State private var text = ""
    @FocusState private var focused: Bool

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "plus")
                .font(.system(size: 10, weight: .medium))
                .foregroundStyle(focused ? Theme.accentBright : Theme.faint)
                .frame(width: 15, height: 15)
            TextField("", text: $text, prompt: Text("Add").foregroundColor(Theme.faint))
                .textFieldStyle(.plain)
                .font(Theme.body)
                .foregroundStyle(Theme.text)
                .focused($focused)
                .onSubmit {
                    store.add(text, to: bucket)
                    text = ""
                }
        }
        .padding(.horizontal, TodoRow.inset)
        .frame(height: TodoRow.height)
    }
}
