import SwiftUI

/// Outreach: the numbers, everyone you've reached out to, the next list for your OK, the follow-up wording,
/// the daily people search and recent notifications.
struct OutreachView: View {
    @EnvironmentObject var out: OutreachStore

    var body: some View {
        Group {
            if let s = out.stats {
                VStack(alignment: .leading, spacing: 12) {
                    if !s.gmail { Banner(text: "Gmail isn't connected, so nothing can send. Run /setup again in Claude Code.") }
                    if s.paused { Banner(text: "Outreach is paused. Nothing goes out until you resume.") }
                    HStack(spacing: 8) {
                        Metric(label: "Sent", value: s.firstSent, note: "first emails")
                        Metric(label: "Delivered", value: s.delivered, note: "no bounce")
                        Metric(label: "Replied", value: s.replied, note: "\(Int(s.replyRate.rounded()))% · \(s.conversations?["needs_reply"] ?? 0) your turn", accent: true) {
                            if let url = s.replied_url.flatMap(URL.init(string:)) { NSWorkspace.shared.open(url) }
                        }
                        Metric(label: "Moving forward", value: s.conversations?["moving_forward"] ?? 0, note: "\(s.conversations?["awaiting_response"] ?? 0) awaiting", accent: true)
                        Metric(label: "Bounced", value: s.bounced, note: "bad address")
                        Metric(label: "Follow-ups", value: s.followUps, note: "sent")
                        Metric(label: "Waiting", value: s.leads["active", default: 0] + s.leads["finished", default: 0], note: "no answer yet")
                    }
                    HStack(alignment: .top, spacing: 12) {
                        PeopleTable().frame(maxWidth: .infinity, maxHeight: .infinity)
                        ScrollView(showsIndicators: false) {
                            VStack(spacing: 12) {
                                NextBatchCard(stats: s)
                                FinderCard()
                                FollowUpCard()
                                NotificationsCard()
                                HStack {
                                    Text("\(s.leads["pool"] ?? 0) found, not written to yet").font(Theme.meta).foregroundStyle(Theme.faint)
                                    Spacer()
                                    SmallButton(title: s.paused ? "Resume outreach" : "Pause outreach") { out.act(["action": s.paused ? "outreach_resume" : "outreach_pause"]) }
                                }
                                .padding(.horizontal, TodoRow.inset)
                            }
                        }
                        .frame(width: 340)
                        .frame(maxHeight: .infinity, alignment: .top)
                    }
                }
            } else {
                VStack(alignment: .leading, spacing: 12) {
                    Quiet(text: out.error ?? "Loading…")
                    FinderCard().frame(width: 340)
                }
            }
        }
        .onAppear { out.showing(true) }
        .onDisappear { out.showing(false) }
    }
}

/// The numbers that matter, large, left to right. A tile with an action is clickable.
private struct Metric: View {
    let label: String
    let value: Int
    let note: String
    var accent = false
    var action: (() -> Void)? = nil
    @State private var hovered = false
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 4) {
                Label9(text: label)
                if action != nil { Image(systemName: "arrow.up.right").font(.system(size: 8, weight: .semibold)).foregroundStyle(Theme.faint) }
            }
            Text("\(value)").font(.system(size: 30, weight: .semibold, design: .rounded)).monospacedDigit()
                .foregroundStyle(accent && value > 0 ? Theme.accentBright : Theme.text)
            Text(note).font(Theme.meta).foregroundStyle(Theme.faint).lineLimit(1)
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(hovered: hovered && action != nil)
        .contentShape(Rectangle())
        .onHover { hovered = $0 }
        .onTapGesture { action?() }
    }
}

/// The next list to go out, for your OK: Approve sends it (spread across that day), Hold keeps it back.
private struct NextBatchCard: View {
    @EnvironmentObject var out: OutreachStore
    let stats: OutreachStats

    var body: some View {
        let approved = stats.review_approved == true
        let held = stats.review_held == true
        let date = DashDate.day(stats.next_batch_date)
        VStack(alignment: .leading, spacing: 8) {
            if stats.review.isEmpty {
                PaneTitle(title: "Next list")
                Quiet(text: "The next emails appear here after the daily people search, for your OK.")
            } else {
                HStack(alignment: .top) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Next list").font(.system(size: 14, weight: .medium, design: .serif)).foregroundStyle(Theme.text)
                        Text("\(date) · \(stats.review.count) people").font(Theme.meta).foregroundStyle(Theme.faint)
                    }
                    Spacer()
                    if approved {
                        Label("Approved", systemImage: "checkmark").font(Theme.small.weight(.semibold)).foregroundStyle(Theme.accentBright)
                    } else if held {
                        Label("On hold", systemImage: "pause.fill").font(Theme.small.weight(.semibold)).foregroundStyle(Color.orange)
                    }
                }
                HStack(spacing: 8) {
                    if !approved {
                        SmallButton(title: held ? "Approve and send" : "Approve", primary: true) {
                            out.act(["action": "outreach_approve_batch", "date": stats.next_batch_date])
                        }
                    }
                    if !held {
                        SmallButton(title: "Hold, don't send") { out.act(["action": "outreach_hold_batch", "date": stats.next_batch_date]) }
                    }
                    Spacer()
                }
                Text(approved ? "Goes out \(date), spread across the day." : held ? "Nothing on this list goes out until you approve it." : "Not approved yet. Click a name to read the email; hover to take them off.")
                    .font(Theme.meta).foregroundStyle(Theme.faint).fixedSize(horizontal: false, vertical: true)
                VStack(spacing: 0) { ForEach(stats.review) { ReviewRow(lead: $0) } }
                    .opacity(approved ? 0.55 : 1)
                if let later = stats.later_count, later > 0 {
                    Text("\(later) more written for later days.").font(Theme.meta).foregroundStyle(Theme.faint)
                }
            }
        }
        .padding(12)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(approved ? Color.white.opacity(0.045) : held ? Color.orange.opacity(0.07) : Theme.accent.opacity(0.09)))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(approved ? Theme.hairline : held ? Color.orange.opacity(0.35) : Theme.accent.opacity(0.4), lineWidth: 1))
        .animation(.easeInOut(duration: 0.35), value: approved)
        .animation(.easeInOut(duration: 0.35), value: held)
    }
}

/// One person on the next list. Click to read the email that will go to them.
private struct ReviewRow: View {
    @EnvironmentObject var out: OutreachStore
    let lead: OutreachLead
    @State private var hovered = false
    @State private var email: (subject: String, body: String)?
    @State private var opened = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(lead.name).font(Theme.body).foregroundStyle(Theme.text.opacity(0.92)).lineLimit(1)
                    Text([lead.org, lead.summary].compactMap { $0 }.joined(separator: " · ")).font(Theme.meta).foregroundStyle(Theme.faint).lineLimit(1)
                }
                Spacer(minLength: 4)
                if hovered {
                    if let link = lead.ref_url.flatMap(URL.init(string:)) {
                        IconButton(symbol: "doc.text", help: lead.ref_title ?? "Their work") { NSWorkspace.shared.open(link) }
                    }
                    IconButton(symbol: "xmark", help: "Don't email them") { out.act(["action": "outreach_remove", "id": lead.id]) }
                }
            }
            .frame(height: 38)
            .contentShape(Rectangle())
            .onTapGesture { withAnimation(Theme.grow) { opened.toggle() } }
            if opened {
                if let email {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(email.subject).font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.text)
                        Text(email.body).font(.system(size: 12)).foregroundStyle(Theme.text.opacity(0.85)).textSelection(.enabled)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(.bottom, 8)
                } else {
                    Text("Loading the email…").font(Theme.meta).foregroundStyle(Theme.faint).padding(.bottom, 8)
                        .task { await load() }
                }
            }
        }
        .padding(.horizontal, TodoRow.inset)
        .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(hovered || opened ? Color.white.opacity(0.06) : .clear))
        .onHover { hovered = $0 }
        .help(lead.ref_title.map { "Mentions: \($0)" } ?? lead.name)
    }

    private func load() async {
        struct Page: Decodable { struct L: Decodable { let subject: String?; let body: String? }; let lead: L }
        guard let data = try? await AlfredAPI.call(["action": "outreach_lead", "id": lead.id], timeout: 30),
              let page = try? JSONDecoder().decode(Page.self, from: data) else { return }
        email = (page.lead.subject ?? "", page.lead.body ?? "")
    }
}

/// Everyone on the outreach list: who, where, what they do, the work the email mentions, when, and where it stands.
private struct PeopleTable: View {
    @EnvironmentObject var out: OutreachStore
    @State private var filter = "emailed"
    @State private var search = ""
    @State private var opened: Int?

    private static let filters: [(String, String)] = [("emailed", "Emailed"), ("answered", "Replied"), ("upcoming", "Coming up"), ("pool", "Not started"), ("all", "All")]

    /// Where a conversation stands once they answered; never just "answered".
    static let conversation: [String: (String, Color)] = [
        "needs_reply": ("Reply needed", Color.orange),
        "awaiting_response": ("Awaiting response", Theme.secondary),
        "moving_forward": ("Moving forward", Theme.accentBright),
        "rejected": ("Rejected", Theme.faint),
    ]
    private static let order = ["needs_reply", "moving_forward", "awaiting_response", "rejected"]

    static func status(_ p: PersonRow) -> (String, Color) {
        if let s = p.status.flatMap({ conversation[$0] }) { return s }
        if p.replied_at != nil { return ("Replied", Theme.accentBright) }
        switch p.state {
        case "pool": return ("Not started", Theme.faint)
        case "proposed": return ("In review", Color.orange)
        case "scheduled": return ("Sending today", Theme.accentBright)
        case "active": return p.follow_ups_sent > 0 ? ("Following up (\(p.follow_ups_sent))", Theme.secondary) : ("Reached out", Theme.secondary)
        case "finished": return ("No reply", Theme.faint)
        case "replied": return ("Replied", Theme.accentBright)
        case "bounced": return ("Bounced", Color.orange)
        case "do_not_contact": return ("Do not contact", Theme.faint)
        default: return ("Removed", Theme.faint)
        }
    }

    static func when(_ p: PersonRow) -> String {
        if let first = p.first_sent_at {
            let sent = "Sent \(DashDate.monthDay(first))"
            return p.next_at.map { "\(sent) · next \(DashDate.monthDay($0))" } ?? sent
        }
        if let date = p.batch_date, ["proposed", "scheduled"].contains(p.state) { return "Goes out \(DashDate.monthDay(date))" }
        return "—"
    }

    private var rows: [PersonRow] {
        let q = search.lowercased()
        let kept = out.people.filter { p in
            let keep: Bool
            switch filter {
            case "emailed": keep = p.first_sent_at != nil
            case "answered": keep = p.replied_at != nil
            case "upcoming": keep = ["proposed", "scheduled"].contains(p.state)
            case "pool": keep = p.state == "pool"
            default: keep = true
            }
            return keep && (q.isEmpty || [p.name, p.org ?? "", p.topic ?? "", p.summary ?? ""].joined(separator: " ").lowercased().contains(q))
        }
        // Replies: your move first, then what's moving, who you're waiting on, and the no's.
        guard filter == "answered" else { return kept }
        let rank = { (p: PersonRow) in Self.order.firstIndex(of: p.status ?? "") ?? Self.order.count }
        return kept.sorted { (rank($0), $1.last_reply_at ?? "") < (rank($1), $0.last_reply_at ?? "") }
    }

    var body: some View {
        Pane(padding: 0) {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 6) {
                    Text("People").font(.system(size: 14, weight: .medium, design: .serif)).foregroundStyle(Theme.text)
                    Text("\(out.people.count)").font(Theme.meta).foregroundStyle(Theme.faint)
                    Spacer()
                    ForEach(Self.filters, id: \.0) { key, label in
                        Button { filter = key } label: {
                            Text(label).font(Theme.small).foregroundStyle(filter == key ? Theme.accentBright : Theme.secondary)
                                .padding(.horizontal, 8).padding(.vertical, 2)
                                .background(Capsule().fill(filter == key ? Theme.accent.opacity(0.16) : .clear))
                        }
                        .buttonStyle(.plain)
                    }
                    HStack(spacing: 4) {
                        Image(systemName: "magnifyingglass").font(.system(size: 10)).foregroundStyle(Theme.faint)
                        TextField("Search", text: $search).textFieldStyle(.plain).font(Theme.small).frame(width: 110)
                    }
                    .padding(.horizontal, 8).padding(.vertical, 4)
                    .background(Capsule().fill(Color.white.opacity(0.06)))
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
                TableHeader(columns: [("Name", 1.3), ("Where", 1.3), ("Group", 0.9), ("Their work", 0.6), ("When", 1.2), ("Status", 1.4)])
                Scroller(focus: opened) {
                    LazyVStack(spacing: 0) {
                        if rows.isEmpty { Quiet(text: "No one here.") }
                        ForEach(rows) { p in
                            PersonLine(p: p, opened: opened == p.id) { withAnimation(Theme.grow) { opened = opened == p.id ? nil : p.id } }
                                .id(p.id)
                        }
                    }
                }
            }
        }
    }
}

private struct PersonLine: View {
    @EnvironmentObject var out: OutreachStore
    let p: PersonRow
    var opened = false
    var toggle: () -> Void = {}
    @State private var hovered = false
    var body: some View {
        let status = PeopleTable.status(p)
        let answered = p.replied_at != nil
        let shape = RoundedRectangle(cornerRadius: opened ? 14 : 0, style: .continuous)
        VStack(alignment: .leading, spacing: 0) {
            GeometryReader { geo in
                let unit = (geo.size.width - 28) / 6.7
                HStack(spacing: 0) {
                    Text(p.name).font(Theme.body).foregroundStyle(Theme.text.opacity(0.92)).lineLimit(1).frame(width: unit * 1.3, alignment: .leading)
                    Text(p.org ?? "—").font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1).frame(width: unit * 1.3, alignment: .leading)
                    Text(out.label(p.track)).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1).frame(width: unit * 0.9, alignment: .leading)
                    Group {
                        if let link = p.ref_url.flatMap(URL.init(string:)) {
                            Button { NSWorkspace.shared.open(link) } label: {
                                Image(systemName: "doc.text").font(.system(size: 11)).foregroundStyle(Theme.accentBright)
                            }
                            .buttonStyle(.plain).help(p.ref_title ?? "Their work")
                        } else {
                            Text("—").font(Theme.small).foregroundStyle(Theme.faint)
                        }
                    }
                    .frame(width: unit * 0.6, alignment: .leading)
                    Text(PeopleTable.when(p)).font(Theme.small).monospacedDigit().foregroundStyle(Theme.secondary).lineLimit(1).frame(width: unit * 1.2, alignment: .leading)
                    HStack(spacing: 5) {
                        Circle().fill(status.1).frame(width: 6, height: 6)
                        Text(status.0).font(Theme.small).foregroundStyle(status.1 == Theme.faint ? Theme.faint : Theme.text.opacity(0.85)).lineLimit(1)
                    }
                    .frame(width: unit * 1.4, alignment: .leading)
                }
                .padding(.horizontal, 14)
                .frame(height: geo.size.height)
            }
            .frame(height: 32)
            .contentShape(Rectangle())
            // Someone who answered opens up into the conversation; anyone else goes to their thread.
            .onTapGesture {
                if answered { toggle() } else if let t = p.thread_url, let url = URL(string: t) { NSWorkspace.shared.open(url) }
            }
            .help(answered ? (opened ? "Close" : "Read what they wrote") : p.thread_url == nil ? p.email : "Open the thread in Gmail")
            .contextMenu {
                if !["pool", "proposed", "scheduled"].contains(p.state) {
                    Button("Do not contact again (stops follow-ups)") { out.act(["action": "outreach_dnc", "id": p.id]) }
                } else {
                    Button("Take off the list") { out.act(["action": "outreach_remove", "id": p.id]) }
                }
            }
            if opened {
                ConversationDetail(p: p).transition(Theme.arrive)
            }
        }
        .background(shape.fill(opened ? Theme.zoomed : hovered ? Color.white.opacity(0.05) : .clear))
        .overlay(shape.strokeBorder(opened ? Theme.accent.opacity(0.5) : .clear, lineWidth: 1))
        .clipShape(shape)
        .padding(.horizontal, opened ? 6 : 0).padding(.vertical, opened ? 4 : 0)
        .onHover { hovered = $0 }
    }
}

/// An answered thread opened up: whose move it is, every message in full, and your own call on where it stands.
private struct ConversationDetail: View {
    @EnvironmentObject var out: OutreachStore
    let p: PersonRow
    @State private var messages: [ConvoMessage]?
    @State private var problem: String?

    private var turn: String {
        switch p.waiting_on {
        case "them": return "You replied \(DashDate.ago(p.my_reply_at)). Waiting on them."
        case "you": return "They wrote \(DashDate.ago(p.last_reply_at)). Your turn."
        default: return "They wrote \(DashDate.ago(p.last_reply_at))."
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Text(turn).font(Theme.small).foregroundStyle(Theme.secondary)
                Spacer(minLength: 8)
                if p.status != "moving_forward" { SmallButton(title: "Moving forward", primary: p.status != "rejected") { mark("moving_forward") } }
                if p.status != "rejected" { SmallButton(title: "Rejected") { mark("rejected") } }
                if p.status == "moving_forward" || p.status == "rejected" { SmallButton(title: "Reopen") { mark("open") } }
                if let url = p.thread_url.flatMap(URL.init(string:)) { SmallButton(title: "Open in Gmail") { NSWorkspace.shared.open(url) } }
            }
            if let note = p.outcome_note, !note.isEmpty {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Label9(text: p.outcome_by == "you" ? "Your note" : "Alfred's read", color: Theme.faint)
                    Text(note).font(Theme.small).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
                }
            }
            if let messages {
                let shown = messages.filter { $0.kind == "message" }
                if shown.isEmpty {
                    Text(p.reply_snippet ?? "").font(.system(size: 12.5)).foregroundStyle(Theme.text.opacity(0.88)).fixedSize(horizontal: false, vertical: true)
                    Text("The full text shows after Alfred's next check (every 10 minutes).").font(Theme.meta).foregroundStyle(Theme.faint)
                }
                ForEach(shown) { m in
                    VStack(alignment: m.mine ? .trailing : .leading, spacing: 3) {
                        Text("\(m.mine ? "You" : p.name) · \(DashDate.moment(m.at))").font(Theme.meta).foregroundStyle(Theme.faint)
                        Text(m.body ?? m.snippet ?? "").font(.system(size: 12.5)).foregroundStyle(Theme.text.opacity(0.9)).lineSpacing(3.5)
                            .textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                            .padding(.horizontal, 12).padding(.vertical, 10)
                            .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(m.mine ? Theme.accent.opacity(0.16) : Color.white.opacity(0.06)))
                    }
                    .padding(m.mine ? .leading : .trailing, 70)
                    .frame(maxWidth: .infinity, alignment: m.mine ? .trailing : .leading)
                }
            } else {
                Text(problem ?? "Reading the thread…").font(Theme.small).foregroundStyle(Theme.faint)
            }
        }
        .padding(.horizontal, 14).padding(.bottom, 12).padding(.top, 2)
        .task(id: (p.last_reply_at ?? "") + (p.my_reply_at ?? "")) { await load() }
    }

    private func mark(_ outcome: String) { out.act(["action": "outreach_outcome", "id": p.id, "outcome": outcome]) }

    private func load() async {
        struct Page: Decodable { let messages: [ConvoMessage]? }
        do {
            let page = try JSONDecoder().decode(Page.self, from: try await AlfredAPI.call(["action": "outreach_lead", "id": p.id], timeout: 30))
            messages = page.messages ?? []
        } catch {
            problem = error.localizedDescription
        }
    }
}

/// The follow-up wording per group of people. Nothing follows up until it's approved.
private struct FollowUpCard: View {
    @EnvironmentObject var out: OutreachStore
    @State private var opened: String?

    var body: some View {
        let order = out.tracks.map(\.key)
        let shown = out.templates.sorted { (order.firstIndex(of: $0.track) ?? 99, $0.step) < (order.firstIndex(of: $1.track) ?? 99, $1.step) }
        VStack(alignment: .leading, spacing: 2) {
            PaneTitle(title: "Follow-up emails") {
                Text("business days \(out.followUpDays.map(String.init).joined(separator: " & "))").font(Theme.meta).foregroundStyle(Theme.faint)
            }
            if shown.isEmpty { Quiet(text: "No follow-up wording yet. /setup writes it with you.") }
            ForEach(shown) { t in
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 8) {
                        Circle().fill(t.approved ? Theme.accentBright : Color.orange.opacity(0.85)).frame(width: 6, height: 6)
                        Text("\(out.label(t.track)) · follow-up \(t.step - 1)").font(Theme.small).foregroundStyle(Theme.text.opacity(0.9))
                        Spacer()
                        if t.approved {
                            Text("approved").font(Theme.meta).foregroundStyle(Theme.accentBright)
                        } else {
                            SmallButton(title: "Approve", primary: true) { out.act(["action": "outreach_template", "track": t.track, "step": t.step, "approve": true]) }
                        }
                    }
                    if opened == t.id {
                        Text(t.body).font(.system(size: 12)).foregroundStyle(Theme.secondary).textSelection(.enabled)
                            .fixedSize(horizontal: false, vertical: true).padding(.leading, 14)
                    }
                }
                .padding(.horizontal, TodoRow.inset).padding(.vertical, 5)
                .contentShape(Rectangle())
                .onTapGesture { withAnimation(Theme.spring) { opened = opened == t.id ? nil : t.id } }
                .help(opened == t.id ? "Hide the text" : "Read the text")
            }
        }
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.white.opacity(0.045)))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.hairline, lineWidth: 1))
    }
}

/// The daily people search: when it last ran, what it said, and a button to run it now.
private struct FinderCard: View {
    @EnvironmentObject var finder: FinderRunner

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            PaneTitle(title: "People search") {
                Text("weekdays at \(finder.time)").font(Theme.meta).foregroundStyle(Theme.faint)
            }
            Text(finder.summary).font(Theme.small).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, TodoRow.inset)
            HStack {
                if finder.running {
                    ProgressView().controlSize(.mini)
                    Text("Searching… (this takes a few minutes)").font(Theme.meta).foregroundStyle(Theme.faint)
                } else {
                    SmallButton(title: "Find people now", primary: true) { finder.run(manual: true) }
                }
                Spacer()
                if let log = finder.lastLog {
                    IconButton(symbol: "doc.plaintext", help: "Open the log") { NSWorkspace.shared.open(log) }
                }
            }
            .padding(.horizontal, TodoRow.inset)
        }
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.white.opacity(0.045)))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.hairline, lineWidth: 1))
    }
}

/// The last few things Alfred told you (replies, bounces, the batch being ready).
private struct NotificationsCard: View {
    @EnvironmentObject var notes: NotificationStore

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            PaneTitle(title: "Notifications", count: notes.unread) {
                if notes.unread > 0 { SmallButton(title: "Mark read") { notes.markRead() } }
            }
            if notes.recent.isEmpty { Quiet(text: "Nothing yet.") }
            ForEach(notes.recent.prefix(8)) { n in
                VStack(alignment: .leading, spacing: 2) {
                    Text(n.text).font(.system(size: 11.5)).foregroundStyle(Theme.text.opacity(0.85)).lineLimit(4)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(DashDate.moment(n.at)).font(Theme.meta).foregroundStyle(Theme.faint)
                }
                .padding(.horizontal, TodoRow.inset).padding(.vertical, 4)
                .contentShape(Rectangle())
                .onTapGesture { if let url = n.url.flatMap(URL.init(string:)) { NSWorkspace.shared.open(url) } }
            }
        }
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.white.opacity(0.045)))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.hairline, lineWidth: 1))
        .onAppear { notes.markRead() }
    }
}
