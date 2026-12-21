#if !DEBUG
import SwiftUI
import ImageIO
import UIKit

struct Attachment: View {
    let api: MemberAPI
    let token: String
    let post: String
    let count: Int
    @State private var selected: Int?
    @State private var cached: (index: Int, tag: String, image: UIImage)?
    @State private var image: UIImage?
    @State private var failed = false

    private nonisolated func decode(_ bytes: Data) async throws -> UIImage {
        let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceThumbnailMaxPixelSize: 1600, kCGImageSourceCreateThumbnailWithTransform: true]
        guard let source = CGImageSourceCreateWithData(bytes as CFData, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int,
              let height = properties[kCGImagePropertyPixelHeight] as? Int,
              (1...12000).contains(width), (1...12000).contains(height),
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
                } else if failed { Text("이미지를 열 수 없습니다. 권한, 형식 및 연결을 확인해 주세요.") }
                else { ProgressView("이미지를 여는 중…") }
            }
        }.task(id: selected) {
            guard let selected else { return }
            do {
                let old = cached?.index == selected ? cached : nil
                cached = nil
                let (tag, bytes) = try await api.image(token, id: post, index: selected, previous: old?.tag)
                try Task.checkCancellation()
                let result: UIImage
                if let bytes { result = try await decode(bytes) }
                else if let old { result = old.image }
                else { throw MemberFailure.network }
                try Task.checkCancellation()
                if let tag { cached = (selected, tag, result) }
                image = result
            } catch {
                if !Task.isCancelled { failed = true }
            }
        }.onDisappear { cached = nil; image = nil; selected = nil }
    }
}
#endif
