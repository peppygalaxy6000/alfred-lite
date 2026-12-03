import AppKit
import Foundation
import UserNotifications

struct AlfredNote: Decodable, Identifiable, Equatable {
    let id: Int
    let text: String
    let url: String?
    let at: String
}

/// What the server wants you to know (a reply, a bounce, tomorrow's list being ready): polled every minute and shown
/// as Mac notifications. Clicking one opens its link.
@MainActor
final class NotificationStore: NSObject, ObservableObject, UNUserNotificationCenterDelegate {
    @Published private(set) var recent: [AlfredNote] = []
    @Published private(set) var unread = 0
    private var timer: Timer?
    private static let lastKey = "lastNotificationId"
    private static let readKey = "readNotificationId"
    private static let cache = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("AlfredLite/notifications.json")

    override init() {
        super.init()
        if let data = try? Data(contentsOf: Self.cache), let saved = try? JSONDecoder().decode([Saved].self, from: data) {
            recent = saved.map { AlfredNote(id: $0.id, text: $0.text, url: $0.url, at: $0.at) }
        }
        countUnread()
    }

    private struct Saved: Codable { let id: Int; let text: String; let url: String?; let at: String }

    func start() {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        center.requestAuthorization(options: [.alert, .sound]) { _, _ in }
        Task { await poll() }
        timer = Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in Task { @MainActor in await self?.poll() } }
    }

    func poll() async {
        let after = UserDefaults.standard.integer(forKey: Self.lastKey)
        struct Reply: Decodable { let notifications: [AlfredNote] }
        guard let data = try? await AlfredAPI.call(["action": "notifications", "after": after]),
              let fresh = try? JSONDecoder().decode(Reply.self, from: data).notifications, !fresh.isEmpty else { return }
        let sorted = fresh.sorted { $0.id < $1.id }
        // The first run shows only the latest few, not the whole history.
        for note in (after == 0 ? Array(sorted.suffix(3)) : sorted) { post(note) }
        UserDefaults.standard.set(sorted.last!.id, forKey: Self.lastKey)
        recent = Array((sorted.reversed() + recent).prefix(30))
        save()
        countUnread()
    }

    func markRead() {
        guard let top = recent.first?.id else { return }
        UserDefaults.standard.set(top, forKey: Self.readKey)
        countUnread()
    }

    private func countUnread() {
        let read = UserDefaults.standard.integer(forKey: Self.readKey)
        unread = recent.filter { $0.id > read }.count
    }

    private func save() {
        try? FileManager.default.createDirectory(at: Self.cache.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? JSONEncoder().encode(recent.map { Saved(id: $0.id, text: $0.text, url: $0.url, at: $0.at) }).write(to: Self.cache)
    }

    private func post(_ note: AlfredNote) {
        let content = UNMutableNotificationContent()
        let lines = note.text.split(separator: "\n", maxSplits: 1).map(String.init)
        content.title = lines.first ?? "Alfred"
        content.body = lines.count > 1 ? lines[1] : ""
        content.sound = .default
        if let url = note.url { content.userInfo = ["url": url] }
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "alfred-\(note.id)", content: content, trigger: nil))
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        if let link = response.notification.request.content.userInfo["url"] as? String, let url = URL(string: link) {
            NSWorkspace.shared.open(url)
        }
        done()
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        done([.banner, .sound])
    }
}
