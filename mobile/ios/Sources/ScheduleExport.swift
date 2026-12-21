import SwiftUI
import UniformTypeIdentifiers

// Only the system save picker receives bytes. No app-owned file or photo library access.
struct ScheduleExport: FileDocument {
    static var readableContentTypes: [UTType] { [.png] }
    private let png: Data

    init(png: Data) { self.png = png }

    init(configuration: ReadConfiguration) throws {
        throw CocoaError(.fileReadUnsupportedScheme)
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: png)
    }
}
