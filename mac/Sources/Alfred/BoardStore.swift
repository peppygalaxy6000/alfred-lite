import Foundation
import SwiftUI

/// The to-do as the panel shows it. Changes show at once and are then confirmed by the server.
@MainActor
final class BoardStore: ObservableObject {
    @Published var board: Board = .empty
    @Published var expanded = false
    /// Which part of the full panel is showing.
    @Published var tab: PanelTab = PanelTab(rawValue: UserDefaults.standard.string(forKey: "panelTab") ?? "") ?? .today {
        didSet { UserDefaults.standard.set(tab.rawValue, forKey: "panelTab") }
    }
    var layout: PanelLayout { expanded ? .board : .today }
    @Published var error: String?
    /// True until a config file exists.
    @Published var needsSetup = AppConfig.load() == nil
    /// The to-do opened for editing.
    @Published var editing: Int?
    /// The last to-do ticked, so a slip can be undone.
    @Published var lastDone: Todo?

    /// How the four columns share the width (drag the dividers).
    @Published var columnShares: [Double] = (UserDefaults.standard.array(forKey: "columnShares") as? [Double]).flatMap { $0.count == 4 ? $0 : nil } ?? [1, 1, 1, 1] {
        didSet { UserDefaults.standard.set(columnShares, forKey: "columnShares") }
    }

    var onRefreshed: (() -> Void)?

    private var timer: Timer?
    private var undoClear: DispatchWorkItem?
    private static let cache = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("AlfredLite/board.json")

    init() {
        if let data = try? Data(contentsOf: Self.cache), let saved = try? JSONDecoder().decode(Board.self, from: data) { board = saved }
    }

    func start() {
        Task { await refresh() }
        timer = Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.refresh() }
        }
    }

    /// The full panel, on one tab.
    func open(_ tab: PanelTab) {
        self.tab = tab
        expanded = true
    }

    func refresh() async {
        needsSetup = AppConfig.load() == nil
        guard !needsSetup else { return }
        do {
            let fresh = try await AlfredAPI.board()
            if fresh != board { withAnimation(Theme.spring) { board = fresh } }
            error = nil
            try? FileManager.default.createDirectory(at: Self.cache.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? JSONEncoder().encode(fresh).write(to: Self.cache)
            onRefreshed?()
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func send(_ body: [String: Any]) {
        Task {
            do { try await AlfredAPI.call(body) } catch { self.error = error.localizedDescription }
            await refresh()
        }
    }

    private func remove(_ todo: Todo) {
        withAnimation(Theme.spring) { board.todos[todo.bucket.rawValue]?.removeAll { $0.id == todo.id } }
    }

    func add(_ text: String, to bucket: Bucket) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        send(["action": "todo_add", "text": trimmed, "bucket": bucket.rawValue, "source": "mac"])
    }

    func complete(_ todo: Todo) {
        remove(todo)
        lastDone = todo
        undoClear?.cancel()
        let clear = DispatchWorkItem { [weak self] in withAnimation { self?.lastDone = nil } }
        undoClear = clear
        DispatchQueue.main.asyncAfter(deadline: .now() + 6, execute: clear)
        send(["action": "complete", "id": todo.id])
    }

    func undoComplete() {
        guard let todo = lastDone else { return }
        lastDone = nil
        send(["action": "todo_reopen", "id": todo.id])
    }

    func delete(_ todo: Todo) {
        remove(todo)
        send(["action": "todo_delete", "id": todo.id])
    }

    func bump(_ todo: Todo, by step: Int) {
        send(["action": "todo_update", "id": todo.id, "importance": min(5, max(1, todo.importance + step))])
    }

    func move(_ todo: Todo, to bucket: Bucket) {
        remove(todo)
        send(["action": "todo_update", "id": todo.id, "bucket": bucket.rawValue])
    }

    /// Planned for an exact day (YYYY-MM-DD): the server puts it in the column that day falls in.
    func plan(_ todo: Todo, on day: String) {
        guard day != todo.plannedDay else { return }
        remove(todo)
        send(["action": "todo_update", "id": todo.id, "date": day])
    }

    private func find(_ id: Int) -> Todo? {
        Bucket.allCases.flatMap { board.list($0) }.first { $0.id == id }
    }

    /// Dropped on a calendar day.
    func plan(id: Int, on day: String) {
        guard let todo = find(id) else { return }
        plan(todo, on: day)
    }

    /// Dropped on a column.
    func move(id: Int, to bucket: Bucket) {
        guard let todo = find(id), todo.bucket != bucket else { return }
        move(todo, to: bucket)
    }

    /// From the editor: its short name, the details, and the deadline (nil = none).
    func edit(_ todo: Todo, name: String, details: String, due: String?) {
        var body: [String: Any] = ["action": "todo_update", "id": todo.id]
        let newName = name.trimmingCharacters(in: .whitespacesAndNewlines), newDetails = details.trimmingCharacters(in: .whitespacesAndNewlines)
        if !newName.isEmpty, newName != todo.name { body["title"] = newName }
        if !newDetails.isEmpty, newDetails != todo.text { body["text"] = newDetails }
        if due != todo.due_date { body["due"] = due ?? "" }
        guard body.count > 2 else { return }
        send(body)
    }

    func setImportance(_ todo: Todo, _ level: Int) {
        send(["action": "todo_update", "id": todo.id, "importance": level])
    }

    func setArea(_ todo: Todo, _ area: String) {
        send(["action": "todo_update", "id": todo.id, "area": area])
    }
}

enum DayText {
    private static let parser: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.locale = Locale(identifier: "en_US_POSIX")
        return f
    }()

    /// "today", "tomorrow", "Fri", "Nov 28", or "3d late".
    static func short(_ date: String?, today: String) -> String? {
        guard let date, let day = parser.date(from: date), let now = parser.date(from: today) else { return nil }
        let days = Calendar.current.dateComponents([.day], from: now, to: day).day ?? 0
        if days < 0 { return "\(-days)d late" }
        if days == 0 { return "today" }
        if days == 1 { return "tomorrow" }
        let out = DateFormatter()
        out.dateFormat = days < 7 ? "EEE" : "MMM d"
        return out.string(from: day)
    }

    /// The YYYY-MM-DD `days` after `today`.
    static func ahead(_ days: Int, from today: String) -> String {
        guard let now = parser.date(from: today), let day = Calendar.current.date(byAdding: .day, value: days, to: now) else { return today }
        return parser.string(from: day)
    }

    /// "Today", "Tomorrow", "Thu Nov 19".
    static func long(_ date: String?, today: String) -> String {
        guard let date, let day = parser.date(from: date), let now = parser.date(from: today) else { return "No date" }
        let days = Calendar.current.dateComponents([.day], from: now, to: day).day ?? 0
        if days == 0 { return "Today" }
        if days == 1 { return "Tomorrow" }
        let out = DateFormatter()
        out.dateFormat = "EEE MMM d"
        return out.string(from: day)
    }
}
