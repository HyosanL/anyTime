#if !DEBUG
import Foundation
import CoreTransferable
import UniformTypeIdentifiers
import ImageIO
import CoreGraphics

struct BoardPhoto: Transferable {
    let file: Data
    let thumb: Data

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .image) { received in
            // Finish while the picker owns the temporary file. Never retain its URL.
            try await prepare(received.file)
        }
    }

    private static func prepare(_ url: URL) async throws -> BoardPhoto {
        try Task.checkCancellation()
        let info = try url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
        let options: [CFString: Any] = [kCGImageSourceShouldCache: false,
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 1080]
        guard url.isFileURL, info.isRegularFile == true, (1...41_943_040).contains(info.fileSize ?? 0),
              let source = CGImageSourceCreateWithURL(url as CFURL, options as CFDictionary),
              let type = CGImageSourceGetType(source),
              ["public.jpeg", "public.png", "public.heic", "public.heif", "org.webmproject.webp"].contains(type as String),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let w = properties[kCGImagePropertyPixelWidth] as? Int,
              let h = properties[kCGImagePropertyPixelHeight] as? Int,
              (1...12000).contains(w), (1...12000).contains(h), w * h <= 50_000_000,
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
        else { throw MemberFailure.network }
        let file = try encode(image, side: 1080, quality: 0.83, limit: 2_097_152)
        let thumb = try encode(image, side: 400, quality: 0.5, limit: 196_608)
        return BoardPhoto(file: file, thumb: thumb)
    }

    private static func encode(_ image: CGImage, side: Int, quality: Double, limit: Int) throws -> Data {
        try Task.checkCancellation()
        let longest = max(image.width, image.height)
        guard (1...1080).contains(longest) else { throw MemberFailure.network }
        let width = max(1, image.width * min(side, longest) / longest)
        let height = max(1, image.height * min(side, longest) / longest)
        // Draw pixels into a fresh sRGB bitmap. No source properties, filename, GPS or EXIF.
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                                      bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
        else { throw MemberFailure.network }
        let rect = CGRect(x: 0, y: 0, width: width, height: height)
        context.setFillColor(gray: 1, alpha: 1)
        context.fill(rect)
        context.interpolationQuality = .high
        context.draw(image, in: rect)
        let bytes = NSMutableData()
        guard let pixels = context.makeImage(),
              let output = CGImageDestinationCreateWithData(bytes as CFMutableData, UTType.jpeg.identifier as CFString, 1, nil)
        else { throw MemberFailure.network }
        CGImageDestinationAddImage(output, pixels, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        guard CGImageDestinationFinalize(output), (1...limit).contains(bytes.length) else { throw MemberFailure.network }
        return bytes as Data
    }
}
#endif
