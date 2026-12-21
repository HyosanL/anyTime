import SwiftUI
import UniformTypeIdentifiers

struct WeeklyGrid: View {
    let plan: Today
    let friends: () -> Void
    let addClass: () -> Void
    @AppStorage("rooms") private var showRooms = true
    @ScaledMetric(relativeTo: .caption) private var rowHeight: CGFloat = 46
    @ScaledMetric(relativeTo: .caption) private var headerHeight: CGFloat = 24
    @ScaledMetric(relativeTo: .caption) private var minWidth: CGFloat = 48
    @ScaledMetric(relativeTo: .caption) private var axis: CGFloat = 30
    private let labels = ["", "월", "화", "수", "목", "금", "토", "일"]
    private let gap: CGFloat = 3
    @AppStorage("palette") private var choice = "기본"
    private struct GridStyle {
        let name: String
        let ink: Int
        let colors: [Int]
    }
    // The built-in palettes in src/lib/palettes.js. No course data is stored.
    private static let styles = [
        GridStyle(name: "기본", ink: 0x1f2937, colors: [0xdbeafe, 0xdcfce7, 0xfef9c3, 0xfce7f3, 0xede9fe, 0xffedd5, 0xcffafe, 0xfee2e2, 0xe0e7ff, 0xd1fae5]),
        GridStyle(name: "파스텔", ink: 0x26303c, colors: [0xfed1d3, 0xf8c9af, 0xf5e3b4, 0xc7e3b8, 0xbdf7e1, 0xa4e2ee, 0xcce7fe, 0xcdcdfc, 0xfdd8ff, 0xffcadd]),
        GridStyle(name: "마카롱", ink: 0x26303c, colors: [0xfdd0b8, 0xc4d9b0, 0xb5ebfd, 0xf6c6db, 0xe4e1fe, 0xe5d0a6, 0xb9edda, 0xf4c0c3, 0xcfe6ff, 0xe0d9ac]),
        GridStyle(name: "솜사탕", ink: 0x26303c, colors: [0xffcee4, 0xaedbfb, 0xe9dffe, 0xfad0af, 0xbbf7e5, 0xefc7eb, 0xd9e2fe, 0xfbc2c1, 0xb3f4f7, 0xe8cffc]),
        GridStyle(name: "피치", ink: 0x26303c, colors: [0xfed2ca, 0xf4cbaf, 0xfedadc, 0xf1d4ae, 0xffdde9, 0xe2d6aa, 0xfedacd, 0xf6c3cd, 0xffe0c3, 0xf5cceb]),
        GridStyle(name: "블러쉬", ink: 0x26303c, colors: [0xf6cedf, 0xf0c4c9, 0xf5d6f1, 0xf5cac5, 0xefdcfe, 0xf1c8ba, 0xdedbfe, 0xebc2d1, 0xf2d9f8, 0xf6cad3]),
        GridStyle(name: "라벤더", ink: 0x26303c, colors: [0xd6d2fd, 0xbecdf6, 0xead4fc, 0xb5d6f9, 0xf9d4f5, 0xa8d7f0, 0xe2d4ff, 0xc4c9f3, 0xf2d3f9, 0xbed6fc]),
        GridStyle(name: "민트", ink: 0x26303c, colors: [0xbdead5, 0xace1d9, 0xcfefcf, 0xafe4ea, 0xdfefc7, 0xb0def1, 0xc7eed3, 0xa9dfde, 0xd7efca, 0xb2e5f2]),
        GridStyle(name: "스카이", ink: 0x26303c, colors: [0xb8e1fa, 0xa8dbe8, 0xcfe3fe, 0xace2e1, 0xdde3ff, 0xaedfd0, 0xc6e4fe, 0xa9d8eb, 0xd6e3ff, 0xade3e9]),
        GridStyle(name: "세이지", ink: 0x26303c, colors: [0xc8dfc3, 0xb5d7c4, 0xdae3c2, 0xb3ddd6, 0xe8e3c1, 0xaed8e0, 0xecdabc, 0xafd2e4, 0xcbe9d0, 0xebceb7]),
        GridStyle(name: "라떼", ink: 0x26303c, colors: [0xead3c1, 0xe3c7bd, 0xe9ddc4, 0xcbd8c0, 0xf8d9d8, 0xb6d7d8, 0xe0d8f1, 0xdbc9b4, 0xe1e2c8, 0xe7cbd7]),
        GridStyle(name: "프렌치", ink: 0x26303c, colors: [0xc9daeb, 0xe1c6c6, 0xd7e2ce, 0xbdd9da, 0xf2dae4, 0xd4d0ba, 0xc9e1ed, 0xdec6be, 0xd0e6d9, 0xd7d0e6]),
        GridStyle(name: "버터", ink: 0x26303c, colors: [0xeee6b5, 0xefd8aa, 0xe9f1c0, 0xfcd9b1, 0xe0f8ca, 0xfed2b6, 0xcff6cf, 0xfeccbb, 0xc8fbde, 0xfed6d2]),
        GridStyle(name: "코랄", ink: 0x1c2430, colors: [0xfb9890, 0xed946c, 0xff9cb3, 0xe7a25b, 0xf8a1d3, 0xeb8eb3, 0xff9f87, 0xee8c94, 0xfbaa71, 0xe496d3]),
        GridStyle(name: "선셋", ink: 0x1c2430, colors: [0xfd9976, 0xf58a8b, 0xff9bba, 0xf08fbe, 0xf0a1e9, 0xeb9a53, 0xf1ac56, 0xc694ea, 0xfca49d, 0xfa90a1]),
        GridStyle(name: "캔디", ink: 0x1c2430, colors: [0xfda9b5, 0xf1a77d, 0xe5c878, 0x9bd08f, 0x74e4d7, 0x69caef, 0xafc9ff, 0xc3aaf3, 0xf7b2e7, 0xfea69f]),
        GridStyle(name: "트로피컬", ink: 0x1c2430, colors: [0x52d7c1, 0xee94bf, 0xdcc363, 0x6cd19e, 0xf4abec, 0x3ccae0, 0xfbaf70, 0x99c26e, 0xc4bcfe, 0xfe9c8c]),
        GridStyle(name: "레인보우", ink: 0x1c2430, colors: [0xfdaba4, 0xf3a768, 0xe3ca69, 0x95d288, 0x65e7d1, 0x50cef1, 0xa6ccfd, 0xb8acfd, 0xf4b1f7, 0xfea0c5]),
        GridStyle(name: "시트러스", ink: 0x1c2430, colors: [0xe3d058, 0xb9d162, 0xfecb74, 0x96df86, 0xfdcca6, 0x67e1a6, 0xffc3ae, 0x2ee0c6, 0xfecc92, 0xd0d25d]),
        GridStyle(name: "초원", ink: 0x1c2430, colors: [0x99d079, 0x73cb87, 0xb9d06b, 0x58d3a4, 0xd4cc60, 0x33d0b9, 0xe3be55, 0x06cccc, 0xb2d473, 0xc0c257]),
        GridStyle(name: "하늘바다", ink: 0x1c2430, colors: [0x70ccee, 0x5ac7d2, 0x8fcbfe, 0x64cec1, 0xaec7fd, 0x74caa6, 0x7fcdfa, 0x5dc3da, 0xa0c9fd, 0x62cfce]),
        GridStyle(name: "베리", ink: 0x1c2430, colors: [0xe68aaf, 0xcf84bf, 0xf39098, 0xc38eda, 0xf6977f, 0xa993e6, 0xe690c1, 0xc685c9, 0xf391a8, 0xb994e4]),
        GridStyle(name: "옥", ink: 0x1c2430, colors: [0x73d4ac, 0x7fc88f, 0x68dcc7, 0x9ac981, 0x62dedd, 0xadc06e, 0x71dab8, 0x76c894, 0x65ddcf, 0x94cc88]),
        GridStyle(name: "데님", ink: 0x1c2430, colors: [0x89afd6, 0x76a9c7, 0x9bb1de, 0x73b1c5, 0xabb0e1, 0x6cb0b8, 0x92b2dc, 0x78a6c8, 0xa1b1e0, 0x76b2c9]),
        GridStyle(name: "테라코타", ink: 0x1c2430, colors: [0xe39e86, 0xdb918b, 0xe5a880, 0xdf959f, 0xe0b17a, 0xd792ac, 0xe7a486, 0xd99185, 0xe4ac7e, 0xe1979c]),
        GridStyle(name: "자수정", ink: 0x1c2430, colors: [0xbca1ed, 0x9aa0ec, 0xd7a0e3, 0x83adf2, 0xea9ed1, 0x63b2e7, 0xcba2eb, 0xa59ae7, 0xe19fdb, 0x93aaf4]),
        GridStyle(name: "미드나잇", ink: 0xeef2f7, colors: [0x293b64, 0x153a5e, 0x393b67, 0x00405c, 0x453965, 0x004150, 0x303d67, 0x1a385d, 0x3d3b67, 0x0a405e]),
        GridStyle(name: "심해", ink: 0xeef2f7, colors: [0x045256, 0x024e47, 0x085463, 0x11513f, 0x1a536b, 0x204f33, 0x00555c, 0x004d4a, 0x0f5466, 0x0b5244]),
        GridStyle(name: "갤럭시", ink: 0xeef2f7, colors: [0x4b346f, 0x353570, 0x5d3166, 0x1e3e74, 0x692f58, 0x044365, 0x55336c, 0x3d316d, 0x633060, 0x2d3c75]),
        GridStyle(name: "와인", ink: 0xeef2f7, colors: [0x6a2433, 0x5f2042, 0x6e2a21, 0x592656, 0x6d3103, 0x4f295f, 0x6e272b, 0x621e33, 0x6e2d14, 0x5f254e]),
        GridStyle(name: "에스프레소", ink: 0xeef2f7, colors: [0x583b23, 0x563425, 0x574122, 0x5a352e, 0x534622, 0x583232, 0x593e24, 0x543422, 0x564322, 0x5a362d]),
        GridStyle(name: "딥포레스트", ink: 0xeef2f7, colors: [0x214d2c, 0x2c461b, 0x10523b, 0x3b4511, 0x035349, 0x454004, 0x1d5033, 0x26461f, 0x085340, 0x384716]),
        GridStyle(name: "오로라", ink: 0xeef2f7, colors: [0x065541, 0x004d51, 0x224d77, 0x453c6f, 0x663a62, 0x1b502a, 0x045365, 0x313e6f, 0x5a3e6e, 0x01524b]),
        GridStyle(name: "차콜", ink: 0xeef2f7, colors: [0x373e45, 0x403634, 0x3b433c, 0x3f383f, 0x394445, 0x3d3831, 0x3e3f47, 0x3f3536, 0x40423a, 0x343d42])
    ]
    private var style: GridStyle { Self.styles.first { $0.name == choice } ?? Self.styles[0] }
    private func paint(_ rgb: Int) -> Color {
        Color(red: Double(rgb >> 16) / 255, green: Double((rgb >> 8) & 255) / 255, blue: Double(rgb & 255) / 255)
    }

    @Environment(\.colorScheme) private var scheme
    @State private var paletteOpen = false
    @State private var confirmSave = false
    @State private var exporting = false
    @State private var document: ScheduleExport?
    @State private var failed = false
    private var dark: Bool { scheme == .dark }
    private var brand: Color { paint(dark ? 0x7aa7e6 : 0x1e4d8c) }
    private var border: Color { paint(dark ? 0x242c38 : 0xe4e8ee) }

    private struct Span {
        let start: Int
        var end: Int
        var rows: [Block]
    }

    // Keep both short sessions when the web layout assigns them the same hour.
    private func spans(_ rows: [Block]) -> [Span] {
        var result: [Span] = []
        for row in rows {
            let start = row.startMin / 60
            let end = (row.endMin + 59) / 60
            if let last = result.indices.last, result[last].end > start {
                result[last].end = max(result[last].end, end)
                result[last].rows.append(row)
            } else {
                result.append(Span(start: start, end: end, rows: [row]))
            }
        }
        return result
    }

    private struct Layout {
        let hours: Range<Int>
        let days: [Int]
        let columns: [Int: [Span]]
        let colors: [String: Int]
    }

    private func layout(_ week: [Block]) -> Layout? {
        guard let first = week.map(\.startMin).min(), let last = week.map(\.endMin).max() else { return nil }
        let grouped = Dictionary(grouping: week, by: \.day)
        let days = (1...7).filter { $0 <= 5 || grouped[$0] != nil }
        var colors: [String: Int] = [:]
        for row in week where colors[row.subject] == nil { colors[row.subject] = colors.count }
        return Layout(hours: (first / 60)..<((last + 59) / 60), days: days,
                      columns: grouped.mapValues(spans), colors: colors)
    }

    private func cell(_ row: Block, color: Int, png: Bool) -> some View {
        let room = showRooms ? row.room : ""
        let tint = paint(style.colors[color % style.colors.count])
        return VStack(spacing: 1) {
            Text(row.subject).font(png ? .system(size: 18, weight: .bold) : .caption.bold()).lineLimit(2)
            if !room.isEmpty {
                Text(room).font(png ? .system(size: 15, weight: .semibold) : .caption2.weight(.semibold))
                    .opacity(0.78).lineLimit(1)
            }
        }
        .multilineTextAlignment(.center)
        .foregroundStyle(paint(style.ink))
        .padding(.horizontal, 2)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(tint, in: RoundedRectangle(cornerRadius: png ? 9 : 10))
        .clipped()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text("\(labels[row.day])요일 \(hm(row.startMin))부터 \(hm(row.endMin))까지, \(row.subject) \(room)"))
    }

    private func column(_ day: Int, layout: Layout, png: Bool) -> some View {
        let height: CGFloat = png ? 77 : rowHeight
        let slots = layout.columns[day] ?? []
        let empty = RoundedRectangle(cornerRadius: png ? 9 : 10)
        return VStack(spacing: gap) {
            Text(labels[day]).font(png ? .system(size: 16, weight: .semibold) : .caption.bold())
                .foregroundStyle(paint(!png && dark ? 0xa7b3c2 : 0x475569))
                .frame(height: png ? 29 : headerHeight)
                .accessibilityLabel(Text(labels[day] + "요일")).accessibilityAddTraits(.isHeader)
            VStack(spacing: gap) {
                ForEach(layout.hours, id: \.self) { hour in
                    if slots.contains(where: { $0.start <= hour && hour < $0.end }) {
                        Color.clear.frame(height: height)
                    } else {
                        empty.fill(paint(!png && dark ? 0x0b0f16 : 0xf5f6f8))
                            .overlay(empty.strokeBorder(png ? paint(0xe4e8ee) : border))
                            .frame(height: height).accessibilityHidden(true)
                    }
                }
            }
            .overlay(alignment: .top) {
                ZStack(alignment: .top) {
                    ForEach(slots, id: \.start) { span in
                        VStack(spacing: 1) {
                            ForEach(span.rows.indices, id: \.self) { index in
                                let row = span.rows[index]
                                cell(row, color: layout.colors[row.subject] ?? 0, png: png)
                            }
                        }
                        .frame(height: CGFloat(span.end - span.start) * (height + gap) - gap)
                        .offset(y: CGFloat(span.start - layout.hours.lowerBound) * (height + gap))
                    }
                }
            }
        }
    }

    private func ticks(_ layout: Layout, png: Bool) -> some View {
        let width: CGFloat = png ? 43 : axis
        return VStack(spacing: gap) {
            Color.clear.frame(height: png ? 29 : headerHeight)
            ForEach(layout.hours, id: \.self) { hour in
                HStack(alignment: .top, spacing: 1) {
                    if let number = plan.periodNumbers[hour] {
                        Text(String(number)).font(png ? .system(size: 12, weight: .bold) : .caption2.bold())
                            .foregroundStyle(paint(!png && dark ? 0x8b98a8 : 0x5f6b7c))
                    }
                    Text(String(format: "%02d", hour))
                        .font(png ? .system(size: 15, weight: .bold) : .footnote.weight(.heavy).monospacedDigit())
                }
                .lineLimit(1)
                .frame(width: width, height: png ? 77 : rowHeight, alignment: .topTrailing)
            }
        }.frame(width: width).accessibilityHidden(true)
    }

    private func columns(_ layout: Layout, width: CGFloat, png: Bool) -> some View {
        HStack(spacing: gap) {
            ForEach(layout.days, id: \.self) { day in
                column(day, layout: layout, png: png).frame(width: width)
            }
        }
    }

    private func grid(_ layout: Layout) -> some View {
        HStack(alignment: .top, spacing: gap) {
            ticks(layout, png: false)
            GeometryReader { proxy in
                let available = proxy.size.width - gap * CGFloat(layout.days.count - 1)
                let width = max(minWidth, available / CGFloat(layout.days.count))
                ScrollView(.horizontal, showsIndicators: false) {
                    columns(layout, width: width, png: false)
                }
            }
        }
        .frame(height: headerHeight + CGFloat(layout.hours.count) * (rowHeight + gap))
        .privacySensitive()
    }

    // Match the web PNG proportions. No scroll view, tool controls or screen capture.
    @MainActor private func prepareExport(_ layout: Layout) {
        guard !exporting else { return }
        let width = CGFloat(46 + 126 * layout.days.count)
        let content = VStack(spacing: 0) {
            Text(plan.tableLabel).font(.system(size: 22, weight: .bold))
                .lineLimit(1).frame(width: width, height: 48)
            HStack(alignment: .top, spacing: gap) {
                ticks(layout, png: true)
                columns(layout, width: 123, png: true)
            }
        }
        .frame(width: width)
        .padding(18).foregroundStyle(paint(0x0f172a)).background(Color.white)
        .environment(\.colorScheme, .light)
        let renderer = ImageRenderer(content: content)
        renderer.scale = 2
        renderer.isOpaque = true
        guard let png = renderer.uiImage?.pngData() else { failed = true; return }
        document = ScheduleExport(png: png)
        exporting = true
    }

    private var paletteSheet: some View {
        VStack(spacing: 8) {
            HStack {
                Text("시간표 색상").font(.headline).accessibilityAddTraits(.isHeader)
                Spacer()
                Button { paletteOpen = false } label: {
                    Image(systemName: "xmark").frame(width: 44, height: 44)
                }.accessibilityLabel("닫기")
            }
            Toggle("강의실 표시", isOn: $showRooms).frame(minHeight: 44)
            ScrollView {
                LazyVStack(spacing: 0) {
                    ForEach(Self.styles, id: \.name) { item in
                        Button { choice = item.name } label: {
                            HStack(spacing: 10) {
                                Text(item.name).font(.subheadline.weight(.semibold))
                                    .frame(minWidth: 78, alignment: .leading)
                                HStack(spacing: 0) {
                                    ForEach(item.colors.indices, id: \.self) { i in
                                        paint(item.colors[i])
                                    }
                                }.frame(height: 22).clipShape(RoundedRectangle(cornerRadius: 6))
                                Image(systemName: "checkmark").foregroundStyle(brand)
                                    .opacity(style.name == item.name ? 1 : 0)
                            }
                            .padding(.horizontal, 8).frame(minHeight: 44)
                            .background(style.name == item.name ? paint(dark ? 0x172338 : 0xe9eff7) : Color.clear,
                                        in: RoundedRectangle(cornerRadius: 12))
                            .contentShape(Rectangle())
                        }
                        .accessibilityLabel(Text(item.name))
                        .accessibilityAddTraits(style.name == item.name ? .isSelected : [])
                    }
                }
            }
        }
        .padding(.horizontal, 16).padding(.top, 12)
        .buttonStyle(.plain).tint(brand)
        .presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
    }

    private func tool(_ title: String, _ icon: HomeToolIcon, enabled: Bool = true,
                      action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 4) {
                icon.stroke(style: StrokeStyle(lineWidth: 1.5, lineCap: .round, lineJoin: .round))
                    .frame(width: 20, height: 20).accessibilityHidden(true)
                Text(title).font(.caption.weight(.semibold)).multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.vertical, 8).padding(.horizontal, 3)
            .frame(minWidth: 44, maxWidth: .infinity, minHeight: 60)
            .foregroundStyle(enabled ? brand : paint(dark ? 0x8b98a8 : 0x5f6b7c).opacity(0.5))
            .contentShape(Rectangle())
        }.disabled(!enabled)
    }

    private func tools(_ layout: Layout?) -> some View {
        HStack(spacing: 0) {
            tool("이미지 저장", .image, enabled: layout != nil && !exporting) { confirmSave = true }
            tool("친구", .people, action: friends)
            tool("색상", .palette) { paletteOpen = true }.accessibilityValue(Text(style.name))
            tool("직접 추가", .plus, enabled: plan.editor != nil, action: addClass)
        }
        .buttonStyle(.plain)
        .overlay(alignment: .top) { border.frame(height: 1) }
        .padding(.horizontal, -12).padding(.bottom, -12)
        .sheet(isPresented: $paletteOpen) { paletteSheet }
        .confirmationDialog("시간표 이미지를 저장할까요?", isPresented: $confirmSave, titleVisibility: .visible) {
            if let layout {
                Button("PNG 저장 위치 선택") { prepareExport(layout) }
            }
            Button("취소", role: .cancel) {}
        } message: {
            Text(showRooms
                 ? "시간표 이름과 모든 요일의 수업 시간, 과목명, 강의실이 포함됩니다. 다른 사람이 볼 수 있는 폴더인지 확인하세요."
                 : "시간표 이름과 모든 요일의 수업 시간, 과목명이 포함됩니다. 다른 사람이 볼 수 있는 폴더인지 확인하세요.")
        }
        .fileExporter(isPresented: $exporting, document: document, contentType: .png, defaultFilename: "시간표") { result in
            document = nil
            if case .failure(let error) = result, (error as? CocoaError)?.code != .userCancelled {
                failed = true
            }
        }
        .onChange(of: exporting) { showing in if !showing { document = nil } }
        .onDisappear { exporting = false; document = nil }
        .alert("이미지를 저장하지 못했습니다.", isPresented: $failed) {
            Button("확인", role: .cancel) {}
        }
    }

    var body: some View {
        if let week = plan.week {
            let schedule = layout(week)
            if let schedule {
                grid(schedule)
            } else {
                Text("아직 시간표가 비어 있어요").font(.headline)
                    .frame(maxWidth: .infinity).padding(.vertical, 18)
            }
            tools(schedule)
        }
    }
}

// Native paths from the 24-unit coordinate system of src/components/Icon.jsx.
private enum HomeToolIcon: Shape {
    case image, people, palette, plus

    func path(in rect: CGRect) -> Path {
        var p = Path()
        func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x, y: y) }
        func dot(_ x: CGFloat, _ y: CGFloat) {
            p.move(to: point(x, y))
            p.addLine(to: point(x, y + 0.01))
        }
        switch self {
        case .image:
            p.addRect(CGRect(x: 4, y: 5, width: 16, height: 14))
            p.move(to: point(4, 16))
            p.addLine(to: point(8.5, 11.5))
            p.addLine(to: point(12.5, 15.5))
            p.addLine(to: point(15.5, 12.5))
            p.addLine(to: point(20, 16))
            dot(9, 9.5)
        case .people:
            p.addEllipse(in: CGRect(x: 5.8, y: 4.6, width: 6.4, height: 6.4))
            p.move(to: point(3, 19))
            p.addArc(center: point(9, 19), radius: 6, startAngle: .degrees(180), endAngle: .degrees(360), clockwise: false)
            p.move(to: point(16, 5.2))
            p.addCurve(to: point(16, 10.8), control1: point(18.2, 6.4), control2: point(18.2, 9.6))
            p.move(to: point(18, 14))
            p.addCurve(to: point(21, 19), control1: point(19.8, 15), control2: point(21, 16.9))
        case .palette:
            p.move(to: point(12, 3.5))
            p.addArc(center: point(12, 12), radius: 8.5, startAngle: .degrees(-90), endAngle: .degrees(-270), clockwise: true)
            p.addCurve(to: point(13.3, 18.5), control1: point(13.4, 20.5), control2: point(13.8, 19.5))
            p.addCurve(to: point(14.6, 16.3), control1: point(12.8, 17.5), control2: point(13.3, 16.3))
            p.addLine(to: point(17, 16.3))
            p.addArc(center: point(17, 12.8), radius: 3.5, startAngle: .degrees(90), endAngle: .zero, clockwise: true)
            p.addCurve(to: point(12, 3.5), control1: point(20.5, 7), control2: point(16.8, 3.5))
            p.closeSubpath()
            dot(7.5, 11)
            dot(10, 7.5)
            dot(14, 7.5)
        case .plus:
            p.move(to: point(12, 5))
            p.addLine(to: point(12, 19))
            p.move(to: point(5, 12))
            p.addLine(to: point(19, 12))
        }
        return p.applying(CGAffineTransform(translationX: rect.minX, y: rect.minY)
            .scaledBy(x: rect.width / 24, y: rect.height / 24))
    }
}
