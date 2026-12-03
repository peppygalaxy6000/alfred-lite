import Foundation

/// The daily people search: on weekdays at the set time (from the config, default 13:30), headless Claude Code runs
/// `/find-people` in your alfred-lite folder. It finds people, writes their first emails and puts them on tomorrow's
/// list for your OK. If the Mac was asleep at that time, it catches up once the same day (before 20:00).
@MainActor
final class FinderRunner: ObservableObject {
    @Published private(set) var running = false
    @Published private(set) var summary = "Not run yet."
    @Published private(set) var lastLog: URL?
    private var timer: Timer?
    private static let lastRunKey = "finderLastRun"
    private static let summaryKey = "finderSummary"
    private static let home = FileManager.default.homeDirectoryForCurrentUser
    private static let logs = home.appendingPathComponent("Library/Logs/AlfredLite")
    private static let ymd: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.locale = Locale(identifier: "en_US_POSIX")
        return f
    }()

    var time: String { AppConfig.load()?.finder_time ?? "13:30" }
    var onFinished: (() -> Void)?

    init() {
        if let last = UserDefaults.standard.string(forKey: Self.lastRunKey) {
            let said = UserDefaults.standard.string(forKey: Self.summaryKey) ?? ""
            summary = "Last people search: \(last)\(said.isEmpty ? "" : " — \(said)")"
            let log = Self.logs.appendingPathComponent("finder-\(last).log")
            if FileManager.default.fileExists(atPath: log.path) { lastLog = log }
        }
    }

    func start() {
        timer = Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in Task { @MainActor in self?.check() } }
        check()
    }

    /// Due when it's a weekday, past the set time, before 20:00, and it hasn't run today.
    private func check() {
        let now = Date()
        let cal = Calendar.current
        let weekday = cal.component(.weekday, from: now)
        guard weekday != 1 && weekday != 7, !running else { return }
        let today = Self.ymd.string(from: now)
        guard UserDefaults.standard.string(forKey: Self.lastRunKey) != today else { return }
        let parts = time.split(separator: ":").compactMap { Int($0) }
        let minute = cal.component(.hour, from: now) * 60 + cal.component(.minute, from: now)
        let at = (parts.first ?? 13) * 60 + (parts.count > 1 ? parts[1] : 30)
        guard minute >= at, minute < 20 * 60 else { return }
        run(manual: false)
    }

    private static func claudeBinary() -> URL? {
        let candidates = [home.appendingPathComponent(".local/bin/claude").path, "/opt/homebrew/bin/claude", "/usr/local/bin/claude",
                          home.appendingPathComponent(".claude/local/claude").path]
        return candidates.first { FileManager.default.isExecutableFile(atPath: $0) }.map(URL.init(fileURLWithPath:))
    }

    func run(manual: Bool) {
        guard !running else { return }
        let today = Self.ymd.string(from: Date())
        guard let config = AppConfig.load(), let repo = config.repo, FileManager.default.fileExists(atPath: repo) else {
            summary = "Can't search: the config has no alfred-lite folder (\"repo\"). \(AlfredAPI.setupHint)"
            return
        }
        guard let claude = Self.claudeBinary() else {
            summary = "Can't search: Claude Code isn't installed (looked in ~/.local/bin, /opt/homebrew/bin, /usr/local/bin)."
            return
        }
        // Marked as run before it starts, so a failure doesn't retry every minute; "Find people now" runs it again.
        UserDefaults.standard.set(today, forKey: Self.lastRunKey)
        running = true
        summary = "Searching for people…"
        try? FileManager.default.createDirectory(at: Self.logs, withIntermediateDirectories: true)
        let log = Self.logs.appendingPathComponent("finder-\(today).log")
        lastLog = log

        let task = Process()
        task.executableURL = claude
        task.currentDirectoryURL = URL(fileURLWithPath: repo)
        task.arguments = ["-p", "/find-people", "--permission-mode", "acceptEdits",
                          "--allowedTools", "WebSearch WebFetch Bash(node bin/alfred.mjs:*) Bash(curl:*) Read Write"]
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = "\(Self.home.path)/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        task.environment = env
        // Output goes straight to the log (a pipe could fill up and stall a long run).
        let header = "\n\(Date()) \(manual ? "manual" : "scheduled") run\n\n"
        if !FileManager.default.fileExists(atPath: log.path) { FileManager.default.createFile(atPath: log.path, contents: nil) }
        guard let out = try? FileHandle(forWritingTo: log) else {
            running = false
            summary = "Couldn't open the log at \(log.path)."
            return
        }
        out.seekToEndOfFile()
        out.write(Data(header.utf8))
        let start = out.offsetInFile
        task.standardOutput = out
        task.standardError = out
        task.standardInput = FileHandle.nullDevice
        task.terminationHandler = { [weak self] process in
            try? out.close()
            let all = (try? Data(contentsOf: log)) ?? Data()
            let text = all.count > Int(start) ? String(decoding: all.suffix(from: Int(start)), as: UTF8.self) : ""
            let first = text.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.first { !$0.isEmpty } ?? ""
            let said = process.terminationStatus == 0 ? String(first.prefix(160)) : "failed (exit \(process.terminationStatus)), see the log"
            Task { @MainActor in
                guard let self else { return }
                self.running = false
                UserDefaults.standard.set(said, forKey: Self.summaryKey)
                self.summary = "Last people search: \(today)\(said.isEmpty ? "" : " — \(said)")"
                self.onFinished?()
            }
        }
        do {
            try task.run()
        } catch {
            running = false
            summary = "Couldn't start Claude Code: \(error.localizedDescription)"
        }
    }
}
