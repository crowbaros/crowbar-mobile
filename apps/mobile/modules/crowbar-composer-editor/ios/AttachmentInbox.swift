import ExpoModulesCore
import ImageIO
import UIKit
import UniformTypeIdentifiers

/// What one message can still take.
struct AttachmentRoom: Record {
  @Field var images = 0
  @Field var documents = 0
  @Field var bytes = 0
}

/// An image that is already being fetched, because a drop gives its data only while it lands.
struct ArrivingImage {
  let name: String
  let file: AsyncStream<URL?>

  init(_ provider: NSItemProvider) {
    name = provider.suggestedName ?? "Pasted image"
    file = AttachmentInbox.fetch(provider)
  }
}

/// Holds what was chosen, pasted or dropped until the app takes it.
final class AttachmentInbox {
  static let shared = AttachmentInbox()

  private static let mostDocumentBytes = 25 * 1024 * 1024
  /// The formats desktop Lever shows as images. Any other file goes as it is.
  private static let imageTypes: [UTType] = [.png, .jpeg, .webP, .gif, .heic, .heif]
  private static var incoming: URL {
    FileManager.default.temporaryDirectory.appendingPathComponent(
      "crowbar-incoming", isDirectory: true)
  }

  private enum Item {
    case photo(NSItemProvider)
    case arriving(ArrivingImage)
    case camera(UIImage)
    case file(URL)
  }

  private enum Refusal: String, Error {
    case tooLarge = "too_large"
    case tooMany = "too_many"
    case noRoom = "no_room"
    case empty
    case unreadable
  }

  private let lock = NSLock()
  private var batches: [String: [Item]] = [:]

  private func put(_ items: [Item]) -> String {
    let id = UUID().uuidString
    lock.withLock { batches[id] = items }
    return id
  }

  private func remove(_ id: String) -> [Item] {
    lock.withLock { batches.removeValue(forKey: id) ?? [] }
  }

  func put(photos: [NSItemProvider]) -> String { put(photos.map(Item.photo)) }

  func put(arriving: [ArrivingImage]) -> String { put(arriving.map(Item.arriving)) }

  func put(camera: UIImage) -> String { put([.camera(camera)]) }

  func put(files: [URL]) -> String { put(files.map(Item.file)) }

  /// The copies still hold where a photo was taken, so none may stay behind.
  func drop(_ id: String) {
    for item in remove(id) {
      switch item {
      case .file(let url): try? FileManager.default.removeItem(at: url)
      case .arriving(let image):
        Task {
          if let url = await Self.first(image.file) { try? FileManager.default.removeItem(at: url) }
        }
      case .photo, .camera: break
      }
    }
  }

  /// Copies left by a run of the app that ended in between. UIKit keeps those of its document picker
  /// in a folder of its own.
  static func removeLeftovers() {
    let picked = FileManager.default.temporaryDirectory.appendingPathComponent(
      (Bundle.main.bundleIdentifier ?? "") + "-Inbox", isDirectory: true)
    for folder in [incoming, picked] { try? FileManager.default.removeItem(at: folder) }
  }

  func take(_ id: String, machine: String, room: AttachmentRoom) async -> [[String: Any]] {
    var images = room.images
    var documents = room.documents
    var bytes = room.bytes
    var taken: [[String: Any]] = []

    func add(_ kind: String, _ name: String, size: Int, store: () throws -> String) throws {
      let left = kind == "image" ? images : documents
      guard left > 0 else { throw Refusal.tooMany }
      guard size <= bytes else { throw Refusal.noRoom }
      guard let id = try? store() else { throw Refusal.unreadable }
      if kind == "image" { images -= 1 } else { documents -= 1 }
      bytes -= size
      taken.append(["kind": kind, "id": id, "name": name, "bytes": size])
    }

    func addImage(_ source: CGImageSource?, _ name: String) throws {
      guard images > 0 else { throw Refusal.tooMany }
      guard let source, let png = autoreleasepool(invoking: { AttachmentImage.png(source) }) else {
        throw Refusal.unreadable
      }
      try add("image", Self.title(name, imageNamed: true), size: png.count) {
        try AttachmentStore.write(png, for: machine)
      }
    }

    func addFetched(_ stream: AsyncStream<URL?>, _ name: String) async throws {
      guard let url = await Self.first(stream) else { throw Refusal.unreadable }
      defer { try? FileManager.default.removeItem(at: url) }
      try addImage(CGImageSourceCreateWithURL(url as CFURL, nil), name)
    }

    func addFile(_ url: URL, _ name: String) throws {
      let values = try? url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
      guard let size = values?.fileSize, values?.isRegularFile == true else {
        throw Refusal.unreadable
      }
      guard size > 0 else { throw Refusal.empty }
      if let type = UTType(filenameExtension: url.pathExtension),
        Self.imageTypes.contains(where: type.conforms(to:))
      {
        do { return try addImage(CGImageSourceCreateWithURL(url as CFURL, nil), name) } catch
          Refusal.unreadable
        {
          // Damaged, or not what its name says. It can still go as a document.
        }
      }
      guard size <= Self.mostDocumentBytes else { throw Refusal.tooLarge }
      try add("document", Self.title(name), size: size) {
        try AttachmentStore.adopt(url, for: machine)
      }
    }

    for item in remove(id) {
      var name = "Photo"
      do {
        switch item {
        case .photo(let provider):
          name = provider.suggestedName ?? name
          guard images > 0 else { throw Refusal.tooMany }
          try await addFetched(Self.fetch(provider), name)
        case .arriving(let image):
          name = image.name
          try await addFetched(image.file, name)
        case .camera(let image):
          let data = image.jpegData(compressionQuality: 0.95)
          try addImage(data.flatMap { CGImageSourceCreateWithData($0 as CFData, nil) }, name)
        case .file(let url):
          name = url.lastPathComponent
          defer { try? FileManager.default.removeItem(at: url) }
          try addFile(url, name)
        }
      } catch {
        let why = (error as? Refusal ?? .unreadable).rawValue
        taken.append(["kind": "refused", "name": Self.title(name), "why": why])
      }
    }
    return taken
  }

  private static func first(_ stream: AsyncStream<URL?>) async -> URL? {
    for await url in stream { return url }
    return nil
  }

  /// Asks for the data at once. The provider deletes its file as the handler returns, so keep a copy.
  fileprivate static func fetch(_ provider: NSItemProvider) -> AsyncStream<URL?> {
    let (stream, continuation) = AsyncStream<URL?>.makeStream()
    func finish(_ url: URL?) {
      continuation.yield(url)
      continuation.finish()
    }
    let type = provider.registeredTypeIdentifiers.first { UTType($0)?.conforms(to: .image) == true }
    if let type {
      _ = provider.loadFileRepresentation(forTypeIdentifier: type) { url, _ in
        finish(url.flatMap { source in
          try? hold { try FileManager.default.copyItem(at: source, to: $0) }
        })
      }
    } else if provider.canLoadObject(ofClass: UIImage.self) {
      _ = provider.loadObject(ofClass: UIImage.self) { image, _ in
        let data = (image as? UIImage)?.pngData()
        finish(data.flatMap { data in try? hold { try data.write(to: $0) } })
      }
    } else {
      finish(nil)
    }
    return stream
  }

  private static func hold(_ write: (URL) throws -> Void) throws -> URL {
    let files = FileManager.default
    let protection: [FileAttributeKey: Any] = [.protectionKey: FileProtectionType.complete]
    try files.createDirectory(
      at: incoming, withIntermediateDirectories: true, attributes: protection)
    let url = incoming.appendingPathComponent(UUID().uuidString)
    try write(url)
    try? files.setAttributes(protection, ofItemAtPath: url.path)
    return url
  }

  /// The host takes names of up to 128 characters on one line.
  private static func title(_ name: String, imageNamed: Bool = false) -> String {
    let line = String(
      String.UnicodeScalarView(
        name.unicodeScalars.filter { !CharacterSet.controlCharacters.contains($0) })
    ).trimmingCharacters(in: .whitespacesAndNewlines)
    let path = line as NSString
    // Counted as the host does. One letter can carry any number of marks and still be one Character.
    let known = (1...16).contains(path.pathExtension.unicodeScalars.count)
    let ending = imageNamed ? ".png" : known ? "." + path.pathExtension : ""
    let stem = known ? path.deletingPathExtension : line
    let room = 128 - ending.unicodeScalars.count
    let start = String(String.UnicodeScalarView(stem.unicodeScalars.prefix(room)))
    return (start.isEmpty ? "File" : start) + ending
  }
}
