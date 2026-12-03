import SwiftUI

/// Calendar and to-do: the week ahead on top, the four columns under it.
struct TodayTab: View {
    @EnvironmentObject var store: BoardStore
    @AppStorage("calendarMonth") private var month = false
    @AppStorage("calendarWeekHeight") private var weekHeight = 200.0
    @AppStorage("calendarMonthHeight") private var monthHeight = 380.0

    var body: some View {
        HStack(alignment: .top, spacing: 2) {
            VStack(alignment: .leading, spacing: 14) {
                CalendarPanel(base: month ? monthHeight : weekHeight).padding(.top, 6).zIndex(1)
                // Drag to give the calendar or the to-do more room.
                RowDivider { moved, start in
                    let value = min(560, max(130, start + Double(moved)))
                    if month { monthHeight = value } else { weekHeight = value }
                } began: { month ? monthHeight : weekHeight }
                // Top-left is "do this now"; bottom-right is "one day". Drag a divider to give a column more room.
                GeometryReader { area in
                    let handles = CGFloat(Bucket.allCases.count - 1) * DragDivider.width
                    let total = store.columnShares.reduce(0, +)
                    // A to-do opened up widens its column and the others give way, like a day on the calendar.
                    let zoomed = Bucket.allCases.firstIndex { bucket in store.board.list(bucket).contains { $0.id == store.editing } }
                    let widths = zoomWidths(store.columnShares.map { (area.size.width - handles) * $0 / total }, open: zoomed, grown: 340, minimum: 90)
                    HStack(alignment: .top, spacing: 0) {
                        ForEach(Array(Bucket.allCases.enumerated()), id: \.element) { index, bucket in
                            Column(bucket: bucket)
                                .frame(width: max(60, widths[index]))
                            if index < Bucket.allCases.count - 1 {
                                DragDivider { moved, start in
                                    // Width moves between the two columns the divider sits between.
                                    let unit = total / Double(area.size.width - handles)
                                    let low = 90 * unit
                                    let delta = min(max(Double(moved) * unit, low - start[index]), start[index + 1] - low)
                                    var shares = start
                                    shares[index] += delta
                                    shares[index + 1] -= delta
                                    store.columnShares = shares
                                }
                            }
                        }
                    }
                }
                .frame(maxHeight: .infinity)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .frame(maxHeight: .infinity)
    }
}

/// `widths` with the open one grown to `grown` (when it is narrower) and the rest shrunk in proportion, never under `minimum`.
private func zoomWidths(_ widths: [CGFloat], open: Int?, grown: CGFloat, minimum: CGFloat) -> [CGFloat] {
    guard let open, widths.count > 1 else { return widths }
    let all = widths.reduce(0, +)
    let size = max(widths[open], min(grown, all - minimum * CGFloat(widths.count - 1)))
    let rest = all - widths[open]
    guard rest > 0 else { return widths }
    return widths.enumerated().map { $0.offset == open ? size : $0.element * (all - size) / rest }
}

/// A divider that can be dragged (up and down, or sideways when `sideways`): it reports how far it moved from where the size started.
struct RowDivider: View {
    var sideways = false
    let moved: (CGFloat, Double) -> Void
    let began: () -> Double
    @State private var hovered = false
    @State private var start: Double?

    var body: some View {
        let active = hovered || start != nil
        let line: CGFloat = active ? 2 : 1
        ZStack {
            Rectangle().fill(active ? Theme.accentBright.opacity(0.8) : Theme.hairline)
                .frame(width: sideways ? line : nil, height: sideways ? nil : line)
            Capsule().fill(Theme.faint.opacity(hovered ? 0.8 : 0.4)).frame(width: sideways ? 4 : 34, height: sideways ? 34 : 4)
        }
        .frame(width: sideways ? 12 : nil, height: sideways ? nil : 12)
        .contentShape(Rectangle())
        .onHover { over in
            hovered = over
            if over { (sideways ? NSCursor.resizeLeftRight : NSCursor.resizeUpDown).push() } else { NSCursor.pop() }
        }
        .gesture(DragGesture(minimumDistance: 1, coordinateSpace: .global)
            .onChanged { drag in
                if start == nil { start = began() }
                moved(sideways ? drag.translation.width : drag.translation.height, start ?? began())
            }
            .onEnded { _ in start = nil })
        .help("Drag to resize")
    }
}

/// A divider that can be dragged sideways. It shows on hover and reports how far it has moved since the drag began.
private struct DragDivider: View {
    static let width: CGFloat = 13
    @EnvironmentObject var store: BoardStore
    let moved: (CGFloat, [Double]) -> Void
    var began: () -> Void = {}
    @State private var hovered = false
    @State private var start: [Double]?

    var body: some View {
        Rectangle()
            .fill(hovered || start != nil ? Theme.accentBright.opacity(0.8) : Theme.hairline)
            .frame(width: hovered || start != nil ? 2 : 1)
            .frame(width: Self.width)
            .frame(maxHeight: .infinity)
            .contentShape(Rectangle())
            .onHover { over in
                hovered = over
                if over { NSCursor.resizeLeftRight.push() } else { NSCursor.pop() }
            }
            .gesture(DragGesture(minimumDistance: 1, coordinateSpace: .global)
                .onChanged { drag in
                    if start == nil {
                        start = store.columnShares
                        began()
                    }
                    moved(drag.translation.width, start ?? store.columnShares)
                }
                .onEnded { _ in start = nil })
    }
}

private struct Column: View {
    @EnvironmentObject var store: BoardStore
    let bucket: Bucket
    @State private var targeted = false

    var body: some View {
        let todos = store.board.list(bucket)
        VStack(alignment: .leading, spacing: 6) {
            SectionTitle(title: bucket.title, count: todos.count)
            Scroller(focus: store.editing) {
                VStack(spacing: 0) {
                    ForEach(todos) { TodoRow(todo: $0, showArea: true) }
                }
            }
            .frame(maxHeight: .infinity)
            AddRow(bucket: bucket)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Theme.accent.opacity(targeted ? 0.16 : 0)))
        .dropDestination(for: String.self) { dropped, _ in
            guard let id = dropped.first.flatMap({ Int($0) }) else { return false }
            store.move(id: id, to: bucket)
            return true
        } isTargeted: { targeted = $0 }
    }
}

