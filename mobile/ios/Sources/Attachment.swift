#if !DEBUG
import SwiftUI
import ImageIO
import UIKit

struct Attachment: View {
    let api: MemberAPI
    let token: String
    let post: String
    let count: Int
    @Environment(\.displayScale) private var displayScale
    @State private var width: CGFloat = 0
    @State private var selected: Int?
    @State private var cached: (index: Int, tag: String, image: UIImage)?
    @State private var image: UIImage?
    @State private var failed = false
    @State private var retry = 0

    private nonisolated func decode(_ bytes: Data, bound: Int) async throws -> UIImage {
        let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceThumbnailMaxPixelSize: bound, kCGImageSourceCreateThumbnailWithTransform: true]
        guard let source = CGImageSourceCreateWithData(bytes as CFData, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int,
              let height = properties[kCGImagePropertyPixelHeight] as? Int,
              (1...12000).contains(width), (1...12000).contains(height), width * height <= 50_000_000,
              let cg = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
        else { throw MemberFailure.network }
        return UIImage(cgImage: cg)
    }

    var body: some View {
        VStack(alignment: .leading) {
            Text("첨부 이미지 · JPEG, PNG, WebP · 각 2MB 이하")
            ForEach(0..<min(count, 10), id: \.self) { index in
                Button("이미지 \(index + 1)" + (selected == index ? " 닫기" : " 보기")) {
                    image = nil
                    failed = false
                    selected = selected == index ? nil : index
                }.controlSize(.large)
            }
            if let selected {
                if let image {
                    Image(uiImage: image).resizable().scaledToFit().accessibilityLabel("게시글 첨부 이미지 \(selected + 1)")
                } else if failed {
                    Text("이미지를 열 수 없습니다. 권한, 형식 및 연결을 확인해 주세요.")
                    Button("이미지 다시 열기") { failed = false; retry += 1 }
                }
                else { ProgressView("이미지를 여는 중…") }
            }
        }.frame(maxWidth: .infinity, alignment: .leading)
        .background(GeometryReader { geometry in
            Color.clear.onAppear { width = geometry.size.width }
                .onChange(of: geometry.size.width) { width = $0 }
        })
        .task(id: [selected ?? -1, retry]) {
            guard let selected else { return }
            do {
                let old = cached?.index == selected ? cached : nil
                cached = nil
                let tag: String?
                let bytes: Data?
                if api.existing {
                    tag = nil
                    bytes = try await BoardFiles.image(api, token: token, post: post, index: selected)
                } else {
                    (tag, bytes) = try await api.image(token, id: post, index: selected, previous: old?.tag)
                }
                try Task.checkCancellation()
                let result: UIImage
                if let bytes { result = try await decode(bytes, bound: min(1600, max(720, Int(width * displayScale)))) }
                else if let old { result = old.image }
                else { throw MemberFailure.network }
                try Task.checkCancellation()
                if let tag { cached = (selected, tag, result) }
                image = result
            } catch {
                if !Task.isCancelled { failed = true }
            }
        }.privacySensitive().onDisappear { cached = nil; image = nil; selected = nil }
    }
}
#endif
