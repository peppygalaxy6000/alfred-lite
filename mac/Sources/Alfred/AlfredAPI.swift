import Foundation

enum Bucket: String, CaseIterable, Codable, Identifiable {
    case today, week, month, eventually
    var id: String { rawValue }
    var title: String {
        switch self {
        case .today: return "Today"
        case .week: return "This week"
        case .month: return "This month"
        case .eventually: return "Eventually"
        }
    }
}

struct Todo: Codable, Identifiable, Equatable {
    let id: Int
    var area: String
    var text: String
    var title: String?
    var due_date: String?
    /// The day it's planned for.
    var target_date: String?
    /// 1 = you picked that exact day; otherwise the day only comes from the column.
    var day_set: Int?
    var importance: Int
    var bucket: Bucket
    var source: String?

    /// The exact day it's planned for, if one was picked.
    var plannedDay: String? { day_set == 1 ? target_date : nil }

    /// What the row shows: the short name, or the text itself when it is already short.
    var name: String {
        if let title, !title.isEmpty { return title }
        return text
    }
}

struct Board: Codable, Equatable {
    var today: String
    var todos: [String: [Todo]]

    func list(_ bucket: Bucket) -> [Todo] { todos[bucket.rawValue] ?? [] }
    static let empty = Board(today: "", todos: [:])
}

struct AppleReminder: Codable {
    let id: String
    let title: String
    let due: String?
    let completed: Bool
}

struct ReminderSyncResult: Codable {
    let added: Int
    let close: [String]
}

/// `~/.config/alfred-lite/config.json`, written by `/setup` in Claude Code (shared with `bin/alfred.mjs`).
struct AppConfig: Codable {
    var url: String
    var token: String
    var repo: String?
    var finder_time: String?

    static let file = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".config/alfred-lite/config.json")

    static func load() -> AppConfig? {
        guard let data = try? Data(contentsOf: file), let config = try? JSONDecoder().decode(AppConfig.self, from: data),
              !config.url.isEmpty, !config.token.isEmpty else { return nil }
        return config
    }

    /// The worker's address without a trailing slash.
    var base: String { url.hasSuffix("/") ? String(url.dropLast()) : url }
    var dashboard: URL? { URL(string: base + "/dashboard") }
}

/// Alfred's cloud API (the same one `bin/alfred.mjs` uses).
enum AlfredAPI {
    static let setupHint = "Run /setup in Claude Code inside the alfred-lite folder first."

    enum APIError: LocalizedError {
        case noConfig
        case server(String)
        var errorDescription: String? {
            switch self {
            case .noConfig: return AlfredAPI.setupHint
            case .server(let message): return message
            }
        }
    }

    @discardableResult
    static func call(_ body: [String: Any], timeout: TimeInterval = 20) async throws -> Data {
        guard let config = AppConfig.load(), let url = URL(string: config.base + "/api") else { throw APIError.noConfig }
        var request = URLRequest(url: url, timeoutInterval: timeout)
        request.httpMethod = "POST"
        request.setValue("Bearer \(config.token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, response) = try await URLSession.shared.data(for: request)
        if let http = response as? HTTPURLResponse, http.statusCode >= 400 {
            let message = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
            throw APIError.server(message ?? "Alfred's server answered \(http.statusCode).")
        }
        return data
    }

    static func board() async throws -> Board {
        try JSONDecoder().decode(Board.self, from: try await call(["action": "todos"]))
    }

    static func syncReminders(_ items: [AppleReminder]) async throws -> ReminderSyncResult {
        let list = items.map { ["id": $0.id, "title": $0.title, "due": $0.due as Any, "completed": $0.completed] as [String: Any] }
        return try JSONDecoder().decode(ReminderSyncResult.self, from: try await call(["action": "reminders_sync", "items": list]))
    }
}
