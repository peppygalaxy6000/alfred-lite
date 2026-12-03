import AppKit
import Combine
import ServiceManagement
import SwiftUI

/// Borderless, but able to take typing without pulling Alfred in front of the app you're in.
final class GlassPanel: NSPanel {
    override var canBecomeKey: Bool { true }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private var statusItem: NSStatusItem!
    private var panel: GlassPanel!
    private var glass: NSVisualEffectView!
    /// True while Alfred himself is moving or sizing the panel, so that isn't mistaken for you placing it.
    private var arranging = false
    /// Top centre of the panel as it opened.
    private var home: NSPoint?
    private let store = BoardStore()
    private let ui = PanelState()
    private let reminders = RemindersSync()
    private let calendar = CalendarSource()
    private let outreach = OutreachStore()
    private let notes = NotificationStore()
    private let finder = FinderRunner()
    private var watching: AnyCancellable?
    private var badgeWatch: AnyCancellable?
    private var keys: Any?

    func applicationDidFinishLaunching(_ notification: Notification) {
        // A new icon goes leftmost, which on a full menu bar is behind the notch: start near the clock instead.
        let position = "NSStatusItem Preferred Position alfredlite.status"
        if UserDefaults.standard.object(forKey: position) == nil { UserDefaults.standard.set(120.0, forKey: position) }
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        statusItem.autosaveName = "alfredlite.status"
        if let button = statusItem.button {
            button.image = Mark.menuBarImage()
            button.toolTip = "Alfred"
            button.target = self
            button.action = #selector(statusClicked)
            button.sendAction(on: [.leftMouseUp, .rightMouseUp])
        }
        buildPanel()
        store.start()
        reminders.onChange = { [weak self] in Task { await self?.store.refresh() } }
        reminders.start()
        // A to-do ticked or deleted here ticks its reminder too, so every reload is followed by a sync.
        store.onRefreshed = { [weak self] in self?.reminders.sync() }
        notes.start()
        finder.onFinished = { [weak self] in Task { await self?.outreach.refresh() } }
        finder.start()
        // The icon carries the number of unread notifications.
        badgeWatch = notes.$unread.sink { [weak self] count in self?.showBadge(count) }
        // The panel takes the place and size you last gave each view.
        watching = store.$expanded.dropFirst().sink { [weak self] expanded in
            Task { @MainActor in self?.arrange(for: expanded ? .board : .today) }
        }
        try? SMAppService.mainApp.register()
    }

    private func buildPanel() {
        let size = PanelGeometry.size(.today)
        panel = GlassPanel(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless, .nonactivatingPanel, .resizable], backing: .buffered, defer: true)
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.level = .popUpMenu
        panel.isMovable = true
        panel.hidesOnDeactivate = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient]
        panel.appearance = NSAppearance(named: .vibrantDark)
        panel.animationBehavior = .none
        panel.delegate = self

        glass = NSVisualEffectView()
        glass.material = .hudWindow
        glass.blendingMode = .behindWindow
        glass.state = .active
        glass.maskImage = Self.shapeMask(cut: PanelGeometry.cut)
        glass.autoresizingMask = [.width, .height]

        let root = PanelCanvas().environmentObject(store).environmentObject(ui).environmentObject(calendar)
            .environmentObject(outreach).environmentObject(notes).environmentObject(finder)
        let host = NSHostingView(rootView: root)
        host.sizingOptions = []
        host.autoresizingMask = [.width, .height]

        let container = NSView(frame: NSRect(origin: .zero, size: size))
        glass.frame = container.bounds
        host.frame = container.bounds
        container.addSubview(glass)
        container.addSubview(host)
        panel.contentView = container
    }

    /// The outline as a stretchable mask: the corners stay fixed, the edges stretch to any size.
    private static func shapeMask(cut: CGFloat) -> NSImage {
        let side = cut * 2 + 2
        let image = NSImage(size: NSSize(width: side, height: side), flipped: false) { rect in
            NSColor.black.setFill()
            NSBezierPath(cgPath: PanelShape(radius: cut).path(in: rect).cgPath).fill()
            return true
        }
        image.capInsets = NSEdgeInsets(top: cut, left: cut, bottom: cut, right: cut)
        image.resizingMode = .stretch
        return image
    }

    // MARK: Where the panel sits

    private func frameKey(_ layout: PanelLayout) -> String { "panelFrame.\(layout)" }

    private func savedFrame(_ layout: PanelLayout) -> NSRect? {
        guard let text = UserDefaults.standard.string(forKey: frameKey(layout)) else { return nil }
        let frame = NSRectFromString(text)
        guard frame.width > 100, NSScreen.screens.contains(where: { $0.visibleFrame.intersects(frame) }) else { return nil }
        return frame
    }

    /// Never placed by hand: under the icon when opening, otherwise growing from where the panel is now.
    private func defaultFrame(_ layout: PanelLayout) -> NSRect {
        let size = PanelGeometry.size(layout)
        let screen = panel.screen ?? statusItem.button?.window?.screen ?? NSScreen.main
        let visible = screen?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        var midX = visible.maxX - size.width / 2 - 12, top = visible.maxY - PanelGeometry.gap
        if panel.isVisible, let home {
            midX = home.x
            top = home.y
        } else if let anchor = statusItem.button?.window?.frame {
            midX = anchor.midX
            top = anchor.minY - PanelGeometry.gap
        }
        let x = min(max(midX - size.width / 2, visible.minX + 8), visible.maxX - size.width - 8)
        let y = max(top - size.height, visible.minY + 8)
        return NSRect(x: x, y: y, width: size.width, height: size.height)
    }

    private func arrange(for layout: PanelLayout) {
        let target = savedFrame(layout) ?? defaultFrame(layout)
        panel.minSize = PanelGeometry.minimum(layout)
        guard panel.isVisible else { return }
        arranging = true
        let curve = Theme.morphCurve
        NSAnimationContext.runAnimationGroup { context in
            context.duration = 0.34
            context.timingFunction = CAMediaTimingFunction(controlPoints: curve.0, curve.1, curve.2, curve.3)
            panel.animator().setFrame(target, display: true)
        } completionHandler: { [weak self] in
            Task { @MainActor in
                self?.arranging = false
                self?.panel.invalidateShadow()
            }
        }
    }

    private func remember() {
        guard ui.open, !arranging, panel.isVisible else { return }
        UserDefaults.standard.set(NSStringFromRect(panel.frame), forKey: frameKey(store.layout))
    }

    func windowDidMove(_ notification: Notification) {
        remember()
        if ui.open, !arranging { home = NSPoint(x: panel.frame.midX, y: panel.frame.maxY) }
    }

    func windowDidEndLiveResize(_ notification: Notification) {
        remember()
        panel.invalidateShadow()
    }

    // MARK: Menu

    @objc private func resetPlace() {
        for layout in [PanelLayout.today, .board] { UserDefaults.standard.removeObject(forKey: frameKey(layout)) }
        if ui.open {
            hide()
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in self?.show() }
        }
    }

    @objc private func openDashboard() {
        guard let url = AppConfig.load()?.dashboard else {
            store.error = AlfredAPI.setupHint
            return show()
        }
        NSWorkspace.shared.open(url)
    }

    @objc private func showOutreach() {
        store.open(.outreach)
        if !ui.open { show() }
    }

    @objc private func findPeople() {
        finder.run(manual: true)
        showOutreach()
    }

    @objc private func refresh() {
        Task {
            await store.refresh()
            await outreach.refresh()
            await notes.poll()
        }
    }

    private func showBadge(_ count: Int) {
        guard let button = statusItem.button else { return }
        if count > 0 {
            statusItem.length = NSStatusItem.variableLength
            button.image = Mark.menuBarImage(badge: count)
            button.toolTip = "Alfred · \(count) new"
        } else {
            statusItem.length = NSStatusItem.squareLength
            button.image = Mark.menuBarImage()
            button.toolTip = "Alfred"
        }
    }

    @objc private func statusClicked() {
        if NSApp.currentEvent?.type == .rightMouseUp {
            let menu = NSMenu()
            menu.addItem(withTitle: "Outreach", action: #selector(showOutreach), keyEquivalent: "o").target = self
            menu.addItem(withTitle: finder.running ? "Finding people…" : "Find people now", action: finder.running ? nil : #selector(findPeople), keyEquivalent: "").target = self
            menu.addItem(withTitle: "Dashboard in the browser", action: #selector(openDashboard), keyEquivalent: "").target = self
            menu.addItem(.separator())
            menu.addItem(withTitle: "Refresh", action: #selector(refresh), keyEquivalent: "r").target = self
            menu.addItem(withTitle: "Back under the icon", action: #selector(resetPlace), keyEquivalent: "").target = self
            menu.addItem(.separator())
            menu.addItem(withTitle: "Quit Alfred", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
            statusItem.menu = menu
            statusItem.button?.performClick(nil)
            statusItem.menu = nil
            return
        }
        ui.open ? hide() : show()
    }

    private func show() {
        let layout = store.layout
        let target = savedFrame(layout) ?? defaultFrame(layout)
        panel.minSize = PanelGeometry.minimum(layout)
        home = NSPoint(x: target.midX, y: target.maxY)
        arranging = true
        panel.alphaValue = 0
        panel.setFrame(target.offsetBy(dx: 0, dy: 10), display: true)
        panel.makeKeyAndOrderFront(nil)
        // Otherwise the first text field grabs the keyboard the moment the panel opens.
        panel.makeFirstResponder(nil)
        ui.open = true
        let curve = Theme.morphCurve
        NSAnimationContext.runAnimationGroup { context in
            context.duration = 0.3
            context.timingFunction = CAMediaTimingFunction(controlPoints: curve.0, curve.1, curve.2, curve.3)
            panel.animator().alphaValue = 1
            panel.animator().setFrame(target, display: true)
        } completionHandler: { [weak self] in
            Task { @MainActor in
                self?.arranging = false
                self?.panel.invalidateShadow()
            }
        }
        Task { await store.refresh() }
        calendar.reload()
        // It stays up while you work in other apps. It goes away on the icon or Esc.
        keys = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            // A menu-bar app has no Edit menu, so the editing shortcuts are passed on by hand.
            if event.modifierFlags.intersection(.deviceIndependentFlagsMask).subtracting([.shift, .capsLock, .numericPad, .function]) == .command,
               let key = event.charactersIgnoringModifiers?.lowercased() {
                let redo = event.modifierFlags.contains(.shift)
                let action: Selector? = switch key {
                case "a": #selector(NSText.selectAll(_:))
                case "c": #selector(NSText.copy(_:))
                case "v": #selector(NSText.paste(_:))
                case "x": #selector(NSText.cut(_:))
                case "z": redo ? Selector(("redo:")) : Selector(("undo:"))
                default: nil
                }
                if let action, NSApp.sendAction(action, to: nil, from: nil) { return nil }
            }
            guard event.keyCode == 53 else { return event } // Esc
            self?.hide()
            return nil
        }
    }

    private func hide() {
        guard ui.open else { return }
        ui.open = false
        NSAnimationContext.runAnimationGroup { context in
            context.duration = 0.18
            panel.animator().alphaValue = 0
        } completionHandler: { [weak self] in
            Task { @MainActor in
                guard let self, !self.ui.open else { return }
                self.panel.orderOut(nil)
            }
        }
        if let keys { NSEvent.removeMonitor(keys) }
        keys = nil
    }
}

MainActor.assumeIsolated {
    let app = NSApplication.shared
    let delegate = AppDelegate()
    app.delegate = delegate
    app.setActivationPolicy(.accessory)
    app.run()
}
