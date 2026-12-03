import AppKit
import SwiftUI

/// Alfred's mark candidates. One path serves the menu bar and the panel.
enum MarkKind: String, CaseIterable {
    case bowTie, bell, prompt, spark

    /// `defaults write com.alfredlite.app mark bell` switches it.
    static var chosen: MarkKind { MarkKind(rawValue: UserDefaults.standard.string(forKey: "mark") ?? "") ?? .bowTie }
}

struct Mark: Shape {
    var kind: MarkKind = .chosen

    func path(in r: CGRect) -> Path {
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: r.minX + x * r.width, y: r.minY + y * r.height) }
        var path = Path()
        switch kind {
        case .bowTie:
            // The butler's bow tie: two wings pinched into a knot.
            for side in [CGFloat(1), -1] {
                func q(_ dx: CGFloat, _ y: CGFloat) -> CGPoint { p(0.5 + side * dx, y) }
                path.move(to: q(0.07, 0.45))
                path.addQuadCurve(to: q(0.42, 0.22), control: q(0.22, 0.30))
                path.addQuadCurve(to: q(0.46, 0.50), control: q(0.50, 0.36))
                path.addQuadCurve(to: q(0.42, 0.78), control: q(0.50, 0.64))
                path.addQuadCurve(to: q(0.07, 0.55), control: q(0.22, 0.70))
                path.closeSubpath()
            }
            let knot = CGRect(x: r.minX + 0.41 * r.width, y: r.minY + 0.39 * r.height, width: 0.18 * r.width, height: 0.22 * r.height)
            path.addRoundedRect(in: knot, cornerSize: CGSize(width: knot.width * 0.32, height: knot.width * 0.32))
        case .bell:
            // A service bell: ring it and he's there.
            path.move(to: p(0.14, 0.66))
            path.addCurve(to: p(0.50, 0.28), control1: p(0.14, 0.44), control2: p(0.30, 0.28))
            path.addCurve(to: p(0.86, 0.66), control1: p(0.70, 0.28), control2: p(0.86, 0.44))
            path.closeSubpath()
            path.addEllipse(in: CGRect(x: r.minX + 0.43 * r.width, y: r.minY + 0.15 * r.height, width: 0.14 * r.width, height: 0.14 * r.height))
            let plate = CGRect(x: r.minX + 0.06 * r.width, y: r.minY + 0.71 * r.height, width: 0.88 * r.width, height: 0.11 * r.height)
            path.addRoundedRect(in: plate, cornerSize: CGSize(width: plate.height / 2, height: plate.height / 2))
        case .prompt:
            // A terminal prompt: the techy stuff, handled.
            path.move(to: p(0.12, 0.26))
            path.addLine(to: p(0.50, 0.50))
            path.addLine(to: p(0.12, 0.74))
            path.addLine(to: p(0.12, 0.60))
            path.addLine(to: p(0.30, 0.50))
            path.addLine(to: p(0.12, 0.40))
            path.closeSubpath()
            let cursor = CGRect(x: r.minX + 0.54 * r.width, y: r.minY + 0.63 * r.height, width: 0.36 * r.width, height: 0.11 * r.height)
            path.addRoundedRect(in: cursor, cornerSize: CGSize(width: 2, height: 2))
        case .spark:
            // A four-point spark: the quiet helper in the background.
            let c = p(0.5, 0.5)
            let tips = [p(0.5, 0.06), p(0.94, 0.5), p(0.5, 0.94), p(0.06, 0.5)]
            path.move(to: tips[0])
            for i in 1...4 { path.addQuadCurve(to: tips[i % 4], control: CGPoint(x: c.x, y: c.y)) }
            path.closeSubpath()
        }
        return path
    }

    /// Template image, so macOS tints it for a light or dark menu bar.
    static func menuBarImage(size: CGFloat = 18) -> NSImage {
        let image = NSImage(size: NSSize(width: size, height: size), flipped: true) { rect in
            NSColor.black.setFill()
            NSBezierPath(cgPath: Mark().path(in: rect).cgPath).fill()
            return true
        }
        image.isTemplate = true
        return image
    }

    /// The bow tie with a count on its top-right corner, like an unread count.
    /// Drawn at display time so the bow tie keeps the menu bar's own colour (light or dark).
    static func menuBarImage(badge count: Int, size: CGFloat = 18) -> NSImage {
        let label = count > 9 ? "9+" : "\(count)"
        let font = NSFont.systemFont(ofSize: 8.5, weight: .bold)
        let textSize = (label as NSString).size(withAttributes: [.font: font])
        let badge = NSSize(width: max(11, textSize.width + 5), height: 11)
        let canvas = NSSize(width: size + badge.width / 2, height: size)
        let image = NSImage(size: canvas, flipped: true) { _ in
            let icon = NSRect(x: 0, y: 2, width: size - 2, height: size - 2)
            NSColor.labelColor.setFill()
            NSBezierPath(cgPath: Mark().path(in: icon).cgPath).fill()
            let spot = NSRect(x: canvas.width - badge.width, y: 0, width: badge.width, height: badge.height)
            // A thin gap around the badge so it reads as sitting on the icon.
            NSGraphicsContext.current?.compositingOperation = .clear
            NSBezierPath(roundedRect: spot.insetBy(dx: -1, dy: -1), xRadius: (badge.height + 2) / 2, yRadius: (badge.height + 2) / 2).fill()
            NSGraphicsContext.current?.compositingOperation = .sourceOver
            NSColor.systemRed.setFill()
            NSBezierPath(roundedRect: spot, xRadius: badge.height / 2, yRadius: badge.height / 2).fill()
            (label as NSString).draw(at: NSPoint(x: spot.midX - textSize.width / 2, y: spot.midY - textSize.height / 2),
                                     withAttributes: [.font: font, .foregroundColor: NSColor.white])
            return true
        }
        image.isTemplate = false
        return image
    }
}
