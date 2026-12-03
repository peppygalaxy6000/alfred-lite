import SwiftUI

// What the Outreach tab reads from the server, and the small views it shares.

struct OutreachTrack: Decodable, Equatable, Identifiable {
    let key: String
    let label: String
    let share: Double?
    var id: String { key }
}

struct TrackNumbers: Decodable, Equatable {
    var sent: Int = 0
    var replied: Int = 0
    var bounced: Int = 0
    var pool: Int = 0
    var in_review: Int = 0
}

/// A person on the review list or among the replies.
struct OutreachLead: Decodable, Identifiable, Equatable {
    let id: Int
    let name: String
    let track: String?
    let org: String?
    let summary: String?
    let state: String
    let ref_title: String?
    let ref_url: String?
}

struct OutreachStats: Decodable, Equatable {
    let firstSent: Int
    let delivered: Int
    let replied: Int
    let bounced: Int
    let replyRate: Double
    let followUpsSent: [String: Int]
    let leads: [String: Int]
    let review: [OutreachLead]
    let review_approved: Bool?
    let review_held: Bool?
    let later_count: Int?
    let replied_url: String?
    var conversations: [String: Int]? = nil
    var tracks: [OutreachTrack]? = nil
    var by_track: [String: TrackNumbers]? = nil
    let paused: Bool
    let next_batch_date: String
    let gmail: Bool
    var followUps: Int { followUpsSent.values.reduce(0, +) }
}

struct OutreachTemplate: Decodable, Equatable, Identifiable {
    let track: String
    let step: Int
    let body: String
    let approved: Bool
    var id: String { "\(track):\(step)" }
}

/// One row of the full table.
struct PersonRow: Decodable, Identifiable, Equatable {
    let id: Int
    let name: String
    let email: String
    let track: String?
    let org: String?
    let topic: String?
    let summary: String?
    let ref_title: String?
    let ref_url: String?
    let state: String
    let batch_date: String?
    let first_sent_at: String?
    let replied_at: String?
    let thread_url: String?
    let follow_ups_sent: Int
    let next_at: String?
    /// Once they answered: needs_reply | awaiting_response | moving_forward | rejected.
    var status: String? = nil
    var waiting_on: String? = nil
    var last_reply_at: String? = nil
    var my_reply_at: String? = nil
    var reply_snippet: String? = nil
    var outcome_note: String? = nil
    var outcome_by: String? = nil
}

/// One message in an answered thread, either way.
struct ConvoMessage: Decodable, Identifiable, Equatable {
    let id: Int
    let direction: String
    let kind: String
    let at: String
    let sender: String?
    let snippet: String?
    let body: String?
    var mine: Bool { direction == "out" }
}

struct ScheduledSend: Decodable, Identifiable, Equatable {
    let id: Int
    let step: Int
    let send_at: String
    let name: String?
}

@MainActor
final class OutreachStore: ObservableObject {
    @Published var stats: OutreachStats?
    @Published var templates: [OutreachTemplate] = []
    @Published var followUpDays: [Int] = [5, 10]
    @Published var schedule: [ScheduledSend] = []
    @Published var people: [PersonRow] = []
    @Published var error: String?
    @Published var loading = false
    private var timer: Timer?

    var tracks: [OutreachTrack] { stats?.tracks ?? [] }
    func label(_ track: String?) -> String {
        guard let track else { return "—" }
        return tracks.first { $0.key == track }?.label ?? track
    }

    /// Refreshes every two minutes while the tab is showing.
    func showing(_ on: Bool) {
        timer?.invalidate()
        timer = nil
        guard on else { return }
        Task { await refresh() }
        timer = Timer.scheduledTimer(withTimeInterval: 120, repeats: true) { [weak self] _ in Task { @MainActor in await self?.refresh() } }
    }

    private func get<T: Decodable>(_ type: T.Type, _ body: [String: Any]) async throws -> T {
        try JSONDecoder().decode(T.self, from: try await AlfredAPI.call(body))
    }

    func refresh() async {
        loading = true
        defer { loading = false }
        struct Templates: Decodable { let templates: [OutreachTemplate]; let follow_up_days: [Int] }
        struct Sched: Decodable { let sends: [ScheduledSend] }
        struct Table: Decodable { let rows: [PersonRow] }
        do {
            async let o = get(OutreachStats.self, ["action": "outreach_stats"])
            async let t = get(Templates.self, ["action": "outreach_templates"])
            async let s = get(Sched.self, ["action": "outreach_schedule"])
            async let tb = get(Table.self, ["action": "outreach_table"])
            let (st, temps, sched, table) = try await (o, t, s, tb)
            withAnimation(Theme.spring) {
                stats = st
                templates = temps.templates
                followUpDays = temps.follow_up_days
                schedule = sched.sends
                people = table.rows
            }
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    func act(_ body: [String: Any]) {
        Task {
            do { try await AlfredAPI.call(body) } catch { self.error = error.localizedDescription }
            await refresh()
        }
    }
}

// MARK: Shared bits

struct Banner: View {
    let text: String
    var body: some View {
        Text(text).font(Theme.small).foregroundStyle(Color.orange.opacity(0.9))
            .padding(.horizontal, 12).padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: Theme.cardRadius, style: .continuous).fill(Color.orange.opacity(0.10)))
    }
}

struct Quiet: View {
    let text: String
    var body: some View {
        Text(text).font(Theme.small).foregroundStyle(Theme.faint).padding(.horizontal, TodoRow.inset).padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct SmallButton: View {
    let title: String
    var primary = false
    let action: () -> Void
    @State private var hovered = false
    var body: some View {
        Button(action: action) {
            Text(title).font(Theme.small.weight(.medium))
                .foregroundStyle(primary ? Color.white : Theme.text)
                .padding(.horizontal, 9).padding(.vertical, 4)
                .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(primary ? Theme.accent : (hovered ? Theme.cardHover : Theme.card)))
                .overlay(RoundedRectangle(cornerRadius: 7, style: .continuous).strokeBorder(primary ? .clear : Theme.hairline, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
    }
}

struct TableHeader: View {
    let columns: [(String, CGFloat)]
    var body: some View {
        GeometryReader { geo in
            let total = columns.map(\.1).reduce(0, +)
            HStack(spacing: 0) {
                ForEach(columns, id: \.0) { title, weight in
                    Text(title.uppercased()).font(Theme.label).tracking(1.0).foregroundStyle(Theme.faint)
                        .frame(width: (geo.size.width - 28) * weight / total, alignment: .leading)
                }
            }
            .padding(.horizontal, 14)
        }
        .frame(height: 24)
        .overlay(alignment: .bottom) { Hairline() }
    }
}

enum DashDate {
    private static let iso = ISO8601DateFormatter()
    private static let precise: ISO8601DateFormatter = { let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return f }()
    private static func parse(_ value: String) -> Date? {
        if let d = instant(value) { return d }
        let p = DateFormatter()
        p.dateFormat = "yyyy-MM-dd"
        return p.date(from: String(value.prefix(10)))
    }
    /// A moment, with or without milliseconds.
    static func instant(_ value: String?) -> Date? {
        guard let value else { return nil }
        return precise.date(from: value) ?? iso.date(from: value)
    }
    /// "Nov 23, 1:05 PM"
    static func moment(_ value: String?) -> String {
        guard let date = instant(value) else { return "" }
        let f = DateFormatter()
        f.dateFormat = "MMM d, h:mm a"
        return f.string(from: date)
    }
    /// "today", "yesterday", "3 days ago"
    static func ago(_ value: String?) -> String {
        guard let date = instant(value) else { return "" }
        let days = Int(Date().timeIntervalSince(date) / 86_400)
        return days <= 0 ? "today" : days == 1 ? "yesterday" : "\(days) days ago"
    }
    /// "Nov 26"
    static func monthDay(_ value: String) -> String {
        guard let d = parse(value) else { return value }
        let f = DateFormatter()
        f.dateFormat = "MMM d"
        return f.string(from: d)
    }
    static func day(_ ymd: String) -> String {
        let p = DateFormatter()
        p.dateFormat = "yyyy-MM-dd"
        guard let date = p.date(from: ymd) else { return ymd }
        let f = DateFormatter()
        f.dateFormat = "EEEE, MMM d"
        return f.string(from: date)
    }
}
