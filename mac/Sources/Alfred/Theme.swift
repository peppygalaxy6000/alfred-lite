import SwiftUI

/// Black, white and grey with one accent: a rich royal green.
enum Theme {
    static let accent = Color(red: 0.06, green: 0.60, blue: 0.38)
    static let accentBright = Color(red: 0.20, green: 0.86, blue: 0.56)
    static let accentDeep = Color(red: 0.02, green: 0.30, blue: 0.19)

    static let text = Color.white
    static let secondary = Color.white.opacity(0.58)
    static let faint = Color.white.opacity(0.36)
    static let hairline = Color.white.opacity(0.11)
    static let card = Color.white.opacity(0.055)
    static let cardHover = Color.white.opacity(0.10)

    static let radius: CGFloat = 18
    static let cardRadius: CGFloat = 11

    /// Small tracked capitals for section names and dates.
    static let label = Font.system(size: 9.5, weight: .semibold, design: .monospaced)
    static let body = Font.system(size: 13, weight: .regular)
    static let small = Font.system(size: 11, weight: .regular)
    static let meta = Font.system(size: 11, weight: .regular)
    static let title = Font.system(size: 11, weight: .semibold)
    static let wordmark = Font.system(size: 15, weight: .medium, design: .serif)

    static let spring = Animation.spring(response: 0.34, dampingFraction: 0.82)
    /// Something growing where it is into its full self (a day, a to-do, a conversation): soft, no bounce.
    static let grow = Animation.spring(response: 0.45, dampingFraction: 0.9)
    /// What's inside it arrives once it has room.
    static let arrive = AnyTransition.opacity.animation(.easeOut(duration: 0.22).delay(0.1))
    /// The dark sheet an opened item sits on.
    static let zoomed = Color(red: 0.07, green: 0.08, blue: 0.075)
    /// Slow to settle, no bounce.
    static let rise = Animation.timingCurve(0.16, 1.0, 0.3, 1.0, duration: 0.75)
    /// Opening and growing the panel; the glass behind it moves on the same curve.
    static let morphDuration = 0.44
    static let morphCurve: (Float, Float, Float, Float) = (0.22, 1.0, 0.36, 1.0)
    static let morph = Animation.timingCurve(0.22, 1.0, 0.36, 1.0, duration: morphDuration)

    /// 1 (one day) … 5 (do this now): the brighter, the more important.
    static func glow(_ importance: Int) -> Double { [0.22, 0.22, 0.36, 0.55, 0.78, 1.0][min(max(importance, 0), 5)] }
    static func ink(_ importance: Int) -> Double { [0.5, 0.5, 0.62, 0.76, 0.9, 1.0][min(max(importance, 0), 5)] }
}

struct Label9: View {
    let text: String
    var color: Color = Theme.secondary
    var body: some View {
        Text(text.uppercased()).font(Theme.label).tracking(1.1).foregroundStyle(color)
    }
}

/// The one card style used everywhere.
struct Card: ViewModifier {
    var hovered = false
    func body(content: Content) -> some View {
        content
            .background(RoundedRectangle(cornerRadius: Theme.cardRadius, style: .continuous).fill(hovered ? Theme.cardHover : Theme.card))
            .overlay(RoundedRectangle(cornerRadius: Theme.cardRadius, style: .continuous).strokeBorder(Theme.hairline, lineWidth: 1))
    }
}

extension View {
    func card(hovered: Bool = false) -> some View { modifier(Card(hovered: hovered)) }
}

extension Theme {
    /// Switching tabs: a long, soft glide with no bounce.
    static let glide = Animation.timingCurve(0.22, 1.0, 0.36, 1.0, duration: 0.55)
}

/// Content frosting in and out like glass: blur, fade and a slight lift.
private struct Frost: ViewModifier {
    let amount: Double
    func body(content: Content) -> some View {
        content
            .blur(radius: 14 * amount)
            .opacity(1 - amount)
            .scaleEffect(1 - 0.018 * amount, anchor: .top)
            .offset(y: 8 * amount)
    }
}

extension AnyTransition {
    static var frost: AnyTransition {
        .asymmetric(
            insertion: .modifier(active: Frost(amount: 1), identity: Frost(amount: 0)),
            removal: .modifier(active: Frost(amount: 0.6), identity: Frost(amount: 0)).animation(.easeOut(duration: 0.18))
        )
    }
}

/// The selected tab's glass pill: a faint fill with a lit top edge.
struct GlassPill: View {
    var body: some View {
        Capsule()
            .fill(.ultraThinMaterial)
            .overlay(Capsule().fill(Theme.accent.opacity(0.16)))
            .overlay(Capsule().strokeBorder(LinearGradient(colors: [Color.white.opacity(0.28), Color.white.opacity(0.04)], startPoint: .top, endPoint: .bottom), lineWidth: 1))
            .shadow(color: Theme.accent.opacity(0.25), radius: 8, y: 2)
    }
}
