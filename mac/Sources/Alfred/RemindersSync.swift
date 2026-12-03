import EventKit
import Foundation

/// Apple Reminders ↔ the to-do. Siri reminders made on the phone reach the Mac through iCloud and are read here;
/// a to-do ticked or deleted in Alfred ticks its reminder.
@MainActor
final class RemindersSync {
    private let events = EKEventStore()
    private var granted = false
    private var syncing = false
    private var again = false
    /// Called when the sync added or ticked something, so the panel reloads.
    var onChange: (() -> Void)?

    func start() {
        events.requestFullAccessToReminders { [weak self] ok, _ in
            Task { @MainActor in
                guard let self, ok else { return }
                self.granted = true
                NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: self.events, queue: .main) { [weak self] _ in
                    Task { @MainActor in self?.sync() }
                }
                self.sync()
            }
        }
    }

    func sync() {
        guard granted else { return }
        guard !syncing else { again = true; return }
        syncing = true
        Task {
            await run()
            syncing = false
            if again { again = false; sync() }
        }
    }

    private func fetch(_ predicate: NSPredicate) async -> [EKReminder] {
        await withCheckedContinuation { done in
            events.fetchReminders(matching: predicate) { done.resume(returning: $0 ?? []) }
        }
    }

    private func run() async {
        let now = Date()
        let recent = now.addingTimeInterval(-45 * 86_400)
        let open = await fetch(events.predicateForIncompleteReminders(withDueDateStarting: nil, ending: nil, calendars: nil))
        let done = await fetch(events.predicateForCompletedReminders(withCompletionDateStarting: recent, ending: now, calendars: nil))
        let day = DateFormatter()
        day.dateFormat = "yyyy-MM-dd"
        day.locale = Locale(identifier: "en_US_POSIX")
        func due(_ r: EKReminder) -> Date? { r.dueDateComponents.flatMap { Calendar.current.date(from: $0) } }

        // Years-old reminders nobody ticked would bury the list: only ones made lately or still ahead come in.
        let live = open.filter { r in (r.creationDate ?? now) >= recent || (due(r) ?? .distantPast) >= recent }
        let items = (live + done).compactMap { r -> AppleReminder? in
            guard let title = r.title?.trimmingCharacters(in: .whitespacesAndNewlines), !title.isEmpty else { return nil }
            return AppleReminder(id: r.calendarItemIdentifier, title: title, due: due(r).map(day.string(from:)), completed: r.isCompleted)
        }
        guard let result = try? await AlfredAPI.syncReminders(items) else { return }
        for id in result.close {
            guard let reminder = events.calendarItem(withIdentifier: id) as? EKReminder, !reminder.isCompleted else { continue }
            reminder.isCompleted = true
            try? events.save(reminder, commit: true)
        }
        if result.added > 0 { onChange?() }
    }
}
